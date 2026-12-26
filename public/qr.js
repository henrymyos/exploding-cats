'use strict';
/* QR code for the room invite link, drawn in the browser so no link leaves the page.
   shortcut: byte mode, level L, versions 1-5 and one fixed mask, so at most 106 characters; use a library past that. */
const QR_VERSIONS = [[19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]; // [data, error-correction] codewords

// Rows of booleans (true = dark), or null when the text is too long.
function qrMatrix(text) {
  const bytes = new TextEncoder().encode(text);
  const v = QR_VERSIONS.findIndex(([data]) => bytes.length + 2 <= data) + 1;
  if (!v) return null;
  const [dataLen, eccLen] = QR_VERSIONS[v - 1];

  // data: mode 0100, 8-bit length, the bytes, a 0000 end mark, then padding
  const nibbles = [4, bytes.length >> 4, bytes.length & 15];
  for (const b of bytes) nibbles.push(b >> 4, b & 15);
  nibbles.push(0);
  const data = [];
  for (let i = 0; i < nibbles.length; i += 2) data.push(nibbles[i] << 4 | nibbles[i + 1]);
  for (let pad = 0xEC; data.length < dataLen; pad ^= 0xEC ^ 0x11) data.push(pad);

  // Reed-Solomon remainder over GF(256)
  const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = a << 1 ^ (a > 127 ? 0x11D : 0); } return r; };
  let gen = [1];
  for (let i = 0, root = 1; i < eccLen; i++, root = mul(root, 2)) {
    gen = [...gen, 0].map((c, j) => c ^ (j ? mul(gen[j - 1], root) : 0));
  }
  let ecc = new Array(eccLen).fill(0);
  for (const d of data) {
    const lead = d ^ ecc[0];
    ecc = [...ecc.slice(1), 0].map((c, j) => c ^ mul(gen[j + 1], lead));
  }

  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(null)); // null = free for data
  const square = (cy, cx, r, dark) => {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (m[cy + y] && cx + x >= 0 && cx + x < n) m[cy + y][cx + x] = dark(Math.max(Math.abs(x), Math.abs(y)));
    }
  };
  for (const [y, x] of [[3, 3], [3, n - 4], [n - 4, 3]]) square(y, x, 4, (d) => d !== 2 && d !== 4);
  if (v > 1) square(n - 7, n - 7, 2, (d) => d !== 1);
  for (let i = 8; i < n - 8; i++) m[6][i] = m[i][6] = i % 2 === 0;

  // format bits for level L + mask 0, written twice, plus the one always-dark square
  const F = 0b111011111000100;
  for (let i = 0; i < 15; i++) {
    const on = (F >> i & 1) === 1;
    m[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
    m[8][i < 8 ? n - 1 - i : i === 8 ? 7 : 14 - i] = on;
  }
  m[n - 8][8] = true;

  // data zigzags up and down in two-wide columns from the right, skipping the timing column
  const bits = [...data, ...ecc].flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].map((s) => b >> s & 1));
  let i = 0, up = true;
  for (let right = n - 1; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let k = 0; k < n; k++) {
      const y = up ? n - 1 - k : k;
      for (const x of [right, right - 1]) if (m[y][x] === null) m[y][x] = (bits[i++] === 1) !== ((x + y) % 2 === 0);
    }
  }
  return m;
}

// White tile with the 4-square quiet edge scanners need.
function qrSvg(text) {
  const m = qrMatrix(text);
  if (!m) return '';
  const size = m.length + 8;
  const path = m.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code that opens this room" shape-rendering="crispEdges">`
    + `<path fill="#fff" d="M0 0h${size}v${size}H0z"/><path d="${path}"/></svg>`;
}
