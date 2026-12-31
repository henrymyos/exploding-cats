'use strict';
// The Games link leaves the page, so it asks first while a game is on and never gives the seat up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const src = read('client.js');
const start = src.indexOf('function openGameMenu()');
const end = src.indexOf('/* ---------------- all-time family leaderboard');
assert.ok(start > 0 && end > start, 'Games button not found in client.js');

function tapGames(game) {
  const els = { gamesBtn: { href: 'drawer' } };
  const ctx = { state: { game }, location: { href: 'here' }, open: false, stopped: false,
    openOverlay() { ctx.open = true; }, closeOverlay() { ctx.open = false; }, $: (id) => (els[id] ||= {}) };
  vm.runInNewContext(src.slice(start, end), ctx);
  els.gamesBtn.onclick({ preventDefault() { ctx.stopped = true; } });
  return { ctx, els };
}

test('menu, lobby and end screen: a plain link', () => {
  for (const game of [null, { phase: 'finished' }]) {
    const { ctx } = tapGames(game);
    assert.deepEqual([ctx.stopped, ctx.open], [false, false]);
  }
});

test('during a game it asks first', () => {
  const { ctx, els } = tapGames({ phase: 'playing' });
  assert.deepEqual([ctx.stopped, ctx.open, ctx.location.href], [true, true, 'here']);
  els.keepBtn.onclick();
  assert.deepEqual([ctx.open, ctx.location.href], [false, 'here']);
  els.yesBtn.onclick();
  assert.deepEqual([ctx.open, ctx.location.href], [false, 'drawer']);
});
