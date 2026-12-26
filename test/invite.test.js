'use strict';
// Invite links: the QR code must stay scannable, and a link must win over the last room but not outlive joining.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
const ctx = { TextEncoder };
vm.runInNewContext(read('qr.js') + ';this.matrix = qrMatrix; this.svg = qrSvg;', ctx);

test('QR codes match ones read back by an outside decoder (Apple CoreImage, 2026-12-25)', () => {
  const hash = (t) => createHash('sha256').update(ctx.matrix(t).map((r) => r.map(Number).join('')).join('\n')).digest('hex').slice(0, 16);
  assert.equal(ctx.matrix('https://exploding-cats.onrender.com/?room=TCNY').length, 29);
  assert.equal(hash('HI'), '0a9a331601ee5143');
  assert.equal(hash('https://a.co/?room=ABCD1'), '263ae7e77b94392b');
  assert.equal(hash('https://exploding-cats.onrender.com/?room=TCNY'), '50b58af793ba847d');
  assert.equal(hash(`${'x'.repeat(105)}Z`), '47524b3afd974fe1');
});

test('a link too long for the code draws nothing instead of a wrong code', () => {
  assert.equal(ctx.matrix('x'.repeat(107)), null);
  assert.equal(ctx.svg('x'.repeat(107)), '');
});

function page(search) {
  const src = read('client.js');
  const start = src.indexOf('const inviteLink = ');
  const end = src.indexOf("$('copyLinkBtn').onclick");
  assert.ok(start > 0 && end > start, 'invite code not found in client.js');
  const els = {}; const classes = new Set(); const urls = [];
  const c = {
    URLSearchParams, location: { search, origin: 'https://x.test' }, state: { code: 'ABCD' },
    history: { replaceState: (_s, _t, u) => urls.push(u) },
    $: (id) => (els[id] ||= { classList: { add: (n) => classes.add(n), remove: (n) => classes.delete(n) } }),
  };
  vm.runInNewContext(src.slice(start, end) + ';this.clear = clearInvite; this.link = inviteLink;', c);
  return { els, classes, urls, clear: c.clear, link: c.link };
}

test('?room= fills in the code; joining cleans the address', () => {
  const p = page('?room=tcny');
  assert.equal(p.els.codeInput.value, 'TCNY');
  assert.ok(p.classes.has('invited'));
  p.clear();
  assert.ok(!p.classes.has('invited'));
  assert.deepEqual(p.urls, ['/']);
  assert.equal(p.link(), 'https://x.test/?room=ABCD');
});

test('no code or a junk code changes nothing', () => {
  for (const s of ['', '?room=', '?room=ABC', '?room=%3Cb%3E1']) {
    const p = page(s);
    p.clear();
    assert.deepEqual([Object.keys(p.els), p.urls], [[], []]);
  }
});
