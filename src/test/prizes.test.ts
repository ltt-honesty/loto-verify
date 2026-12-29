import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchCategory,
  matchCategoryFor,
  allocatePrizes,
  allocatePrizesFor,
  PRIZE_SHARES,
  PRIZE_FUND_SHARE,
  JACKPOT_MIN_NANO,
} from '../index.js';
import { LOTTERIES } from '../index.js';

const WIN_MAIN = [1, 2, 3, 4, 5, 6, 7];
const WIN_BONUS = 2;

test('match categories', () => {
  const t = (main: number[], bonus: number) => matchCategory({ main, bonus }, WIN_MAIN, WIN_BONUS)?.category ?? null;
  assert.equal(t([1, 2, 3, 4, 5, 6, 7], 2), 'jp');
  assert.equal(t([1, 2, 3, 4, 5, 6, 7], 1), '7');
  assert.equal(t([1, 2, 3, 4, 5, 6, 36], 2), '6p1');
  assert.equal(t([1, 2, 3, 4, 5, 6, 36], 1), '6');
  assert.equal(t([1, 2, 3, 4, 5, 35, 36], 2), '5p1');
  assert.equal(t([1, 2, 3, 4, 5, 35, 36], 1), '5');
  assert.equal(t([1, 2, 3, 4, 34, 35, 36], 2), '4p1');
  assert.equal(t([1, 2, 3, 4, 34, 35, 36], 1), '4');
  assert.equal(t([1, 2, 3, 33, 34, 35, 36], 2), '3p1');
  assert.equal(t([1, 2, 3, 33, 34, 35, 36], 1), null); // 3 without the bonus — no prize
  assert.equal(t([1, 2, 32, 33, 34, 35, 36], 2), null); // 2 of 36 — no prize, even with the bonus
  assert.equal(t([1, 2, 32, 33, 34, 35, 36], 1), null);
  assert.equal(t([1, 31, 32, 33, 34, 35, 36], 2), null);
});

test('equal split, payouts are multiples of 0.01 Gram, remainder rolls over', () => {
  const tickets = [
    { main: [1, 2, 3, 4, 5, 35, 36], bonus: 1 }, // '5'
    { main: [1, 2, 3, 4, 5, 35, 36], bonus: 1 }, // '5'
    { main: [1, 2, 3, 4, 5, 35, 36], bonus: 1 }, // '5'
  ];
  const collected = 100_000_000_000n; // 100 Gram of sales
  const alloc = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected);
  const cat5 = alloc.results.find((r) => r.category === '5')!;
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  const pool = (collected * 20_000n) / 1_000_000n; // 2% = 2 Gram = 2_000_000_000 nano
  assert.equal(cat5.winnersCount, 3);
  // before rounding: 666_666_666.66… -> payout is a multiple of 0.01 Gram = 0.66 Gram < 1 Gram ticket price
  // top up from the jackpot to 1 Gram: 0.34 Gram per ticket, 1.02 Gram total
  const topupPer = 1_000_000_000n - 660_000_000n;
  assert.equal(cat5.topupNano, topupPer * 3n);
  assert.equal(cat5.perWinnerNano, 1_000_000_000n);
  assert.equal(cat5.poolNano, pool + topupPer * 3n);
  assert.equal(cat5.rolloverNano, 20_000_000n); // rounding dust -> rollover
  assert.equal(alloc.minTopupNano, topupPer * 3n);
  // the jackpot is not won: its pool is reduced by the top-up
  assert.equal(jp.poolNano, (collected * 400_000n) / 1_000_000n - topupPer * 3n);
  assert.equal(alloc.winners.size, 3);
  // audit: allocated before rounding is 3_019_999_998 nano
  assert.equal(alloc.totalAllocatedNano, (666_666_666n + topupPer) * 3n);
});

test('minimum-win top-up is capped by the jackpot pool', () => {
  const tickets = [{ main: [1, 2, 3, 4, 5, 6, 7], bonus: 1 }]; // '7', 1 Gram of sales
  const collected = 1_000_000_000n;
  const alloc = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected);
  const cat7 = alloc.results.find((r) => r.category === '7')!;
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  // category pool 20% = 0.2 Gram, 0.8 Gram short of the ticket price,
  // but the jackpot pool holds only 40% = 0.4 Gram
  assert.equal(cat7.topupNano, 400_000_000n);
  assert.equal(cat7.perWinnerNano, 600_000_000n);
  assert.equal(jp.poolNano, 0n);
  assert.equal(alloc.minTopupNano, 400_000_000n);
  assert.equal(alloc.totalPaidNano, 600_000_000n);
});

test('categories without winners roll over in full', () => {
  const tickets = [{ main: [10, 11, 12, 13, 14, 15, 16], bonus: 4 }]; // no hits
  const collected = 1_000_000_000n;
  const alloc = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected);
  assert.equal(alloc.totalPaidNano, 0n);
  // rollover = prize fund 80% of sales (10% — service, 10% — reserve)
  assert.equal(alloc.totalRolloverNano, (collected * 800_000n) / 1_000_000n);
});

test('the jackpot gets carry-in and is split when there is a winner', () => {
  const tickets = [{ main: [1, 2, 3, 4, 5, 6, 7], bonus: 2 }]; // jackpot!
  const collected = 1_000_000_000n;
  const carryIn = 500_000_000n;
  const alloc = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected, carryIn);
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  // jackpot pool = 40% of sales (400_000_000n) + carry-in; the reserve is empty, its 10% went to the reserve
  assert.equal(jp.poolNano, 400_000_000n + carryIn);
  assert.equal(alloc.reserveInNano, 100_000_000n);
  assert.equal(jp.rolloverNano, 0n);
  assert.equal(alloc.winners.get(0)?.amountNano, jp.poolNano);
});

test('reserve: 10% accumulates up to the target, a full reserve adds 10% to the jackpot', () => {
  const tickets = [{ main: [10, 11, 12, 13, 14, 15, 16], bonus: 4 }]; // no win
  const collected = 100_000_000_000n; // 100 Gram
  const share = (collected * 100_000n) / 1_000_000n; // 10% = 10 Gram
  // The reserve is empty: all 10% go to the reserve, only 40% to the jackpot
  const a = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected, 0n, 0n);
  assert.equal(a.reserveInNano, share);
  assert.equal(a.reserveToJackpotNano, 0n);
  assert.equal(a.totalRolloverNano, (collected * 800_000n) / 1_000_000n);
  // The reserve is full: the 10% has nowhere to go — it goes to the jackpot pool
  const b = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected, 0n, JACKPOT_MIN_NANO);
  assert.equal(b.reserveInNano, 0n);
  assert.equal(b.reserveToJackpotNano, share);
  // The jackpot was not won -> 80% of shares + 10% of the full reserve roll over
  assert.equal(b.totalRolloverNano, (collected * 900_000n) / 1_000_000n);
  // Less room in the reserve than 10%: top up only to the target
  const almostFull = JACKPOT_MIN_NANO - share / 2n;
  const c = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, collected, 0n, almostFull);
  assert.equal(c.reserveInNano, share / 2n);
  assert.equal(c.reserveToJackpotNano, share - share / 2n);
});

test('shares sum to 80%, the fund remainder rolls over, one ticket — one prize', () => {
  const total = Object.values(PRIZE_SHARES).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - PRIZE_FUND_SHARE) < 1e-9, `shares sum: ${total}`);
  assert.ok(Math.abs(total - 0.8) < 1e-9, `shares sum: ${total}`);
  const tickets = [{ main: [1, 2, 3, 4, 5, 6, 7], bonus: 1 }];
  const alloc = allocatePrizes(tickets, WIN_MAIN, WIN_BONUS, 1_000_000_000n);
  assert.equal(alloc.winners.size, 1);
  assert.equal(alloc.winners.get(0)?.category, '7');
});

test('category shares of every lottery sum to 80%', () => {
  for (const lot of LOTTERIES) {
    const total = lot.categories.reduce((a, c) => a + c.share, 0);
    assert.ok(Math.abs(total - 0.8) < 1e-9, `${lot.id}: ${total}`);
  }
});

test('4 of 20: categories 4x4, 3x4/4x3, 3x3, 3x2/2x3, 2x2', () => {
  const win = { main: [1, 2, 3, 4], bonus: 0, extra: [11, 12, 13, 14] };
  const cat = (main: number[], extra: number[]) =>
    matchCategoryFor('20x20', { main, bonus: 0, extra }, win)?.category ?? null;
  assert.equal(cat([1, 2, 3, 4], [11, 12, 13, 14]), 'jp');
  assert.equal(cat([1, 2, 3, 20], [11, 12, 13, 14]), '3x4');
  assert.equal(cat([1, 2, 3, 4], [11, 12, 13, 20]), '3x4');
  assert.equal(cat([1, 2, 3, 20], [11, 12, 13, 20]), '3x3');
  assert.equal(cat([1, 2, 3, 20], [11, 12, 19, 20]), '3x2');
  assert.equal(cat([1, 2, 19, 20], [11, 12, 13, 20]), '3x2');
  assert.equal(cat([1, 2, 19, 20], [11, 12, 19, 20]), '2x2');
  assert.equal(cat([1, 2, 19, 20], [11, 19, 18, 20]), '2x1');
  assert.equal(cat([1, 19, 18, 20], [11, 12, 19, 20]), '2x1');
  assert.equal(cat([1, 19, 18, 17], [11, 19, 18, 20]), null);
});

test('12 of 24: categories 12/0, 11, 10, 9, 8', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], bonus: 0, extra: [] };
  const cat = (main: number[]) =>
    matchCategoryFor('12x12', { main, bonus: 0, extra: [] }, win)?.category ?? null;
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 'jp');
  assert.equal(cat([13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]), 'jp');
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13]), '11');
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 14]), '10');
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 8, 9, 13, 14, 15]), '9');
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 8, 13, 14, 15, 16]), '8');
  assert.equal(cat([1, 2, 3, 4, 5, 6, 7, 13, 14, 15, 16, 17]), null);
});

test('12 of 24: jackpot and pools are computed from sales', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], bonus: 0, extra: [] };
  const tickets = [
    { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], bonus: 0, extra: [] },
    { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13], bonus: 0, extra: [] },
  ];
  const collected = 1000_000_000_000n; // 1000 Gram
  const alloc = allocatePrizesFor('12x12', tickets, win, collected, 0n, 0n);
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  const c11 = alloc.results.find((r) => r.category === '11')!;
  assert.equal(jp.poolNano, 400_000_000_000n);
  assert.equal(c11.poolNano, 200_000_000_000n);
  assert.equal(alloc.winners.get(0)?.category, 'jp');
  assert.equal(alloc.winners.get(1)?.category, '11');
  assert.equal(alloc.reserveInNano, 100_000_000_000n);
});

test('5 of 49 +1: categories 5+bonus, 5, 4+bonus, 4, 3+bonus, 3', () => {
  const win = { main: [1, 2, 3, 4, 5], bonus: 2, extra: [] };
  const cat = (main: number[], bonus: number) =>
    matchCategoryFor('5x49', { main, bonus, extra: [] }, win)?.category ?? null;
  assert.equal(cat([1, 2, 3, 4, 5], 2), 'jp');
  assert.equal(cat([1, 2, 3, 4, 5], 1), '5');
  assert.equal(cat([1, 2, 3, 4, 49], 2), '4p1');
  assert.equal(cat([1, 2, 3, 4, 49], 1), '4');
  assert.equal(cat([1, 2, 3, 48, 49], 2), '3p1');
  assert.equal(cat([1, 2, 3, 48, 49], 1), '3');
  assert.equal(cat([1, 2, 47, 48, 49], 2), null);
  assert.equal(cat([1, 2, 47, 48, 49], 1), null);
});

test('4 of 20: jackpot and pools are computed from sales', () => {
  const win = { main: [1, 2, 3, 4], bonus: 0, extra: [11, 12, 13, 14] };
  const tickets = [
    { main: [1, 2, 3, 4], bonus: 0, extra: [11, 12, 13, 14] },
    { main: [1, 2, 3, 20], bonus: 0, extra: [11, 12, 13, 14] },
  ];
  const collected = 1000_000_000_000n; // 1000 Gram
  const alloc = allocatePrizesFor('20x20', tickets, win, collected, 0n, 0n);
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  const c3x4 = alloc.results.find((r) => r.category === '3x4')!;
  assert.equal(jp.poolNano, 400_000_000_000n);
  assert.equal(c3x4.poolNano, 200_000_000_000n);
  assert.equal(alloc.winners.get(0)?.category, 'jp');
  assert.equal(alloc.winners.get(1)?.category, '3x4');
  assert.equal(alloc.reserveInNano, 100_000_000_000n);
});
