/**
 * SHINY CLEAN — Pure ISO/IEC 18004 QR Code SVG Generator
 * Zero external libraries. Byte mode (UTF-8), Error Correction Level M (15%).
 * Supports Versions 1–6 (up to 106 UTF-8 bytes) with full Reed-Solomon ECC
 * and optimal 8-mask penalty selection for reliable thermal print & scanner reads.
 */

// Version capacities for EC Level M: [version, totalDataCodewords, ecPerBlock, blocksG1, dataPerG1, blocksG2, dataPerG2, alignCoords]
const VERSION_SPECS = {
  1: { size: 21, data: 16, ec: 10, g1b: 1, g1d: 16, g2b: 0, g2d: 0, align: [] },
  2: { size: 25, data: 28, ec: 16, g1b: 1, g1d: 28, g2b: 0, g2d: 0, align: [6, 18] },
  3: { size: 29, data: 44, ec: 26, g1b: 1, g1d: 44, g2b: 0, g2d: 0, align: [6, 22] },
  4: { size: 33, data: 64, ec: 18, g1b: 2, g1d: 32, g2b: 0, g2d: 0, align: [6, 26] },
  5: { size: 37, data: 86, ec: 24, g1b: 2, g1d: 43, g2b: 0, g2d: 0, align: [6, 30] },
  6: { size: 41, data: 108, ec: 16, g1b: 4, g1d: 27, g2b: 0, g2d: 0, align: [6, 34] },
};

// GF(256) log / exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(data.length + ecLen);
  res.set(data, 0);
  for (let i = 0; i < data.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(data.length);
}

function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return Array.from(new TextEncoder().encode(String(str)));
  }
  const s = unescape(encodeURIComponent(String(str)));
  const out = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
  return out;
}

function pickVersion(byteLen) {
  // Byte mode overhead: 4 bits mode + 8 bits count (for versions 1..9) + 4 terminator bits
  for (let v = 1; v <= 6; v++) {
    if (byteLen + 2 <= VERSION_SPECS[v].data) return v;
  }
  return 6;
}

function buildCodewords(bytes, spec) {
  const maxBytes = spec.data - 2;
  const payload = bytes.length > maxBytes ? bytes.slice(0, maxBytes) : bytes;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(payload.length, 8); // Char count (versions 1..9)
  for (const b of payload) pushBits(b, 8);

  const totalBits = spec.data * 8;
  const term = Math.min(4, totalBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }
  const padBytes = [0xec, 0x11];
  let pi = 0;
  while (dataBytes.length < spec.data) {
    dataBytes.push(padBytes[pi % 2]);
    pi++;
  }

  // Split into RS blocks & interleave
  const blocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1b; i++) {
    const d = Uint8Array.from(dataBytes.slice(offset, offset + spec.g1d));
    offset += spec.g1d;
    blocks.push({ d, e: rsEncode(d, spec.ec) });
  }
  for (let i = 0; i < spec.g2b; i++) {
    const d = Uint8Array.from(dataBytes.slice(offset, offset + spec.g2d));
    offset += spec.g2d;
    blocks.push({ d, e: rsEncode(d, spec.ec) });
  }

  const out = [];
  const maxDataLen = Math.max(spec.g1d, spec.g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.d.length) out.push(blk.d[i]);
    }
  }
  for (let i = 0; i < spec.ec; i++) {
    for (const blk of blocks) {
      out.push(blk.e[i]);
    }
  }
  return out;
}

function makeMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function makeReserved(size) {
  return Array.from({ length: size }, () => new Uint8Array(size));
}

function placeFinder(grid, res, r0, c0) {
  const size = grid.length;
  for (let dr = -1; dr <= 7; dr++) {
    for (let dc = -1; dc <= 7; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      if (r < 0 || c < 0 || r >= size || c >= size) continue;
      let dark = 0;
      if (dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6) {
        const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        dark = edge || inner ? 1 : 0;
      }
      grid[r][c] = dark;
      res[r][c] = 1;
    }
  }
}

function placeAlignment(grid, res, r0, c0) {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const r = r0 + dr;
      const c = c0 + dc;
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) === 2 || (dr === 0 && dc === 0);
      grid[r][c] = dark ? 1 : 0;
      res[r][c] = 1;
    }
  }
}

function reserveFormatAndTiming(grid, res, version, spec) {
  const size = spec.size;
  placeFinder(grid, res, 0, 0);
  placeFinder(grid, res, 0, size - 7);
  placeFinder(grid, res, size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const bit = i % 2 === 0 ? 1 : 0;
    if (!res[6][i]) { grid[6][i] = bit; res[6][i] = 1; }
    if (!res[i][6]) { grid[i][6] = bit; res[i][6] = 1; }
  }

  // Alignment patterns
  if (spec.align.length >= 2) {
    for (const r of spec.align) {
      for (const c of spec.align) {
        if (res[r][c]) continue;
        placeAlignment(grid, res, r, c);
      }
    }
  }

  // Dark module
  grid[4 * version + 9][8] = 1;
  res[4 * version + 9][8] = 1;

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      res[8][i] = 1;
      res[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    res[8][size - 1 - i] = 1;
    res[size - 1 - i][8] = 1;
  }
}

function computeFormatBits(ecLevelBits, maskId) {
  // EC Level M = 0b00
  const data = (ecLevelBits << 3) | maskId;
  let rem = data << 10;
  const poly = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= poly << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function writeFormatInfo(grid, maskId) {
  const size = grid.length;
  const fmt = computeFormatBits(0b00, maskId); // Level M = 00
  const bit = (i) => (fmt >>> i) & 1;

  // Top-left around finder (MSB bit 14 -> LSB bit 0)
  const colPos = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i++) {
    grid[8][colPos[i]] = bit(14 - i);
  }
  const rowPos = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i++) {
    grid[rowPos[i]][8] = bit(6 - i);
  }

  // Bottom-left vertical + top-right horizontal copies
  for (let i = 0; i < 7; i++) {
    grid[size - 1 - i][8] = bit(14 - i);
  }
  for (let i = 0; i < 8; i++) {
    grid[8][size - 8 + i] = bit(7 - i);
  }
}

function maskFn(maskId, r, c) {
  switch (maskId) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function placeData(grid, res, codewords, maskId) {
  const size = grid.length;
  const bits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) bits.push((cw >>> i) & 1);
  }
  let bi = 0;
  let up = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (res[r][c]) continue;
        let bit = bi < bits.length ? bits[bi++] : 0;
        if (maskFn(maskId, r, c)) bit ^= 1;
        grid[r][c] = bit;
      }
    }
    up = !up;
  }
}

function scorePenalty(grid) {
  const size = grid.length;
  let penalty = 0;

  // Rule 1: runs of 5+ same color
  for (let r = 0; r < size; r++) {
    let run = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run++;
        if (run === 5) penalty += 3;
        else if (run > 5) penalty += 1;
      } else {
        run = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let run = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run++;
        if (run === 5) penalty += 3;
        else if (run > 5) penalty += 1;
      } else {
        run = 1;
      }
    }
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: dark ratio balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (grid[r][c] === 1) dark++;
  }
  const pct = (dark * 100) / (size * size);
  penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return penalty;
}

export function encodeQrMatrix(text) {
  const bytes = utf8Bytes(String(text || '000000'));
  const version = pickVersion(bytes.length);
  const spec = VERSION_SPECS[version];
  const codewords = buildCodewords(bytes, spec);

  const baseGrid = makeMatrix(spec.size);
  const reserved = makeReserved(spec.size);
  reserveFormatAndTiming(baseGrid, reserved, version, spec);

  let bestGrid = null;
  let bestScore = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseGrid.map((row) => Int8Array.from(row));
    placeData(candidate, reserved, codewords, mask);
    writeFormatInfo(candidate, mask);
    const sc = scorePenalty(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
    }
  }
  return bestGrid;
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderQrSvg(text, { size = 112, quiet = 4, showText = true, label = null } = {}) {
  const clean = String(text || '').trim() || '000000';
  const matrix = encodeQrMatrix(clean);
  const count = matrix.length;
  const totalModules = count + quiet * 2;
  const paths = [];

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (matrix[r][c] === 1) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  const caption = label !== null ? String(label) : clean;
  const textExtra = showText ? Math.max(4, Math.round(totalModules * 0.16)) : 0;
  const viewH = totalModules + textExtra;
  const pixelH = Math.round((size * viewH) / totalModules);
  const fontSize = (totalModules * 0.115).toFixed(2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${pixelH}" viewBox="0 0 ${totalModules} ${viewH}" shape-rendering="crispEdges" role="img" aria-label="رمز QR ${escapeAttr(caption)}" style="max-width:100%;height:auto;background:#fff;display:block;">
  <rect width="${totalModules}" height="${viewH}" fill="#fff"/>
  <path d="${paths.join('')}" fill="#000"/>
  ${showText ? `<text x="${totalModules / 2}" y="${totalModules + textExtra * 0.58}" text-anchor="middle" font-family="Consolas, monospace" font-size="${fontSize}" fill="#000" shape-rendering="auto">${escapeAttr(caption)}</text>` : ''}
</svg>`;
}
