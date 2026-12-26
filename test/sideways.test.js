'use strict';
// On a sideways phone CSS lays the seats out in one row, so the arc must let go of its inline positions (and set them again upright).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const src = read('client.js');
const start = src.indexOf('const sideways = ');
const end = src.indexOf('// Re-flow the arc on rotation');
assert.ok(start > 0 && end > start, 'seat layout not found in client.js');

function seat(active) {
  const style = {};
  Object.defineProperty(style, 'cssText', { set() { for (const k of Object.keys(style)) delete style[k]; } });
  return { style, dataset: { fresh: '1' }, offsetWidth: 100, offsetHeight: 40, offsetLeft: 700, classList: { contains: () => active } };
}

test('seats: arc upright, one row sideways, whoever is playing scrolled into view', () => {
  const seats = [seat(false), seat(false), seat(true)];
  const row = { children: seats, style: {}, clientWidth: 600, querySelector: () => seats[2], scrollTo(o) { row.scrolled = o.left; } };
  const mq = { matches: false };
  const ctx = { window: { innerHeight: 844, matchMedia: (q) => (q.includes('landscape') ? mq : { matches: true }) }, requestAnimationFrame: (f) => f() };
  vm.runInNewContext(src.slice(start, end) + ';this.arrange = arrangeOpponentsArc;', ctx);

  ctx.arrange(row);
  assert.ok(seats.every((s) => s.style.left && s.style.transform) && row.style.height);
  assert.equal(row.scrolled, undefined);

  mq.matches = true;
  ctx.arrange(row);
  assert.ok(seats.every((s) => !Object.keys(s.style).length));
  assert.equal(row.style.height, '');
  assert.equal(row.scrolled, 450);

  mq.matches = false;
  ctx.arrange(row);
  assert.ok(seats.every((s) => s.style.left));
});

test('client.js and styles.css agree on what counts as sideways', () => {
  const query = src.slice(start, end).match(/matchMedia\('([^']+)'\)/)[1];
  assert.ok(read('styles.css').includes(`@media ${query} {`));
});
