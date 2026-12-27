'use strict';

const { readdirSync, readFileSync, writeFileSync } = require('node:fs');

function nextPow2(n) {
  let p = 64;
  while (p < n) p <<= 1;
  return p;
}

function grow34(old) {
  const newCap = old.length << 1;
  const nt = new Int32Array(newCap);
  const nMask = newCap - 1;
  const rShift = Math.clz32(nMask);
  for (let i = 0; i < old.length; i++) {
    const v = old[i];
    if (v !== 0) {
      let ns = (Math.imul(v, 0x9e3779b1) >>> rShift) & nMask;
      while (nt[ns] !== 0) ns = (ns + 1) & nMask;
      nt[ns] = v;
    }
  }
  return nt;
}

function growGen(old) {
  const newCap = old.length; // old.length is oldCap * 2, so newCap = oldCap * 2
  const nt = new Int32Array(newCap << 1);
  const nMask = newCap - 1;
  for (let i = 0; i < old.length; i += 2) {
    const op1 = old[i];
    if (op1 !== 0) {
      const hh = old[i + 1];
      let ns = hh & nMask;
      while (nt[ns << 1] !== 0) ns = (ns + 1) & nMask;
      const n2 = ns << 1;
      nt[n2] = op1;
      nt[n2 + 1] = hh;
    }
  }
  return nt;
}

function hashLongTail(buf, start, scanLim, h) {
  let k = start;
  const lim4 = scanLim - 3;
  while (k < lim4) {
    const w = buf[k] | (buf[k + 1] << 8) | (buf[k + 2] << 16) | (buf[k + 3] << 24);
    h = Math.imul(h ^ w, 0x85ebca6b);
    h = (h << 13) | (h >>> 19);
    k += 4;
  }
  while (k < scanLim) {
    h = Math.imul(h ^ buf[k++], 0x9e3779b1);
  }
  return h;
}

function eqBytes(buf, a, b, len) {
  if (len > 48) {
    return buf.compare(buf, a, a + len, b, b + len) === 0;
  }
  for (let k = 0; k < len; k++) {
    if (buf[a + k] !== buf[b + k]) return false;
  }
  return true;
}

function copyRange(buf, dst, src, fullLen) {
  if (fullLen <= 32) {
    for (let k = fullLen - 1; k >= 0; k--) {
      buf[dst + k] = buf[src + k];
    }
  } else {
    buf.copyWithin(dst, src, src + fullLen);
  }
}

function dedupBuffer(buf, initCap34, initGCap) {
  const totalLen = buf.length;
  if (totalLen <= 2) return buf;
  if (buf.lastIndexOf(10, totalLen - 2) === -1) return buf;

  const seen1 = new Uint8Array(256);
  const seen2 = new Uint32Array(2048);

  let cap34 = initCap34;
  let t34 = new Int32Array(cap34);
  let mask34 = cap34 - 1;
  let rShift34 = Math.clz32(mask34);
  let count34 = 0;
  let limit34 = cap34 >>> 1;

  let gCap = initGCap;
  let gTab = new Int32Array(gCap << 1);
  let gMask = gCap - 1;
  let gCount = 0;
  let gLimit = gCap >>> 1;

  let writePos = totalLen;
  let end = totalLen - 1;

  while (end >= 0) {
    const p = end - 1;
    const b0 = buf[p];

    if (p === 0 || buf[p - 1] === 10) {
      if (seen1[b0] === 0) {
        seen1[b0] = 1;
        writePos -= 2;
        if (writePos !== p) {
          buf[writePos] = b0;
          buf[writePos + 1] = 10;
        }
      }
      end = p - 1;
      continue;
    }

    const b1 = buf[p - 1];
    if (p === 1 || buf[p - 2] === 10) {
      const k2 = (b1 << 8) | b0;
      const idx = k2 >>> 5;
      const bit = 1 << (k2 & 31);
      const w = seen2[idx];
      if ((w & bit) === 0) {
        seen2[idx] = w | bit;
        writePos -= 3;
        if (writePos !== p - 1) {
          buf[writePos + 2] = 10;
          buf[writePos + 1] = b0;
          buf[writePos] = b1;
        }
      }
      end = p - 2;
      continue;
    }

    const b2 = buf[p - 2];
    let k34 = 0;
    let shortLen = 0;
    if (p === 2 || buf[p - 3] === 10) {
      k34 = (10 << 24) | (b2 << 16) | (b1 << 8) | b0;
      shortLen = 3;
    } else {
      const b3Check = buf[p - 3];
      if (p === 3 || buf[p - 4] === 10) {
        k34 = (b3Check << 24) | (b2 << 16) | (b1 << 8) | b0;
        if (k34 !== 0) shortLen = 4;
      }
    }

    if (shortLen !== 0) {
      let slot = (Math.imul(k34, 0x9e3779b1) >>> rShift34) & mask34;
      let cur = t34[slot];
      if (cur !== k34) {
        if (cur !== 0) {
          while (true) {
            slot = (slot + 1) & mask34;
            cur = t34[slot];
            if (cur === 0 || cur === k34) break;
          }
        }
        if (cur === 0) {
          t34[slot] = k34;
          count34++;
          if (count34 > limit34) {
            t34 = grow34(t34);
            cap34 = t34.length;
            mask34 = cap34 - 1;
            rShift34 = Math.clz32(mask34);
            limit34 = cap34 >>> 1;
          }
          const full = shortLen + 1;
          writePos -= full;
          const s = end - shortLen;
          if (writePos !== s) {
            if (shortLen === 3) {
              buf[writePos + 3] = 10;
              buf[writePos + 2] = b0;
              buf[writePos + 1] = b1;
              buf[writePos] = b2;
            } else {
              buf[writePos + 4] = 10;
              buf[writePos + 3] = b0;
              buf[writePos + 2] = b1;
              buf[writePos + 1] = b2;
              buf[writePos] = buf[s];
            }
          }
        }
      }
      end -= shortLen + 1;
      continue;
    }

    // General line (len >= 5)
    const b3 = buf[p - 3];
    const w0 = (b3 << 24) | (b2 << 16) | (b1 << 8) | b0;
    let h = Math.imul(w0 ^ 0x243f6a88, 0x85ebca6b);

    let start = p - 3;
    if (p > 3 && buf[p - 4] !== 10) {
      let j = p - 4;
      let scanLim = p - 28;
      if (scanLim < 0) scanLim = 0;
      let hitNl = false;
      while (j >= scanLim) {
        const c = buf[j];
        if (c === 10) {
          hitNl = true;
          break;
        }
        h = Math.imul(h ^ c, 0x9e3779b1);
        j--;
      }
      if (hitNl) {
        start = j + 1;
      } else if (scanLim === 0) {
        start = 0;
      } else {
        start = buf.lastIndexOf(10, j) + 1;
        h = hashLongTail(buf, start, scanLim, h);
      }
    }

    const len = end - start;
    h ^= len;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;

    let slot = h & gMask;
    let idx2 = slot << 1;
    let offPlus1 = gTab[idx2];
    let found = false;

    while (offPlus1 !== 0) {
      if (gTab[idx2 + 1] === h) {
        const keptStart = offPlus1 - 1;
        if (keptStart + len < totalLen && buf[keptStart + len] === 10 && eqBytes(buf, keptStart, start, len)) {
          found = true;
          break;
        }
      }
      slot = (slot + 1) & gMask;
      idx2 = slot << 1;
      offPlus1 = gTab[idx2];
    }

    if (!found) {
      const fullLen = len + 1;
      writePos -= fullLen;
      if (writePos !== start) {
        copyRange(buf, writePos, start, fullLen);
      }
      gTab[idx2] = writePos + 1;
      gTab[idx2 + 1] = h;
      gCount++;
      if (gCount > gLimit) {
        gTab = growGen(gTab);
        gCap = gTab.length >>> 1;
        gMask = gCap - 1;
        gLimit = gCap >>> 1;
      }
    }

    end = start - 1;
  }

  return writePos === 0 ? buf : buf.subarray(writePos);
}

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const files = readdirSync(inDir);
let inName = '';
for (let i = 0; i < files.length; i++) {
  if (files[i].endsWith('.in')) {
    inName = files[i];
    break;
  }
}
const outName = inName.slice(0, -3) + '.out';
const inputBuf = readFileSync(`${inDir}/${inName}`);
const total = inputBuf.length;

if (total > 16384 && inputBuf.lastIndexOf(10, total - 2) !== -1) {
  // Run enough tiny iterations so V8 allocates feedback vectors and populates every branch before OSR
  const sampleSrc = Buffer.from(
    'a\nb\na\nab\ncd\nab\nabc\ndef\nghi\njkl\nabc\nabcd\nefgh\nijkl\nmnop\nabcd\n' +
    'abcde\nfghij\nklmno\npqrst\nuvwxy\nabcde\n' +
    '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n' +
    '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n' +
    '9876543210zyxwvutsrqponmlkjihgfedcbaZYXWVUTSRQPONMLKJIHGFEDCBA9876543210\n' +
    'z\n'
  );
  const scratch = Buffer.allocUnsafe(sampleSrc.length);
  for (let i = 0; i < 12; i++) {
    sampleSrc.copy(scratch);
    dedupBuffer(scratch, 4, 4);
  }
}

const cap34 = total < 16384 ? 64 : nextPow2(Math.min(1048576, Math.max(65536, total >>> 3)));
const gCap = total < 16384 ? nextPow2(total >>> 2) : nextPow2(Math.min(1048576, Math.max(65536, total >>> 3)));
const outputBuf = dedupBuffer(inputBuf, cap34, gCap);
writeFileSync(`${outDir}/${outName}`, outputBuf);
