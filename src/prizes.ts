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
  poolNano: bigint;       // category share of sales (+ carry-in for the jackpot)
  winnersCount: number;
  perWinnerNano: bigint;  // 0 if there are no winners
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

  // 2. Pools and split
  const winners: PrizeAllocation['winners'] = new Map();
  const results: CategoryResult[] = [];
  let totalPaid = 0n;
  let totalAllocated = 0n;
  let totalRollover = 0n;

  for (const cat of lot.categories) {
    // pool = round(collected * share); the jackpot also gets carry-in
    // and the reserve share if the reserve is already full
    const shareMilli = BigInt(Math.round(cat.share * 1_000_000));
    let pool = (collectedNano * shareMilli) / 1_000_000n;
    if (cat.id === 'jp') pool += jackpotCarryInNano + reserveToJackpotNano;

    const idxs = byCategory.get(cat.id) ?? [];
    let perWinner = 0n;
    let rollover = pool;

    if (idxs.length > 0) {
      const perWinnerRaw = pool / BigInt(idxs.length);                    // before rounding (for audit)
      perWinner = (perWinnerRaw / PAYOUT_ROUND_NANO) * PAYOUT_ROUND_NANO; // payout is a multiple of 0.01 Gram
      totalAllocated += perWinnerRaw * BigInt(idxs.length);
      const paid = perWinner * BigInt(idxs.length);
      rollover = pool - paid;                        // unclaimed amount + rounding dust -> rollover
      for (const idx of idxs) {
        const m = ticketMatch.get(idx)!;
        winners.set(idx, { category: cat.id, amountNano: perWinner, matchCount: m.matchCount, bonusHit: m.bonusHit });
      }
      totalPaid += paid;
    }
    totalRollover += rollover;
    results.push({ category: cat.id, poolNano: pool, winnersCount: idxs.length, perWinnerNano: perWinner, rolloverNano: rollover });
  }

  // Remainder of the prize fund (if category shares sum to less than their total) also rolls over.
  const prizeFundMilli = BigInt(Math.round(prizeFundShare(lot) * 1_000_000));
  const prizeFund = (collectedNano * prizeFundMilli) / 1_000_000n;
  let poolsFromCollected = 0n;
  for (const r of results) {
    poolsFromCollected +=
      r.poolNano - (r.category === 'jp' ? jackpotCarryInNano + reserveToJackpotNano : 0n);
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
