import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCategoryFor, allocatePrizesFor, PRIZE_FUND_SHARE } from '../prizes.js';
import { LOTTERIES, getLottery } from '../lotteries.js';

const G = (n: number) => BigInt(Math.round(n * 1_000_000_000));

test('4Х20: категории 4×4, 3×4/4×3, 3×3, 3×2/2×3, 2×2, 2×1/1×2', () => {
  const win = { main: [1, 2, 3, 4], bonus: 0, extra: [11, 12, 13, 14] };
  const cat = (main: number[], extra: number[]) =>
    matchCategoryFor('4x20', { main, bonus: 0, extra }, win)?.category ?? null;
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

test('8 из 20 + 1: категории 8+1, 8, 7+1, 7, 6+1, 6, 5+1, 5, 4+1, 4', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8], bonus: 2, extra: [] };
  const cat = (main: number[], bonus: number) =>
    matchCategoryFor('8x20p1', { main, bonus, extra: [] }, win)?.category ?? null;
  const filler = (k: number) => Array.from({ length: 8 - k }, (_, i) => 20 - i);
  const t = (k: number, bonus: number) => cat([...Array.from({ length: k }, (_, i) => i + 1), ...filler(k)], bonus);
  assert.equal(t(8, 2), 'jp');
  assert.equal(t(8, 1), '8');
  assert.equal(t(7, 2), '7p1');
  assert.equal(t(7, 1), '7');
  assert.equal(t(6, 2), '6p1');
  assert.equal(t(6, 1), '6');
  assert.equal(t(5, 2), '5p1');
  assert.equal(t(5, 1), '5');
  assert.equal(t(4, 2), '4p1');
  assert.equal(t(4, 1), '4');
  assert.equal(t(3, 2), null);
  assert.equal(t(3, 1), null);
});

test('5 из 36: категории 5, 4, 3, 2', () => {
  const win = { main: [1, 2, 3, 4, 5], bonus: 0, extra: [] };
  const cat = (main: number[]) =>
    matchCategoryFor('5x36', { main, bonus: 0, extra: [] }, win)?.category ?? null;
  assert.equal(cat([1, 2, 3, 4, 5]), 'jp');
  assert.equal(cat([1, 2, 3, 4, 36]), '4');
  assert.equal(cat([1, 2, 3, 35, 36]), '3');
  assert.equal(cat([1, 2, 34, 35, 36]), '2');
  assert.equal(cat([1, 33, 34, 35, 36]), null);
});

test('Топ 12: категории 12/0, 11/1, 10/2, 9/3, 8/4', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], bonus: 0, extra: [] };
  const cat = (main: number[]) =>
    matchCategoryFor('top12', { main, bonus: 0, extra: [] }, win)?.category ?? null;
  const pick = (k: number) => [
    ...Array.from({ length: k }, (_, i) => i + 1),
    ...Array.from({ length: 12 - k }, (_, i) => 13 + i),
  ];
  assert.equal(cat(pick(12)), 'jp');
  assert.equal(cat(pick(0)), 'jp');
  assert.equal(cat(pick(11)), '11');
  assert.equal(cat(pick(1)), '11');
  assert.equal(cat(pick(10)), '10');
  assert.equal(cat(pick(2)), '10');
  assert.equal(cat(pick(9)), '9');
  assert.equal(cat(pick(3)), '9');
  assert.equal(cat(pick(8)), '8');
  assert.equal(cat(pick(4)), '8');
  assert.equal(cat(pick(7)), null);
  assert.equal(cat(pick(5)), null);
});

test('сумма долей категорий каждой лотереи = 80%', () => {
  for (const lot of LOTTERIES) {
    const total = lot.categories.reduce((a, c) => a + c.share, 0);
    assert.ok(Math.abs(total - 0.8) < 1e-9, `${lot.id}: ${total}`);
    assert.ok(Math.abs(total - PRIZE_FUND_SHARE) < 1e-9, `${lot.id}: ${total}`);
  }
});

test('5 из 36: джекпот получает carry-in и делится при победителе', () => {
  const win = { main: [1, 2, 3, 4, 5], bonus: 0, extra: [] };
  const tickets = [{ main: [1, 2, 3, 4, 5], bonus: 0, extra: [] }];
  const collected = G(1000); // 2000 билетов по 0.5 Gram
  const carryIn = G(500);
  const alloc = allocatePrizesFor('5x36', tickets, win, collected, carryIn);
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  // пул джекпота = 20% сборов + carry-in; резерв пуст, его 10% ушли в резерв
  assert.equal(jp.poolNano, G(200) + carryIn);
  assert.equal(alloc.reserveInNano, G(100));
  assert.equal(jp.rolloverNano, 0n);
  assert.equal(alloc.winners.get(0)?.amountNano, G(700));
});

test('минимальный выигрыш = цена билета: докид из пула джекпота', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8], bonus: 1, extra: [] };
  const ticket = { main: [1, 2, 3, 4, 17, 18, 19, 20], bonus: 2, extra: [] }; // категория 4
  const lot = getLottery('8x20p1');
  // сборы 8 Gram: пул категории «4» = 21% = 1.68 Gram, на 2 билета по 0.84 < цены 1 Gram
  const collected = G(8);
  const alloc = allocatePrizesFor('8x20p1', [ticket, ticket], win, collected);
  const cat4 = alloc.results.find((r) => r.category === '4')!;
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  assert.equal(cat4.winnersCount, 2);
  assert.equal(cat4.topupNano, G(0.32)); // по 0.16 Gram на билет
  assert.equal(cat4.perWinnerNano, lot.ticketPriceNano);
  assert.equal(alloc.minTopupNano, G(0.32));
  assert.equal(jp.poolNano, (collected * 180_000n) / 1_000_000n - G(0.32));
});

test('докид до минимального выигрыша ограничен пулом джекпота', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8], bonus: 1, extra: [] };
  const ticket = { main: [1, 2, 3, 4, 17, 18, 19, 20], bonus: 2, extra: [] }; // категория 4
  // сборы 10 Gram: пул категории «4» = 2.1 Gram на 5 билетов, нужно 5 Gram до минимума
  // в пуле джекпота только 18% = 1.8 Gram — его и отдаём
  const tickets = Array.from({ length: 5 }, () => ticket);
  const collected = G(10);
  const alloc = allocatePrizesFor('8x20p1', tickets, win, collected);
  const cat4 = alloc.results.find((r) => r.category === '4')!;
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  assert.equal(cat4.topupNano, G(1.8));
  assert.equal(cat4.perWinnerNano, G(0.78));
  assert.equal(jp.poolNano, 0n);
  assert.equal(alloc.minTopupNano, G(1.8));
  assert.equal(alloc.totalPaidNano, G(3.9));
});

test('неразыгранные категории уходят в ролловер целиком', () => {
  const win = { main: [1, 2, 3, 4, 5], bonus: 0, extra: [] };
  const tickets = [{ main: [10, 11, 12, 13, 14], bonus: 0, extra: [] }];
  const collected = G(100);
  const alloc = allocatePrizesFor('5x36', tickets, win, collected);
  assert.equal(alloc.totalPaidNano, 0n);
  // ролловер = призовой фонд 80% сборов (10% — сервис, 10% — резерв)
  assert.equal(alloc.totalRolloverNano, G(80));
});

test('резерв: 10% копятся до цели, полный резерв добавляет 10% в джекпот', () => {
  const win = { main: [1, 2, 3, 4, 5], bonus: 0, extra: [] };
  const tickets = [{ main: [10, 11, 12, 13, 14], bonus: 0, extra: [] }]; // без выигрыша
  const collected = G(100);
  const share = G(10); // 10%
  const lot = getLottery('5x36');
  // Резерв пуст: все 10% уходят в резерв
  const a = allocatePrizesFor('5x36', tickets, win, collected, 0n, 0n);
  assert.equal(a.reserveInNano, share);
  assert.equal(a.reserveToJackpotNano, 0n);
  assert.equal(a.totalRolloverNano, G(80));
  // Резерв полон: 10% идут в пул джекпота
  const b = allocatePrizesFor('5x36', tickets, win, collected, 0n, lot.reserveTargetNano);
  assert.equal(b.reserveInNano, 0n);
  assert.equal(b.reserveToJackpotNano, share);
  assert.equal(b.totalRolloverNano, G(90));
  // В резерве осталось место меньше 10%: добираем только до цели
  const almostFull = lot.reserveTargetNano - share / 2n;
  const c = allocatePrizesFor('5x36', tickets, win, collected, 0n, almostFull);
  assert.equal(c.reserveInNano, share / 2n);
  assert.equal(c.reserveToJackpotNano, share - share / 2n);
});

test('Топ 12: пулы считаются от сборов, джекпот — 12 или 0', () => {
  const win = { main: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], bonus: 0, extra: [] };
  const zero = [13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24];
  const eleven = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13];
  const tickets = [
    { main: zero, bonus: 0, extra: [] },
    { main: eleven, bonus: 0, extra: [] },
  ];
  const collected = G(1000); // 4000 билетов по 0.25 Gram
  const alloc = allocatePrizesFor('top12', tickets, win, collected, 0n, 0n);
  const jp = alloc.results.find((r) => r.category === 'jp')!;
  const c11 = alloc.results.find((r) => r.category === '11')!;
  assert.equal(jp.poolNano, G(200));
  assert.equal(c11.poolNano, G(50));
  assert.equal(alloc.winners.get(0)?.category, 'jp');
  assert.equal(alloc.winners.get(1)?.category, '11');
  assert.equal(alloc.reserveInNano, G(100));
});
