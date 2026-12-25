'use strict';
// End game stops the table for everyone and Leave hands your seat to a bot, so neither may act on the first tap.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'client.js'), 'utf8');
const start = src.indexOf('function openGameMenu()');
const end = src.indexOf("$('menuToggle').onclick");
assert.ok(start > 0 && end > start, 'game menu not found in client.js');

function menu() {
  const els = {}; const sent = []; let html = '';
  const ctx = {
    PLAYER_ID: 'me', sent, toast() {}, closeOverlay() { html = ''; }, goHome() { html = ''; },
    state: { code: 'ABCD', lobby: { hostId: 'me' }, game: { players: [{}, {}, {}, {}, {}] } },
    socket: { emit: (ev) => sent.push(ev) },
    openOverlay(h) { html = h; for (const k of Object.keys(els)) delete els[k]; },
    $: (id) => (html.includes(`id="${id}"`) ? (els[id] ||= {}) : null),
  };
  ctx.document = { getElementById: ctx.$ };
  vm.runInNewContext(src.slice(start, end) + ';openGameMenu();', ctx);
  return { tap: (id) => ctx.$(id).onclick(), html: () => html, sent };
}

for (const [btn, event, says] of [['endBtn', 'endGame', 'End the game for all 5 players?'], ['leaveBtn', 'leaveGame', 'A bot takes over your seat']]) {
  test(`${event} waits for a second tap`, () => {
    const m = menu();
    m.tap(btn);
    assert.deepEqual(m.sent, []);
    assert.ok(m.html().includes(says));
    m.tap('keepBtn');
    assert.deepEqual(m.sent, []);
    assert.equal(m.html(), '');
    const yes = menu();
    yes.tap(btn);
    yes.tap('yesBtn');
    assert.deepEqual(yes.sent, [event]);
  });
}
