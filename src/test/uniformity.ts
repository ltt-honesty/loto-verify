/**
 * Uniformity test (chi-square). Not a unit test — a statistical check of the algorithm.
 * Run: npm run uniformity
 *
 * Counts how often each main field number (1..36) and each bonus (1..4) appears
 * over a large number of draws and compares chi-square with the critical value (p=0.001).
 */

import { randomBytes } from 'node:crypto';
import { generateDraw, LOTO_7x36_1x4 } from '../index.js';

const DRAWS = 200_000; // 200k draws × 7 numbers = 1.4M main field observations

function chiSquare(counts: number[], expected: number): number {
  return counts.reduce((acc, c) => acc + (c - expected) ** 2 / expected, 0);
}

// critical chi-square values at p = 0.001
const CRIT: Record<number, number> = { 35: 66.62, 3: 16.27 };

const mainCounts = new Array(LOTO_7x36_1x4.mainMax).fill(0);
const bonusCounts = new Array(LOTO_7x36_1x4.bonusMax).fill(0);

console.time(`Run of ${DRAWS.toLocaleString()} draws`);
for (let i = 0; i < DRAWS; i++) {
  const r = generateDraw(randomBytes(32).toString('hex'));
  for (const n of r.main) mainCounts[n - 1]++;
  bonusCounts[r.bonus - 1]++;
}
console.timeEnd(`Run of ${DRAWS.toLocaleString()} draws`);

const mainExpected = (DRAWS * LOTO_7x36_1x4.mainCount) / LOTO_7x36_1x4.mainMax;
const bonusExpected = DRAWS / LOTO_7x36_1x4.bonusMax;
const chiMain = chiSquare(mainCounts, mainExpected);
const chiBonus = chiSquare(bonusCounts, bonusExpected);

console.log('\nMain field (1..36):');
console.log(`  expected per number: ${mainExpected.toFixed(0)}, min ${Math.min(...mainCounts)}, max ${Math.max(...mainCounts)}`);
console.log(`  chi-square = ${chiMain.toFixed(2)}  (df=35, critical at p=0.001: ${CRIT[35]})  ->  ${chiMain < CRIT[35] ? 'UNIFORM ✓' : 'BIASED ✗'}`);

console.log('\nBonus field (1..4):');
console.log(`  expected per number: ${bonusExpected.toFixed(0)}, counts: ${bonusCounts.join(', ')}`);
console.log(`  chi-square = ${chiBonus.toFixed(2)}  (df=3, critical at p=0.001: ${CRIT[3]})  ->  ${chiBonus < CRIT[3] ? 'UNIFORM ✓' : 'BIASED ✗'}`);

if (chiMain >= CRIT[35] || chiBonus >= CRIT[3]) process.exit(1);
