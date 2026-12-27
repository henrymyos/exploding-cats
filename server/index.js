'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { RoomManager } = require('./rooms');
const { catList } = require('./cards');
const stats = require('./stats');
const persist = require('./persist');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// Baseline hardening: no framework fingerprint, no MIME sniffing, no framing by other sites (nothing embeds this game).
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});

// Photos never change in place (new ones get new names), so phones can skip the 32 revalidation requests.
app.use('/assets', express.static(path.join(PUBLIC_DIR, 'assets'), { maxAge: '7d' }));
app.use(express.static(PUBLIC_DIR));

// Expose the cat roster so the client can label things without hardcoding.
app.get('/api/cats', (_req, res) => {
  res.json(catList());
});

// Keep-alive target: the client hits this during play and a scheduled GitHub
// Action hits it around the clock, so Render's free tier never spins us down
// (a spin-down takes ~50s to wake and drops every in-memory room).
app.get('/api/ping', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, uptime: Math.round(process.uptime()) });
});

// All-time family leaderboard across every room and both games.
app.get('/api/leaderboard', async (_req, res) => {
  try { res.json(await stats.leaderboard()); }
  catch (e) { res.status(500).json({ error: e.message }); }
});

// ------------------------------------------------------------------
// Real-time game wiring
// ------------------------------------------------------------------

// Send each player their own (hidden-info) snapshot of a room.
function broadcast(code) {
  const room = manager.getRoom(code);
  if (!room) return;
  const lobby = {
    code: room.code,
    hostId: room.hostId,
    started: !!room.game,
    gameType: room.gameType || 'cats',
    mode: room.mode || 'original',
    expansions: room.expansions || [],
    creatorId: room.creatorId || room.hostId,
    players: room.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected, isBot: !!p.isBot, avatar: p.avatar || null, takeoverAt: p.takeoverAt || null })),
    scores: manager.scoreboard(room),
    streak: room.streak || null,
    reaction: room.reaction || null,
  };
  for (const p of room.players) {
    const payload = { lobby };
    if (room.game) payload.game = room.game.snapshotFor(p.id);
    io.to(socketForPlayer(code, p.id)).emit('state', payload);
  }
  manager.saveRooms();
}

const manager = new RoomManager(broadcast);

// Track which socket belongs to which player in which room.
const socketIndex = new Map(); // socket.id -> { code, playerId }
// playerId -> the socket.id that currently represents them. Lets a late/stale
// disconnect (from a socket the player already replaced by reconnecting) be ignored
// so we never hand a returning player's seat back to a bot.
const playerSocket = new Map();
function socketForPlayer(code, playerId) {
  // Target the player's CURRENT socket (during a reconnect the old, dead socket can
  // still be in socketIndex; emitting to it would drop the update). Only deliver if
  // that socket is actually in THIS room — otherwise a player who left and joined a
  // different room would receive their old room's state on their new connection.
  const sid = playerSocket.get(playerId);
  if (!sid) return '__none__';
  const info = socketIndex.get(sid);
  if (!info || info.code !== code) return '__none__';
  return sid;
}

function ackErr(cb, error) {
  if (typeof cb === 'function') cb({ ok: false, error });
}
function ackOk(cb, data = {}) {
  if (typeof cb === 'function') cb({ ok: true, ...data });
}

io.on('connection', (socket) => {
  // Payloads come from any browser, and socket.io runs handlers in process.nextTick,
  // so one throw (null payload, a number where a string goes) would crash the server.
  const on = (event, fn) => socket.on(event, (payload, cb) => {
    if (typeof payload === 'function') [payload, cb] = [{}, payload]; // emit with an ack but no payload
    try { fn(payload && typeof payload === 'object' ? payload : {}, cb); }
    catch (e) { console.error(`socket ${event} failed:`, e); ackErr(cb, 'Something went wrong.'); }
  });

  on('createRoom', ({ name, playerId, avatar, mode }, cb) => {
    if (!name || !playerId) return ackErr(cb, 'Missing name.');
    const room = manager.createRoom(name.trim().slice(0, 16), playerId, avatar, mode);
    socketIndex.set(socket.id, { code: room.code, playerId });
    playerSocket.set(playerId, socket.id);
    socket.join(room.code);
    ackOk(cb, { code: room.code });
    broadcast(room.code);
  });

  on('setGameType', ({ code, playerId, type }, cb) => {
    const { error } = manager.setGameType(code, playerId, type);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('setMode', ({ code, playerId, mode }, cb) => {
    const { error } = manager.setMode(code, playerId, mode);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('setExpansion', ({ code, playerId, key, on }, cb) => {
    const { error } = manager.setExpansion(code, playerId, key, on);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('joinRoom', ({ code, name, playerId, avatar }, cb) => {
    if (!name || !playerId || !code) return ackErr(cb, 'Missing details.');
    const { room, error } = manager.joinRoom(code, name.trim().slice(0, 16), playerId, avatar);
    if (error) return ackErr(cb, error);
    socketIndex.set(socket.id, { code: room.code, playerId });
    playerSocket.set(playerId, socket.id);
    socket.join(room.code);
    ackOk(cb, { code: room.code });
    broadcast(room.code);
    // If this was a reconnect mid-game, the seat is human again now — re-evaluate
    // the bots so the AI stops driving the reclaimed seat.
    if (room.game) manager.scheduleBots(room);
  });

  on('react', ({ code, playerId, emoji }, cb) => {
    manager.react(code, playerId, emoji);
    ackOk(cb);
    broadcast(code);
  });

  on('addBot', ({ code, playerId }, cb) => {
    const { error } = manager.addBot(code, playerId);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('removeBot', ({ code, playerId, botId }, cb) => {
    const { error } = manager.removeBot(code, playerId, botId);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('startGame', ({ code, playerId }, cb) => {
    const { error } = manager.startGame(code, playerId);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  // ---- in-game moves ----
  const withGame = (code, fn, cb) => {
    const room = manager.getRoom(code);
    if (!room || !room.game) return ackErr(cb, 'No active game.');
    const result = fn(room.game);
    if (result && result.ok === false) return ackErr(cb, result.error);
    ackOk(cb, result || {});
    manager.afterMutation(room);
  };

  // ---- Cat Bluff moves ----
  on('bluffBid', ({ code, playerId, qty, face }, cb) => {
    withGame(code, (g) => (g.kind === 'bluff' ? g.placeBid(playerId, qty, face) : { ok: false, error: 'Not a dice game.' }), cb);
  });
  on('bluffCall', ({ code, playerId }, cb) => {
    withGame(code, (g) => (g.kind === 'bluff' ? g.callBluff(playerId) : { ok: false, error: 'Not a dice game.' }), cb);
  });
  on('bluffContinue', ({ code, playerId }, cb) => {
    withGame(code, (g) => (g.kind === 'bluff' ? g.continueReveal(playerId) : { ok: false, error: 'Not a dice game.' }), cb);
  });

  // ---- Stray Cats moves ----
  const strays = (fn) => (g) => (g.kind === 'strays' ? fn(g) : { ok: false, error: 'Not a Stray Cats game.' });
  on('straysPick', ({ code, playerId, targetId }, cb) => { withGame(code, strays((g) => g.pick(playerId, targetId)), cb); });
  on('straysPeek', ({ code, playerId, targetId }, cb) => { withGame(code, strays((g) => g.peek(playerId, targetId)), cb); });
  on('straysVote', ({ code, playerId, targetId }, cb) => { withGame(code, strays((g) => g.vote(playerId, targetId == null ? null : targetId)), cb); });
  on('straysContinue', ({ code, playerId }, cb) => { withGame(code, strays((g) => g.continueReveal(playerId)), cb); });

  on('play', ({ code, playerId, cardIds, targetId, namedType }, cb) => {
    withGame(code, (g) => g.playCards(playerId, cardIds, { targetId, namedType }), cb);
  });

  on('nope', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.playNope(playerId), cb);
  });

  on('declineNope', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.declineNope(playerId), cb);
  });

  on('draw', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.drawCard(playerId), cb);
  });

  on('continueTurn', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.continueTurn(playerId), cb);
  });

  on('continueExplode', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.resolveExplode(playerId), cb);
  });

  on('favorGive', ({ code, playerId, cardId }, cb) => {
    withGame(code, (g) => g.favorGive(playerId, cardId), cb);
  });

  on('stealTake', ({ code, playerId, index }, cb) => {
    withGame(code, (g) => g.stealTake(playerId, index), cb);
  });

  on('markTake', ({ code, playerId, index }, cb) => {
    withGame(code, (g) => g.markTake(playerId, index), cb);
  });

  on('defusePlace', ({ code, playerId, index }, cb) => {
    withGame(code, (g) => g.defusePlace(playerId, index), cb);
  });

  on('implodePlace', ({ code, playerId, index }, cb) => {
    withGame(code, (g) => g.implodePlace(playerId, index), cb);
  });

  on('continueImplode', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.resolveImplode(playerId), cb);
  });

  on('dismissFuture', ({ code, playerId }, cb) => {
    withGame(code, (g) => g.dismissFuture(playerId), cb);
  });

  on('alterFuture', ({ code, playerId, order }, cb) => {
    withGame(code, (g) => g.alterFuture(playerId, order), cb);
  });

  on('leaveGame', ({ code, playerId }, cb) => {
    manager.leaveGame(code, playerId);
    socketIndex.delete(socket.id);
    if (playerSocket.get(playerId) === socket.id) playerSocket.delete(playerId);
    socket.leave(code);
    ackOk(cb);
    const room = manager.getRoom(code);
    if (room) {
      broadcast(code);
      if (room.game) manager.scheduleBots(room);
    }
  });

  on('endGame', ({ code, playerId }, cb) => {
    const { error } = manager.endGame(code, playerId);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  on('playAgain', ({ code, playerId }, cb) => {
    const { error } = manager.playAgain(code, playerId);
    if (error) return ackErr(cb, error);
    ackOk(cb);
    broadcast(code);
  });

  socket.on('disconnect', () => {
    const info = socketIndex.get(socket.id);
    socketIndex.delete(socket.id);
    if (!info) return;
    // If the player already reconnected on a newer socket, this is a stale
    // disconnect for a connection they've replaced — do nothing, or we'd knock
    // them out and hand their seat to a bot right after they came back.
    if (playerSocket.get(info.playerId) !== socket.id) return;
    playerSocket.delete(info.playerId);
    // Don't bot their seat immediately — give them a grace window to come back.
    manager.disconnectPlayer(info.code, info.playerId);
    const room = manager.getRoom(info.code);
    if (room) {
      broadcast(info.code);
      if (room.game) manager.scheduleBots(room); // keep other bots moving; this seat waits
    }
    manager.saveRooms();
  });
});

// Bring back any rooms the previous process had (see persist.js), then listen.
persist.load().then((saved) => {
  const n = manager.restoreRooms(saved);
  if (n) console.log(`♻️  restored ${n} room${n === 1 ? '' : 's'} from the store`);
}).catch((e) => console.warn('restore failed:', e.message)).then(stats.removeTestGame).finally(() => {
  server.listen(PORT, () => {
    console.log(`🐱 Exploding Cats running at http://localhost:${PORT}`);
  });
});

// Stay awake on Render's free tier. GitHub's scheduled keep-warm only fires
// every few hours in practice, so the server pings its own public URL every
// 10 minutes; the request comes back in through Render's proxy, which counts
// as traffic. RENDER_EXTERNAL_URL is set by Render (absent locally → no-op).
const SELF_URL = process.env.RENDER_EXTERNAL_URL;
if (SELF_URL) {
  setInterval(() => {
    fetch(SELF_URL.replace(/\/$/, '') + '/api/ping', { cache: 'no-store' }).catch(() => {});
  }, 10 * 60 * 1000);
}
