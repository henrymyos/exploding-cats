'use strict';
// Boot cleanup: only the one test game leaves the board; every other game and the saved rooms stay as they were.
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.KV_REST_API_URL = 'http://kv.invalid';
process.env.KV_REST_API_TOKEN = 'test';
const BOARD = 'cats:leaderboard:v1';
const ROOMS = 'cats:rooms:v1';
const TS = 1789765645086;
let store, cmds;
global.fetch = async (_url, opts) => {
  const [op, key, value] = JSON.parse(opts.body);
  cmds.push(`${op} ${key}`);
  if (op === 'SET') store[key] = value;
  return { ok: true, json: async () => ({ result: op === 'GET' ? store[key] ?? null : 'OK' }) };
};
console.log = console.warn = () => {};

const row = (name, wins, ts, games = 1) => ({ name, games, wins, podiums: games, byGame: { bluff: { games, wins } }, lastPlayed: ts });
const testBoard = () => ({
  players: { probeb: row('ProbeB', 1, TS), probea: row('ProbeA', 0, TS) },
  history: [{ ts: TS, game: 'bluff', winner: 'ProbeB', players: ['ProbeB', 'ProbeA'] }],
  months: { '2026-09': { probeb: { name: 'ProbeB', games: 1, wins: 1 }, probea: { name: 'ProbeA', games: 1, wins: 0 } } },
});
const familyBoard = () => ({
  players: { ann: row('Ann', 1, TS + 5), ben: row('Ben', 0, TS + 5) },
  history: [{ ts: TS + 5, game: 'bluff', winner: 'Ann', players: ['Ann', 'Ben'] }],
  months: { '2026-09': { ann: { name: 'Ann', games: 1, wins: 1 }, ben: { name: 'Ben', games: 1, wins: 0 } } },
});

// A fresh server start on the given stored board; returns the commands sent to the store.
async function boot(board) {
  if (board) store = { [BOARD]: JSON.stringify(board), [ROOMS]: '{"rooms":["keep"]}' };
  cmds = [];
  delete require.cache[require.resolve('../server/stats')];
  const stats = require('../server/stats');
  await stats.removeTestGame();
  assert.equal(store[ROOMS], '{"rooms":["keep"]}');
  assert.ok(cmds.every((c) => c.endsWith(BOARD)), 'only the leaderboard key is used');
  return { stats, saved: JSON.parse(store[BOARD]) };
}

test('the test game goes, and a second start writes nothing', async () => {
  const { stats, saved } = await boot(testBoard());
  assert.deepEqual(saved, { players: {}, history: [], months: { '2026-09': {} } });
  const lb = await stats.leaderboard();
  assert.deepEqual([lb.players, lb.recent], [[], []]);
  await boot();
  assert.deepEqual(cmds, [`GET ${BOARD}`]);
});

test('family games next to it are untouched', async () => {
  const [a, b] = [testBoard(), familyBoard()];
  const { saved } = await boot({
    players: { ...a.players, ...b.players },
    history: [...b.history, ...a.history],
    months: { '2026-09': { ...a.months['2026-09'], ...b.months['2026-09'] } },
  });
  assert.deepEqual(saved, familyBoard());
});

test('no exact match: nothing is written', async () => {
  const near = [
    { ts: TS + 1 }, { game: 'cats' }, { winner: 'ProbeA' }, { players: ['ProbeB', 'ProbeA', 'Ann'] },
  ].map((change) => { const b = testBoard(); Object.assign(b.history[0], change); return b; });
  const moreGames = testBoard();
  moreGames.players.probea = row('ProbeA', 1, TS + 9, 2);
  for (const board of [familyBoard(), ...near, moreGames]) {
    const { saved } = await boot(board);
    assert.deepEqual(saved, board);
    assert.deepEqual(cmds, [`GET ${BOARD}`]);
  }
});
