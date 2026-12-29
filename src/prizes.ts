/**
 * LoToTo prize logic (pure logic, no database).
 *
 * Common rules (see the Fairness Manifest):
 *  - service fee 10%, reserve 10%, prize fund 80%;
 *  - category shares are taken from the collected amount (not from the prize fund);
 *  - several winners in a category split its pool equally (rounded down to 0.01 Gram,
 *    the remainder goes to rollover — deterministically);
 *  - categories without winners roll over in full (to the next jackpot);
 *  - one ticket — one prize (the highest category);
 *  - the minimum win equals the ticket price: if a category share per ticket is
 *    below the ticket price, the difference is topped up from the jackpot pool
 *    of the current draw;
 *  - 10% of sales go to the reserve until the reserve reaches its target. When the
 *    reserve is full, this 10% goes straight to the jackpot pool of the current draw.
 *
 * Categories, fields and reserve targets of each lottery are in lotteries.ts.
 */

import {
  getLottery,
  prizeFundShare,
  type CategoryDef,
  type LotteryId,
  type TicketNumbers,
  type WinNumbers,
} from './lotteries.js';

export const SERVICE_SHARE = 0.10;
/** Share of sales sent to the reserve fund. */
export const RESERVE_SHARE = 0.10;
/** Minimum guaranteed jackpot and reserve target (7 of 36 +1). */
export const JACKPOT_MIN_NANO = 10_000n * 1_000_000_000n;
export const RESERVE_TARGET_NANO = JACKPOT_MIN_NANO;
/** Sum of all category shares of sales (the prize fund). */
export const PRIZE_FUND_SHARE = 0.80;

/** Minimum payout is 0.01 Gram; everything smaller goes to the jackpot. */
export const PAYOUT_ROUND_NANO = 10_000_000n;

// ---- 7 of 36 +1 (kept for backward compatibility) ----

const LOTO_7X36 = getLottery('7x36');
export const CATEGORIES = LOTO_7X36.categories.map((c) => c.id);
export type LegacyCategory = 'jp' | '7' | '6p1' | '6' | '5p1' | '5' | '4p1' | '4' | '3p1';
export const PRIZE_SHARES = Object.fromEntries(
  LOTO_7X36.categories.map((c) => [c.id, c.share]),
) as Record<LegacyCategory, number>;

export interface TicketLike {
  main: number[]; // 7 numbers
  bonus: number;  // 1..4
}

/** Winning category of a 7 of 36 +1 ticket, or null. */
export function matchCategory(
  ticket: TicketLike,
  winMain: number[],
  winBonus: number,
): { category: LegacyCategory; matchCount: number; bonusHit: boolean } | null {
  return matchCategoryFor('7x36', { main: ticket.main, bonus: ticket.bonus, extra: [] }, {
    main: winMain,
    bonus: winBonus,
    extra: [],
  }) as { category: LegacyCategory; matchCount: number; bonusHit: boolean } | null;
}

export interface CategoryResult {
  category: string;
  poolNano: bigint;       // category share of sales (+ carry-in for the jackpot, + minimum-win top-up)
  winnersCount: number;
  perWinnerNano: bigint;  // 0 if there are no winners
  topupNano: bigint;      // added from the jackpot pool up to the minimum win (ticket price)
  rolloverNano: bigint;   // unclaimed amount / rounding dust -> next jackpot
}

export interface PrizeAllocation {
  results: CategoryResult[];
  /** ticketIndex -> win amount (winning tickets only) */
  winners: Map<number, { category: string; amountNano: bigint; matchCount: number; bonusHit: boolean }>;
  totalPaidNano: bigint;
  /** Sum of wins before rounding to 0.01 Gram (for audit). */
  totalAllocatedNano: bigint;
  totalRolloverNano: bigint;
  /** Amount sent to the reserve from this draw's sales. */
  reserveInNano: bigint;
  /** Reserve share added to the jackpot pool when the reserve is already full. */
  reserveToJackpotNano: bigint;
  /** Top-up of minimum winnings (up to the ticket price) taken from the jackpot pool. */
  minTopupNano: bigint;
}

function countHits(picked: number[], win: number[]): number {
  const s = new Set(win);
  let n = 0;
  for (const x of picked) if (s.has(x)) n++;
  return n;
}

/** Winning category of a ticket in a specific lottery, or null. */
export function matchCategoryFor(
  lotteryId: LotteryId | string,
  ticket: TicketNumbers,
  win: WinNumbers,
): { category: string; matchCount: number; bonusHit: boolean } | null {
  const lot = getLottery(lotteryId);
  const extra = ticket.extra ?? [];
  const winExtra = win.extra ?? [];
  const bonusField = lot.entry.bonus != null;
  const bonusHit = bonusField && ticket.bonus === win.bonus;
  const matchCount = countHits(ticket.main, win.main) + countHits(extra, winExtra) + (bonusHit ? 1 : 0);

  for (const cat of lot.categories as CategoryDef[]) {
    if (cat.match({ main: ticket.main, bonus: ticket.bonus, extra }, { main: win.main, bonus: win.bonus, extra: winExtra })) {
      // For 12 of 24 "0 of 12" is also a jackpot: matchCount stays 0.
      return { category: cat.id, matchCount, bonusHit };
    }
  }
  return null;
}

export function allocatePrizesFor(
  lotteryId: LotteryId | string,
  tickets: TicketNumbers[],
  win: WinNumbers,
  collectedNano: bigint,
  jackpotCarryInNano: bigint = 0n,
  reserveBalanceNano: bigint = 0n,
  reserveTargetOverrideNano?: bigint,
): PrizeAllocation {
  const lot = getLottery(lotteryId);
  const reserveTargetNano = reserveTargetOverrideNano ?? lot.reserveTargetNano;

  // 0. Reserve: 10% of sales go to the reserve until it reaches the target.
  //    When the reserve is full — this 10% goes straight to the jackpot pool.
  const reserveShareMilli = BigInt(Math.round(RESERVE_SHARE * 1_000_000));
  const reserveShareNano = (collectedNano * reserveShareMilli) / 1_000_000n;
  const roomNano = reserveBalanceNano >= reserveTargetNano ? 0n : reserveTargetNano - reserveBalanceNano;
  const reserveInNano = reserveShareNano < roomNano ? reserveShareNano : roomNano;
  const reserveToJackpotNano = reserveShareNano - reserveInNano;

  // 1. Group tickets by category
  const byCategory = new Map<string, number[]>();
  const ticketMatch = new Map<number, { category: string; matchCount: number; bonusHit: boolean }>();
  tickets.forEach((t, idx) => {
    const m = matchCategoryFor(lot.id, t, win);
    if (!m) return;
    ticketMatch.set(idx, m);
    const arr = byCategory.get(m.category) ?? [];
    arr.push(idx);
    byCategory.set(m.category, arr);
  });

  // 2. Pools and split. The jackpot gets its share of sales, carry-in and the
  //    reserve share (if the reserve is full). Minimum winnings are topped up
  //    from the jackpot pool: a winning ticket never pays less than the ticket price.
  const minPayoutNano = lot.ticketPriceNano;
  const jpCat = lot.categories.find((c) => c.id === 'jp');
  let jackpotPool = 0n;
  if (jpCat) {
    const jpShareMilli = BigInt(Math.round(jpCat.share * 1_000_000));
    jackpotPool = (collectedNano * jpShareMilli) / 1_000_000n + jackpotCarryInNano + reserveToJackpotNano;
  }

  interface CatCalc {
    idxs: number[];
    pool: bigint;
    perWinnerRaw: bigint;
    perWinner: bigint;
    topup: bigint;
  }
  const calc = new Map<string, CatCalc>();
  let minTopup = 0n;

  // Non-jackpot categories first: top up minimum winnings from the jackpot pool.
  // If the jackpot pool is not enough, the top-up is shared equally and rounded
  // down to 0.01 Gram per winner — deterministically.
  for (const cat of lot.categories) {
    if (cat.id === 'jp') continue;
    const shareMilli = BigInt(Math.round(cat.share * 1_000_000));
    const pool = (collectedNano * shareMilli) / 1_000_000n;
    const idxs = byCategory.get(cat.id) ?? [];
    let perWinnerRaw = 0n;
    let perWinner = 0n;
    let topup = 0n;
    if (idxs.length > 0) {
      const count = BigInt(idxs.length);
      perWinnerRaw = pool / count;                                        // before rounding (for audit)
      perWinner = (perWinnerRaw / PAYOUT_ROUND_NANO) * PAYOUT_ROUND_NANO; // payout is a multiple of 0.01 Gram
      if (perWinner < minPayoutNano && jackpotPool > 0n) {
        const needPer = minPayoutNano - perWinner;
        const needTotal = needPer * count;
        let addPer: bigint;
        if (needTotal <= jackpotPool) {
          addPer = needPer;
        } else {
          addPer = ((jackpotPool / count) / PAYOUT_ROUND_NANO) * PAYOUT_ROUND_NANO;
          if (addPer > needPer) addPer = needPer;
        }
        if (addPer > 0n) {
          topup = addPer * count;
          jackpotPool -= topup;
          perWinner += addPer;
          perWinnerRaw += addPer;
          minTopup += topup;
        }
      }
    }
    calc.set(cat.id, { idxs, pool, perWinnerRaw, perWinner, topup });
  }

  // The jackpot itself is split from the remaining jackpot pool.
  if (jpCat) {
    const idxs = byCategory.get('jp') ?? [];
    let perWinnerRaw = 0n;
    let perWinner = 0n;
    if (idxs.length > 0) {
      const count = BigInt(idxs.length);
      perWinnerRaw = jackpotPool / count;
      perWinner = (perWinnerRaw / PAYOUT_ROUND_NANO) * PAYOUT_ROUND_NANO;
    }
    calc.set('jp', { idxs, pool: jackpotPool, perWinnerRaw, perWinner, topup: 0n });
  }

  // 3. Category results
  const winners: PrizeAllocation['winners'] = new Map();
  const results: CategoryResult[] = [];
  let totalPaid = 0n;
  let totalAllocated = 0n;
  let totalRollover = 0n;

  for (const cat of lot.categories) {
    const c = calc.get(cat.id)!;
    const poolTotal = c.pool + c.topup;
    const paid = c.perWinner * BigInt(c.idxs.length);
    const rollover = poolTotal - paid; // unclaimed amount + rounding dust -> rollover
    if (c.idxs.length > 0) {
      totalAllocated += c.perWinnerRaw * BigInt(c.idxs.length);
      for (const idx of c.idxs) {
        const m = ticketMatch.get(idx)!;
        winners.set(idx, { category: cat.id, amountNano: c.perWinner, matchCount: m.matchCount, bonusHit: m.bonusHit });
      }
    }
    totalPaid += paid;
    totalRollover += rollover;
    results.push({
      category: cat.id,
      poolNano: poolTotal,
      winnersCount: c.idxs.length,
      perWinnerNano: c.perWinner,
      topupNano: c.topup,
      rolloverNano: rollover,
    });
  }

  // Remainder of the prize fund (if category shares sum to less than their total) also rolls over.
  const prizeFundMilli = BigInt(Math.round(prizeFundShare(lot) * 1_000_000));
  const prizeFund = (collectedNano * prizeFundMilli) / 1_000_000n;
  let poolsFromCollected = 0n;
  for (const r of results) {
    poolsFromCollected +=
      r.poolNano - r.topupNano -
      (r.category === 'jp' ? jackpotCarryInNano + reserveToJackpotNano - minTopup : 0n);
  }
  totalRollover += prizeFund - poolsFromCollected;

  return {
    results,
    winners,
    totalPaidNano: totalPaid,
    totalAllocatedNano: totalAllocated,
    totalRolloverNano: totalRollover,
    reserveInNano,
    reserveToJackpotNano,
    minTopupNano: minTopup,
  };
}

/**
 * Prize allocation for a 7 of 36 +1 draw (compatible wrapper).
 * collectedNano — total sales; jackpotCarryInNano — rollover from previous draws;
 * reserveBalanceNano — reserve balance before the draw; reserveTargetNano — reserve target.
 */
export function allocatePrizes(
  tickets: TicketLike[],
  winMain: number[],
  winBonus: number,
  collectedNano: bigint,
  jackpotCarryInNano: bigint = 0n,
  reserveBalanceNano: bigint = 0n,
  reserveTargetNano: bigint = RESERVE_TARGET_NANO,
): PrizeAllocation {
  return allocatePrizesFor(
    '7x36',
    tickets.map((t) => ({ main: t.main, bonus: t.bonus, extra: [] })),
    { main: winMain, bonus: winBonus, extra: [] },
    collectedNano,
    jackpotCarryInNano,
    reserveBalanceNano,
    reserveTargetNano,
  );
}
