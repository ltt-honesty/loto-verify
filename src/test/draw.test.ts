import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { generateDraw, verifyDraw, normalizeSeed, LOTO_7x36_1x4 } from '../index.js';

test('determinism: one seed — one result', () => {
  const seed = randomBytes(32).toString('hex');
  const a = generateDraw(seed);
  const b = generateDraw(seed);
  assert.deepEqual(a.main, b.main);
  assert.equal(a.bonus, b.bonus);
});

test('ranges and uniqueness on 20 000 random seeds', () => {
  for (let i = 0; i < 20_000; i++) {
    const r = generateDraw(randomBytes(32).toString('hex'));
    assert.equal(r.main.length, LOTO_7x36_1x4.mainCount);
    assert.equal(new Set(r.main).size, r.main.length, 'duplicate in the main field');
    for (const n of r.main) assert.ok(n >= 1 && n <= LOTO_7x36_1x4.mainMax, `out of range: ${n}`);
    assert.ok(r.bonus >= 1 && r.bonus <= LOTO_7x36_1x4.bonusMax, `bonus out of range: ${r.bonus}`);
    const sorted = [...r.main].sort((x, y) => x - y);
    assert.deepEqual(r.main, sorted, 'main must be sorted');
  }
});

test('invalid seeds are rejected', () => {
  assert.throws(() => normalizeSeed(''));
  assert.throws(() => normalizeSeed('zz'.repeat(32)));
  assert.throws(() => normalizeSeed('ab'.repeat(16))); // 16 bytes instead of 32
  assert.equal(normalizeSeed('AB'.repeat(32)), 'ab'.repeat(32)); // case normalization
});

test('verifyDraw accepts the right result and rejects a wrong one', () => {
  const seed = randomBytes(32).toString('hex');
  const r = generateDraw(seed);
  assert.equal(verifyDraw(seed, r.main, r.bonus).ok, true);
  const wrongBonus = r.bonus === 4 ? 1 : r.bonus + 1;
  assert.equal(verifyDraw(seed, r.main, wrongBonus).ok, false);
  const wrongMain = [...r.main];
  wrongMain[0] = wrongMain[0] === 36 ? 1 : wrongMain[0] + 1;
  if (new Set(wrongMain).size === wrongMain.length) {
    assert.equal(verifyDraw(seed, wrongMain, r.bonus).ok, false);
  }
});

test('reference vector (fixed when algorithm v1 was designed)', () => {
  // The vector makes any change of the algorithm break the test.
  const seed = 'a87619810b1b41e70a01b8f903cf69977e026f80d9fd5e4c197c298a96c61cfe';
  const r = generateDraw(seed);
  assert.deepEqual(
    { main: r.main, bonus: r.bonus },
    { main: [11, 20, 24, 27, 32, 35, 36], bonus: 4 },
  );
});
