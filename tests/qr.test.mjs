import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeQrMatrix, renderQrSvg } from '../public/js/qrcode.js';

function isFinderAt(matrix, r0, c0) {
  for (let dr = 0; dr < 7; dr++) {
    for (let dc = 0; dc < 7; dc++) {
      const edge = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inner = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const expected = edge || inner ? 1 : 0;
      if (matrix[r0 + dr][c0 + dc] !== expected) return false;
    }
  }
  return true;
}

test('generates valid QR matrix with finder, timing, and dark module for invoice codes', () => {
  const m = encodeQrMatrix('SC000001');
  const size = m.length;
  // Version 1 is 21x21
  assert.equal(size, 21);
  assert.equal(isFinderAt(m, 0, 0), true);
  assert.equal(isFinderAt(m, 0, size - 7), true);
  assert.equal(isFinderAt(m, size - 7, 0), true);
  // Dark module at (4*version + 9, 8)
  assert.equal(m[13][8], 1);
  // Timing patterns alternate on row 6 and col 6
  for (let i = 8; i < size - 8; i++) {
    assert.equal(m[6][i], i % 2 === 0 ? 1 : 0);
    assert.equal(m[i][6], i % 2 === 0 ? 1 : 0);
  }
  // No unassigned modules (-1)
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      assert.ok(m[r][c] === 0 || m[r][c] === 1);
    }
  }
});

test('renders crisp SVG QR code with invoice label', () => {
  const svg = renderQrSvg('SC000001', { size: 120, showText: true });
  assert.ok(svg.startsWith('<svg '));
  assert.ok(svg.includes('role="img"'));
  assert.ok(svg.includes('SC000001'));
  assert.ok(svg.includes('<path d="M'));

  const pieceSvg = renderQrSvg('SC000001-3', { size: 96, showText: false });
  assert.ok(!pieceSvg.includes('<text '));
});
