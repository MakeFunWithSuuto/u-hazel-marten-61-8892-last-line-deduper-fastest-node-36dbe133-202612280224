'use strict';
// Keeps the last copy of every line. The text is walked from its end, so the first copy met is the
// one to keep. main.ts only loads this file: Node.js parses main.ts for types on every start, and a
// .cjs file is spared that.
const fs = require('node:fs');

const LF = 10;
const inDir = process.env.MAKEFUN_INPUT_DIR || '/input', outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const name = fs.readdirSync(inDir).find((x) => x.endsWith('.in'));
const inPath = inDir + '/' + name, outPath = outDir + '/' + name.slice(0, -3) + '.out';
const fd = fs.openSync(inPath, 'r');
const size = fs.fstatSync(fd).size;

// Any input, slowly: for one line, for files too small to pay for a compile, for more lines than the slots take.
function plain() {
  const text = fs.readFileSync(inPath);
  if (text.indexOf(LF) === size - 1) return fs.writeFileSync(outPath, text); // one line is its own answer
  const lines = text.latin1Slice(0, size - 1).split('\n');
  const seen = new Set();
  const out = [];
  for (let i = lines.length - 1; i >= 0; i--) if (!seen.has(lines[i])) { seen.add(lines[i]); out.push(lines[i]); }
  fs.writeFileSync(outPath, out.reverse().join('\n') + '\n', 'latin1');
}
// process.exit, here and at the end, spares the event loop's farewell
if (size < 262144 || size > 8380000) { plain(); process.exit(0); }

// One heap holds everything: up to 2 ** 20 slots from 0 on, a batch of line ends, the new lines of
// the batch, the number of slots, a window on the text, the output. Pages nothing writes to cost
// nothing, so the window is used again for every chunk, and only a line longer than a chunk makes it grow.
const CHUNK = 1 << 16; // bytes read at a time
const BATCH = 1 << 14; // bytes gone through at a time
const ENDS = 1 << 22, NEWS = ENDS + (1 << 16), BITS = NEWS + (1 << 16) + 32, WINDOW = BITS + 32;
const WINDOW_END = (WINDOW + size + CHUNK) & ~3;
const OUT_END = WINDOW_END + size + 128;
let heapSize = 1 << 24;
while (heapSize < OUT_END + 64) heapSize += 1 << 24;
const heap = new ArrayBuffer(heapSize);
const T = Buffer.from(heap), I = new Int32Array(heap);

// The loops are asm.js, the typed subset of JavaScript: the engine compiles it once, from the
// source below, to integer code, with no warm-up runs and nothing to deoptimize. Two things here are
// for the start, which every run pays for: the engine reads the block several times, so the notes on
// it stand before it, and it builds a way in for every list of argument types, so all take three.
//
// scan appends the places of the LFs in the words from hi down to lo to the list at p, last first.
//   t has the top bit of every byte that is an LF. No line is empty, so a word holds two at most, and
//   of two the lower is in byte 0 or 1. Both places are written, and p moves on by as many as count.
//
// look looks up the lines between the ends listed from p to last and lists the new ones from s on.
//   A line is known by two hashes, h for the pair of slots and g for what stands in one: 50 bits
//   together, or 51. a is the four bytes before the LF at e, b the four before those. In a line of
//   under eight bytes what stands before it is shifted out, but for the LF, which marks the length.
//   In a longer one the loop takes in the rest by fours, and then come the LF before the line and its
//   first three bytes; some of them were met already, so the length is mixed in too.
//   0 is an empty slot, so no g is 0. The line met last stands first in its pair, and the old first
//   moves over unless it is this line. Both slots are written at places known before they are read, so
//   the look-ups of the next lines need not wait for this one. Two other lines in the pair send the
//   line on to the pairs that follow. z is 1 when the line is new.
//
// copy copies the lines listed from s to last to the output, which starts at w, by whole words of the
//   output. m keeps the bytes from w on in the word that holds w. What lands before a line is
//   overwritten by the next one.
const { scan, look, copy } = (function (stdlib, foreign, heap) {
  'use asm';
  var H = new stdlib.Int32Array(heap);
  var imul = stdlib.Math.imul;
  var clz32 = stdlib.Math.clz32;

  function scan(hi, lo, p) {
    hi = hi | 0; lo = lo | 0; p = p | 0;
    var x = 0, t = 0;
    for (; (hi | 0) >= (lo | 0); hi = (hi - 4) | 0) {
      x = H[hi >> 2] ^ 0x0a0a0a0a;
      t = ~(((x & 0x7f7f7f7f) + 0x7f7f7f7f) | x | 0x7f7f7f7f);
      H[p >> 2] = hi + 3 - (clz32(t) >>> 3);
      H[(p + 4) >> 2] = hi + 1 - ((t >>> 7) & 1);
      p = (p + ((imul(t >>> 7, 0x01010101) >>> 24) << 2)) | 0;
    }
    return p | 0;
  }

  function look(p, last, s) {
    p = p | 0; last = last | 0; s = s | 0;
    var e = 0, q = 0, n = 0, r = 0, a = 0, b = 0, c = 0, d = 0, z = 0, h = 0, g = 0, k = 0, i = 0, shift = 0, mask = 0;
    i = H[4325408 >> 2] | 0; // at BITS
    shift = (33 - i) | 0;
    mask = ((4 << i) - 1) | 0;
    e = H[p >> 2] | 0;
    for (; (p | 0) < (last | 0); p = (p + 4) | 0) {
      q = H[(p + 4) >> 2] | 0;
      n = (e - q - 1) | 0;
      r = (e & 3) << 3;
      c = H[(e - 4) >> 2] | 0;
      a = (c >>> r) | ((H[e >> 2] << 1) << (31 - r));
      d = H[(e - 8) >> 2] | 0;
      b = (d >>> r) | ((c << 1) << (31 - r));
      if ((n | 0) < 8) {
        z = (3 - n) >> 31;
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
        r = (q & 3) << 3;
        a = (H[q >> 2] >>> r) ^ ((H[(q + 4) >> 2] << 1) << (31 - r)) ^ n;
        h = imul(h ^ (h >>> 15) ^ a, 0x9e3779b1);
        g = imul(g ^ (g >>> 13) ^ a, 0x85ebca6b);
      }
      g = g | ((g | 0) == 0);
      h = (h >>> shift) << 3;
      k = H[h >> 2] | 0;
      c = H[(h + 4) >> 2] | 0;
      d = (k | 0) != (g | 0);
      z = d & ((c | 0) != (g | 0));
      if (z & ((c | 0) != 0)) {
        while (1) {
          h = (h + 8) & mask;
          k = H[h >> 2] | 0;
          c = H[(h + 4) >> 2] | 0;
          if (((k | 0) == (g | 0)) | ((c | 0) == (g | 0))) {
            z = 0;
            break;
          }
          if ((k | 0) == 0) {
            H[h >> 2] = g;
            break;
          }
          if ((c | 0) == 0) {
            H[(h + 4) >> 2] = g;
            break;
          }
        }
      } else {
        H[h >> 2] = g;
        H[(h + 4) >> 2] = c ^ ((k ^ c) & (0 - d));
      }
      H[s >> 2] = p;
      s = (s + (z << 2)) | 0;
      e = q;
    }
    return s | 0;
  }

  function copy(s, last, w) {
    s = s | 0; last = last | 0; w = w | 0;
    var e = 0, q = 0, p = 0, i = 0, r = 0, a = 0, b = 0, o = 0, m = 0;
    for (; (s | 0) < (last | 0); s = (s + 4) | 0) {
      p = H[s >> 2] | 0;
      e = H[p >> 2] | 0;
      q = H[(p + 4) >> 2] | 0;
      o = w & ~3;
      i = (e + 1 - (w & 3)) | 0;
      m = -1 << ((w & 3) << 3);
      r = (i & 3) << 3;
      a = H[i >> 2] | 0;
      b = H[(i + 4) >> 2] | 0;
      H[o >> 2] = (H[o >> 2] & m) | (((a >>> r) | ((b << 1) << (31 - r))) & ~m);
      b = H[(i - 4) >> 2] | 0;
      H[(o - 4) >> 2] = (b >>> r) | ((a << 1) << (31 - r));
      a = H[(i - 8) >> 2] | 0;
      H[(o - 8) >> 2] = (a >>> r) | ((b << 1) << (31 - r));
      w = (w - e + q) | 0;
      for (o = (o - 12) | 0; (o + 3 | 0) >= (w | 0); o = (o - 4) | 0) {
        i = (i - 4) | 0;
        b = H[(i - 8) >> 2] | 0;
        H[o >> 2] = (b >>> r) | ((a << 1) << (31 - r));
        a = b;
      }
    }
    return w | 0;
  }

  return { scan: scan, look: look, copy: copy };
})(globalThis, null, heap);

// Goes through the whole file with 2 ** bits slots; bits is 0 for a guess from the first batch.
// Returns where the output starts, or 0 when the slots are too few.
function run(bits) {
  let w = OUT_END, p = ENDS, room = 0;
  let left = WINDOW_END; // where the text in the window starts, always at a word
  for (let pos = size; pos > 0;) {
    const len = Math.min(CHUNK, pos);
    pos -= len;
    const from = left - len;
    for (let got = 0; got < len;) got += fs.readSync(fd, T, from + got, len - got, pos + got);
    if (pos === 0) { T.fill(0, from - 4, from); T[from - 1] = LF; } // ends the line before the first
    const stop = (pos === 0 ? from - 1 : from) & ~3;
    for (let hi = left - 4; hi >= stop;) {
      const lo = Math.max(hi - BATCH + 4, stop);
      p = scan(hi, lo, p);
      hi = lo - 4;
      if (p > ENDS + 4) {
        if (room === 0) {
          if (bits === 0) bits = size / BATCH * (p - ENDS) / 4 < 640000 ? 19 : 20;
          I[BITS >> 2] = bits;
          room = 7 << (bits - 1); // seven eighths of the slots, at four bytes a line
          // Writes to every page of the slots: a page that is read first and written later faults twice.
          for (let i = 0; i < 1 << bits; i += 1024) I[i] = 0;
        }
        const s = look(ENDS, p - 4, NEWS);
        w = copy(NEWS, s, w);
        room -= s - NEWS;
        if (room < 4 * BATCH) return 0;
        I[ENDS >> 2] = I[(p - 4) >> 2]; // the line this batch cut goes on in the next
        p = ENDS + 4;
      }
    }
    left = from;
    const last = I[ENDS >> 2];
    if (pos > 0 && last < WINDOW_END - CHUNK / 2) { // the cut line goes to the end of the window
      left = (WINDOW_END - (last + 1 - from)) & ~3;
      T.copyWithin(left, from, last + 1);
      I[ENDS >> 2] = left + last - from;
    }
  }
  return w;
}

let w = run(0);
if (w === 0) {
  T.fill(0, 0, ENDS);
  w = run(20);
}
if (w === 0) plain();
else fs.writeFileSync(outPath, T.subarray(w, OUT_END));
process.exit(0);
