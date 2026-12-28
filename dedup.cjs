'use strict';
// Keeps the last copy of every line. The text is walked from its end, so the first copy met is the
// one to keep. main.ts only loads this file: Node.js parses main.ts for types on every start, and a
// .cjs file is spared that.
const fs = require('node:fs');

const LF = 10;
const inDir = process.env.MAKEFUN_INPUT_DIR || '/input', outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir).find((x) => x.endsWith('.in'));
const outPath = outDir + '/' + name.slice(0, -3) + '.out';
const fd = fs.openSync(inDir + '/' + name, 'r');
const size = fs.fstatSync(fd).size;

// One heap holds everything: 2 ** 20 slots from 0 on, a batch of line ends, the new lines of the
// batch, the text, the output. Pages nothing writes to cost nothing.
const ENDS = 1 << 22, NEWS = ENDS + (1 << 16), TEXT = NEWS + (1 << 16) + 64;
const OUT = (TEXT + size + 64 + 7) & ~7, OUT_END = OUT + size + 64;
let heapSize = 1 << 24;
while (heapSize < OUT_END + 64) heapSize += 1 << 24;
const heap = new ArrayBuffer(heapSize);
const T = Buffer.from(heap);
for (let at = 0; at < size;) at += fs.readSync(fd, T, TEXT + at, size - at, null);

if (T.indexOf(LF, TEXT) === TEXT + size - 1) { // one line is its own answer
  fs.writeFileSync(outPath, T.subarray(TEXT, TEXT + size));
  return;
}

// Any input, slowly: for files too small to pay for a compile, or with more lines than the slots take.
function plain() {
  const lines = T.latin1Slice(TEXT, TEXT + size - 1).split('\n');
  const seen = new Set();
  const out = [];
  for (let i = lines.length - 1; i >= 0; i--) if (!seen.has(lines[i])) { seen.add(lines[i]); out.push(lines[i]); }
  fs.writeFileSync(outPath, out.reverse().join('\n') + '\n', 'latin1');
}
if (size < 20000 || size > 8380000) return plain();

// The loops are asm.js, the typed subset of JavaScript: the engine compiles it once, from the
// source below, to integer code, with no warm-up runs and nothing to deoptimize.
const loops = (function (stdlib, foreign, heap) {
  'use asm';
  var H = new stdlib.Int32Array(heap);
  var B = new stdlib.Uint8Array(heap);
  var imul = stdlib.Math.imul;
  var clz32 = stdlib.Math.clz32;

  // Appends the places of the LFs in the words from hi down to lo to the list at p, last first.
  // No line is empty, so a word holds two at most.
  function scan(hi, lo, p) {
    hi = hi | 0; lo = lo | 0; p = p | 0;
    var x = 0, t = 0;
    for (; (hi | 0) >= (lo | 0); hi = (hi - 4) | 0) {
      x = H[hi >> 2] ^ 0x0a0a0a0a;
      t = ~(((x & 0x7f7f7f7f) + 0x7f7f7f7f) | x | 0x7f7f7f7f); // the top bit of every byte that is an LF
      H[p >> 2] = hi + 3 - (clz32(t) >>> 3);
      H[(p + 4) >> 2] = hi + 3 - (clz32(t & (0 - t)) >>> 3);
      p = (p + ((imul(t >>> 7, 0x01010101) >>> 24) << 2)) | 0;
    }
    return p | 0;
  }

  // Looks up the lines between the ends listed from p to last and lists the new ones from s on.
  // A line is known by two hashes, h for the slot and g for what stands in it: 52 bits together.
  function look(p, last, s) {
    p = p | 0; last = last | 0; s = s | 0;
    var e = 0, q = 0, n = 0, r = 0, a = 0, b = 0, c = 0, d = 0, z = 0, h = 0, g = 0, k = 0, i = 0;
    e = H[p >> 2] | 0;
    for (; (p | 0) < (last | 0); p = (p + 4) | 0) {
      q = H[(p + 4) >> 2] | 0;
      n = (e - q - 1) | 0;
      // a: the four bytes before the LF, b: the four before those
      r = (e & 3) << 3;
      c = H[(e - 4) >> 2] | 0;
      a = (c >>> r) | ((H[e >> 2] << 1) << (31 - r));
      d = H[(e - 8) >> 2] | 0;
      b = (d >>> r) | ((c << 1) << (31 - r));
      if ((n | 0) < 8) { // what stands before the line goes, the LF there stays and marks the length
        z = (3 - n) >> 31; // -1 from four bytes on
        a = a >>> ((24 - (n << 3)) & ~z);
        b = (b >>> (56 - (n << 3))) & z;
      }
      h = imul(a ^ imul(b, 0x2c1b3c6d), 0x9e3779b1);
      g = imul(a ^ (a >>> 15), 0x85ebca6b) ^ imul(b ^ (b >>> 13), 0xc2b2ae35);
      if ((n | 0) > 8) {
        for (i = (e - 12) | 0; (i | 0) > (q | 0); i = (i - 4) | 0) {
          c = H[i >> 2] | 0;
          a = (c >>> r) | ((d << 1) << (31 - r));
          d = c;
          h = imul(h ^ (h >>> 15) ^ a, 0x9e3779b1);
          g = imul(g ^ (g >>> 13) ^ a, 0x85ebca6b);
        }
        // the LF before the line and its first three bytes, some of them met already, so the length counts too
        r = (q & 3) << 3;
        a = (H[q >> 2] >>> r) ^ ((H[(q + 4) >> 2] << 1) << (31 - r)) ^ n;
        h = imul(h ^ (h >>> 15) ^ a, 0x9e3779b1);
        g = imul(g ^ (g >>> 13) ^ a, 0x85ebca6b);
      }
      g = g | ((g | 0) == 0); // 0 is an empty slot
      h = (h >>> 12) << 2;
      k = H[h >> 2] | 0;
      // the neighbour, when another line holds the first slot; chosen without a branch
      z = ((k | 0) != (g | 0)) & ((k | 0) != 0);
      c = H[(h ^ 4) >> 2] | 0;
      k = k ^ ((k ^ c) & (0 - z));
      h = h ^ (z << 2);
      while (((k | 0) != (g | 0)) & ((k | 0) != 0)) {
        h = ((h | 4) + 4) & 0x3fffff;
        k = H[h >> 2] | 0;
      }
      H[h >> 2] = g;
      H[s >> 2] = p;
      s = (s + (((k | 0) == 0) << 2)) | 0;
      e = q;
    }
    return s | 0;
  }

  // Copies the lines listed from s to last to the output, which starts at w.
  function copy(s, last, w) {
    s = s | 0; last = last | 0; w = w | 0;
    var e = 0, q = 0, n = 0, p = 0, i = 0;
    for (; (s | 0) < (last | 0); s = (s + 4) | 0) {
      p = H[s >> 2] | 0;
      e = H[p >> 2] | 0;
      q = H[(p + 4) >> 2] | 0;
      n = (e - q) | 0;
      // eight bytes whatever the length: the next line overwrites what was too many
      B[(w - 1) | 0] = 10;
      B[(w - 2) | 0] = B[(e - 1) | 0] | 0;
      B[(w - 3) | 0] = B[(e - 2) | 0] | 0;
      B[(w - 4) | 0] = B[(e - 3) | 0] | 0;
      B[(w - 5) | 0] = B[(e - 4) | 0] | 0;
      B[(w - 6) | 0] = B[(e - 5) | 0] | 0;
      B[(w - 7) | 0] = B[(e - 6) | 0] | 0;
      B[(w - 8) | 0] = B[(e - 7) | 0] | 0;
      for (i = 9; (i | 0) <= (n | 0); i = (i + 1) | 0) B[(w - i) | 0] = B[(e - i + 1) | 0] | 0;
      w = (w - n) | 0;
    }
    return w | 0;
  }

  return { scan: scan, look: look, copy: copy };
})(globalThis, null, heap);

const { scan, look, copy } = loops;
T[TEXT - 1] = LF; // ends the line before the first; the rest of the margins stays NUL
const I = new Int32Array(heap);
let w = OUT_END, p = ENDS, kept = 0;
let hi = (TEXT + size - 1) & ~3;
const stop = (TEXT - 1) & ~3;
while (hi >= stop) {
  const lo = Math.max(hi - 16380, stop);
  p = scan(hi, lo, p);
  hi = lo - 4;
  if (p > ENDS + 4) {
    if (kept + (p - ENDS) > 1 << 21) return plain(); // half the slots; both sides count four bytes a line
    const s = look(ENDS, p - 4, NEWS);
    w = copy(NEWS, s, w);
    kept += s - NEWS;
    I[ENDS >> 2] = I[(p - 4) >> 2]; // the line this batch cut goes on in the next
    p = ENDS + 4;
  }
}
fs.writeFileSync(outPath, T.subarray(w, OUT_END));
