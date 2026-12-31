'use strict';
// How to play: opens when a game starts (not after a reload, not after "Don't show again"), and its cards say what the server does.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Game } = require('../server/game');
const { BluffGame, START_DICE } = require('../server/bluff');
const { StraysGame, MIN_PLAYERS, DAY_MS } = require('../server/strays');
const { CARD_DEFS, EXPANSIONS } = require('../server/cards');
require('../server/actions');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'howto.js'), 'utf8');
const seats = (n) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}` }));

function page(stored = {}) {
  const opened = [];
  const ctx = {
    opened, stored,
    localStorage: { getItem: (k) => stored[k] ?? null },
    cardFace: (c) => { assert.equal(c.name, c.type === 'CAT' ? 'Max' : CARD_DEFS[c.type].name); return c.name; },
    dieHtml: (v, cls) => `[${v}${cls ? '*' : ''}]`, roleLabel: (r) => r,
  };
  vm.runInNewContext(`${src};openHowTo = (g) => opened.push(g.kind || 'cats'); howToTurn = () => {};`, ctx);
  return ctx;
}

test('opens each time a game starts, and only then', () => {
  const p = page();
  p.howToOnState(null);
  p.howToOnState({ phase: 'playing' });
  p.howToOnState({ phase: 'playing' });
  assert.deepEqual(p.opened, ['cats']);
  p.howToOnState({ phase: 'finished' });
  p.howToOnState({ phase: 'playing' }); // play again
  assert.deepEqual(p.opened, ['cats', 'cats']);
});

test('stays shut after a reload mid-game, and per game after "Don’t show again"', () => {
  const reload = page();
  reload.howToOnState({ phase: 'playing' });
  assert.deepEqual(reload.opened, []);
  const p = page({ ec_howto_cats: 'off' });
  for (const g of [null, { phase: 'playing' }, null, { phase: 'playing', kind: 'bluff' }]) p.howToOnState(g);
  assert.deepEqual(p.opened, ['bluff']);
});

test('three to six cards for every game and deck', () => {
  const { howToCards } = page();
  for (const [args, n] of [[['bluff'], 5], [['strays'], 4], [['cats', 'original', []], 5], [['cats', 'party', Object.keys(EXPANSIONS)], 6]]) {
    const cards = howToCards(...args);
    assert.equal(cards.length, n);
    for (const c of cards) assert.ok(c.title && c.text && c.pic);
  }
});

test('Exploding Cats: the cards match the server', () => {
  const g = new Game(seats(4), 'original', []);
  assert.equal(g.deck.filter((c) => c.type === 'EXPLODE').length, 3, 'one fewer than there are players');
  for (const p of g.players) assert.equal(p.hand.filter((c) => c.type === 'DEFUSE').length, 1, 'everyone starts with one Defuse');
  const play = (type) => {
    const me = g.currentPlayer(); const card = g.makeOne(type);
    me.hand.push(card);
    const deck = g.deck.length;
    assert.ok(g.playCards(me.id, [card.id], {}).ok);
    g.resolveAction();
    assert.equal(g.deck.length, deck, `${type} draws nothing`);
    return me;
  };
  assert.notEqual(play('SKIP').id, g.currentPlayer().id);
  assert.notEqual(play('ATTACK').id, g.currentPlayer().id);
  assert.equal(g.turnsRemaining, 2);
  play('FUTURE');
  assert.equal(g.pending.futureCards.length, 3);
});

test('Cat Bluff: the examples add up and the right one loses a die', () => {
  assert.equal(START_DICE, 5);
  const cards = page().howToCards('bluff');
  const pics = [cards[2], cards[4]].map((c) => c.pic.match(/<div class="dice-row">(.*?)<\/div>/)[1]);
  for (const pic of pics) {
    const dice = [...pic.matchAll(/\[(\d)(\*?)\]/g)].map((m) => ({ v: Number(m[1]), hit: !!m[2] }));
    const g = new BluffGame(seats(2));
    g.players[0].dice = dice.map((d) => d.v); g.players[1].dice = [2];
    assert.equal(g.countFace(3), 3);
    assert.equal(dice.filter((d) => d.hit).length, 3);
    for (const [qty, loser] of [[3, 'p1'], [4, 'p0']]) { // enough: the caller; too few: the bidder
      Object.assign(g, { turnIndex: 0, bid: null, pending: null });
      g.players[0].dice = dice.map((d) => d.v); g.players[1].dice = [2, 2];
      assert.ok(g.placeBid('p0', qty, 3).ok && g.callBluff('p1').ok);
      assert.equal(g.reveal.loserId, loser);
    }
  }
  const g = new BluffGame(seats(2));
  assert.ok(g.bidBeats(4, 5, { qty: 4, face: 3 }) && g.bidBeats(5, 2, { qty: 4, face: 3 }) && !g.bidBeats(4, 2, { qty: 4, face: 3 }));
});

test('Stray Cats: the cards match the server', () => {
  assert.equal(DAY_MS, 90000);
  for (let n = MIN_PLAYERS; n <= 10; n += 1) assert.equal(new StraysGame(seats(n)).aliveStrays().length, n >= 8 ? 2 : 1);
  const g = new StraysGame(seats(6));
  assert.ok(g.isQuietNight());
  g.startDay();
  const [a, b, c, d] = g.players;
  g.vote(a.id, b.id); g.vote(c.id, b.id); g.vote(d.id, null); // 2 votes, 1 skip, 3 who never voted
  g.onTimer();
  assert.equal(g.reveal.outId, null, 'no vote counts as a skip');
  assert.equal(g.reveal.skips, 4);
});
