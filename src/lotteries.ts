/**
 * LoToTo lottery configs — one source of truth for the server and the verifier.
 *
 * For each lottery: ticket price, sales close threshold (goalNano),
 * minimum jackpot, reserve target, ticket fields, draw fields
 * and prize categories with shares of the collected amount (shares sum to 0.80).
 *
 * List order is tile order: expensive on top, cheap at the bottom.
 */

export type LotteryId = '4x20' | '8x20p1' | '5x36' | 'top12';

export interface TicketNumbers {
  main: number[];
  bonus: number;
  extra: number[];
}

export interface WinNumbers {
  main: number[];
  bonus: number;
  extra: number[];
}

export interface FieldSpec {
  count: number;
  max: number;
}

export interface DrawConfig {
  mainCount: number;
  mainMax: number;
  bonusCount: number;
  bonusMax: number;
  extraCount: number;
  extraMax: number;
}

export interface CategoryDef {
  id: string;
  /** Share of the collected amount. */
  share: number;
  /** i18n key for the category name. */
  labelKey: string;
  match: (t: TicketNumbers, w: WinNumbers) => boolean;
}

export interface LotteryDef {
  id: LotteryId;
  /** Lottery is enabled: draws are created for it and it can be selected. */
  active: boolean;
  nameKey: string;
  rulesKey: string;
  /** Ticket price for display ("1", "0.5" etc.). */
  priceLabel: string;
  ticketPriceNano: bigint;
  /** Sales close when collected >= goal. */
  goalNano: bigint;
  jackpotMinNano: bigint;
  reserveTargetNano: bigint;
  /** game field value in the fairness manifest. */
  manifestGame: string;
  /** How many numbers the player picks in each ticket field. */
  entry: {
    main: FieldSpec;
    bonus: FieldSpec | null;
    extra: FieldSpec | null;
  };
  /** How many numbers the draw returns in each field. */
  draw: DrawConfig;
  categories: CategoryDef[];
}

const GRAM = 1_000_000_000n;

function hits(picked: number[], win: number[]): number {
  const s = new Set(win);
  let n = 0;
  for (const x of picked) if (s.has(x)) n++;
  return n;
}

const CATS_4X20: CategoryDef[] = [
  { id: 'jp', share: 0.25, labelKey: 'cat_4x20_jp', match: (t, w) => hits(t.main, w.main) === 4 && hits(t.extra, w.extra) === 4 },
  { id: '3x4', share: 0.10, labelKey: 'cat_4x20_3x4', match: (t, w) => {
    const a = hits(t.main, w.main);
    const e = hits(t.extra, w.extra);
    return (a === 3 && e === 4) || (a === 4 && e === 3);
  } },
  { id: '3x3', share: 0.10, labelKey: 'cat_4x20_3x3', match: (t, w) => hits(t.main, w.main) === 3 && hits(t.extra, w.extra) === 3 },
  { id: '3x2', share: 0.15, labelKey: 'cat_4x20_3x2', match: (t, w) => {
    const a = hits(t.main, w.main);
    const e = hits(t.extra, w.extra);
    return (a === 3 && e === 2) || (a === 2 && e === 3);
  } },
  { id: '2x2', share: 0.15, labelKey: 'cat_4x20_2x2', match: (t, w) => hits(t.main, w.main) === 2 && hits(t.extra, w.extra) === 2 },
  { id: '2x1', share: 0.05, labelKey: 'cat_4x20_2x1', match: (t, w) => {
    const a = hits(t.main, w.main);
    const e = hits(t.extra, w.extra);
    return (a === 2 && e === 1) || (a === 1 && e === 2);
  } },
];

const CATS_8X20P1: CategoryDef[] = [
  { id: 'jp', share: 0.20, labelKey: 'cat_8x20p1_jp', match: (t, w) => hits(t.main, w.main) === 8 && t.bonus === w.bonus },
  { id: '8', share: 0.05, labelKey: 'cat_8x20p1_8', match: (t, w) => hits(t.main, w.main) === 8 && t.bonus !== w.bonus },
  { id: '7p1', share: 0.04, labelKey: 'cat_8x20p1_7p1', match: (t, w) => hits(t.main, w.main) === 7 && t.bonus === w.bonus },
  { id: '7', share: 0.04, labelKey: 'cat_8x20p1_7', match: (t, w) => hits(t.main, w.main) === 7 && t.bonus !== w.bonus },
  { id: '6p1', share: 0.04, labelKey: 'cat_8x20p1_6p1', match: (t, w) => hits(t.main, w.main) === 6 && t.bonus === w.bonus },
  { id: '6', share: 0.05, labelKey: 'cat_8x20p1_6', match: (t, w) => hits(t.main, w.main) === 6 && t.bonus !== w.bonus },
  { id: '5p1', share: 0.04, labelKey: 'cat_8x20p1_5p1', match: (t, w) => hits(t.main, w.main) === 5 && t.bonus === w.bonus },
  { id: '5', share: 0.08, labelKey: 'cat_8x20p1_5', match: (t, w) => hits(t.main, w.main) === 5 && t.bonus !== w.bonus },
  { id: '4p1', share: 0.06, labelKey: 'cat_8x20p1_4p1', match: (t, w) => hits(t.main, w.main) === 4 && t.bonus === w.bonus },
  { id: '4', share: 0.20, labelKey: 'cat_8x20p1_4', match: (t, w) => hits(t.main, w.main) === 4 && t.bonus !== w.bonus },
];

const CATS_5X36: CategoryDef[] = [
  { id: 'jp', share: 0.20, labelKey: 'cat_5x36_jp', match: (t, w) => hits(t.main, w.main) === 5 },
  { id: '4', share: 0.10, labelKey: 'cat_5x36_4', match: (t, w) => hits(t.main, w.main) === 4 },
  { id: '3', share: 0.20, labelKey: 'cat_5x36_3', match: (t, w) => hits(t.main, w.main) === 3 },
  { id: '2', share: 0.30, labelKey: 'cat_5x36_2', match: (t, w) => hits(t.main, w.main) === 2 },
];

const CATS_TOP12: CategoryDef[] = [
  { id: 'jp', share: 0.20, labelKey: 'cat_top12_jp', match: (t, w) => {
    const c = hits(t.main, w.main);
    return c === 12 || c === 0;
  } },
  { id: '11', share: 0.05, labelKey: 'cat_top12_11', match: (t, w) => {
    const c = hits(t.main, w.main);
    return c === 11 || c === 1;
  } },
  { id: '10', share: 0.10, labelKey: 'cat_top12_10', match: (t, w) => {
    const c = hits(t.main, w.main);
    return c === 10 || c === 2;
  } },
  { id: '9', share: 0.20, labelKey: 'cat_top12_9', match: (t, w) => {
    const c = hits(t.main, w.main);
    return c === 9 || c === 3;
  } },
  { id: '8', share: 0.25, labelKey: 'cat_top12_8', match: (t, w) => {
    const c = hits(t.main, w.main);
    return c === 8 || c === 4;
  } },
];

export const LOTTERIES: LotteryDef[] = [
  {
    id: '4x20',
    active: true,
    nameKey: 'lottery_4x20_name',
    rulesKey: 'loto_4x20_rules',
    priceLabel: '1',
    ticketPriceNano: 1n * GRAM,
    goalNano: 100n * GRAM, // 100 tickets at 1 Gram
    jackpotMinNano: 5_000n * GRAM,
    reserveTargetNano: 5_000n * GRAM,
    manifestGame: '4x20+4x20',
    entry: { main: { count: 4, max: 20 }, bonus: null, extra: { count: 4, max: 20 } },
    draw: { mainCount: 4, mainMax: 20, bonusCount: 0, bonusMax: 0, extraCount: 4, extraMax: 20 },
    categories: CATS_4X20,
  },
  {
    id: '8x20p1',
    active: true,
    nameKey: 'lottery_8x20p1_name',
    rulesKey: 'loto_8x20p1_rules',
    priceLabel: '1',
    ticketPriceNano: 1n * GRAM,
    goalNano: 100n * GRAM, // 100 tickets at 1 Gram
    jackpotMinNano: 5_000n * GRAM,
    reserveTargetNano: 5_000n * GRAM,
    manifestGame: '8x20+1x4',
    entry: { main: { count: 8, max: 20 }, bonus: { count: 1, max: 4 }, extra: null },
    draw: { mainCount: 8, mainMax: 20, bonusCount: 1, bonusMax: 4, extraCount: 0, extraMax: 0 },
    categories: CATS_8X20P1,
  },
  {
    id: '5x36',
    active: true,
    nameKey: 'lottery_5x36_name',
    rulesKey: 'loto_5x36_rules',
    priceLabel: '0.5',
    ticketPriceNano: 500_000_000n,
    goalNano: 100n * GRAM, // 200 tickets at 0.5 Gram
    jackpotMinNano: 5_000n * GRAM,
    reserveTargetNano: 5_000n * GRAM,
    manifestGame: '5x36',
    entry: { main: { count: 5, max: 36 }, bonus: null, extra: null },
    draw: { mainCount: 5, mainMax: 36, bonusCount: 0, bonusMax: 0, extraCount: 0, extraMax: 0 },
    categories: CATS_5X36,
  },
  {
    id: 'top12',
    active: true,
    nameKey: 'lottery_top12_name',
    rulesKey: 'loto_top12_rules',
    priceLabel: '0.25',
    ticketPriceNano: 250_000_000n,
    goalNano: 125n * GRAM, // 500 tickets at 0.25 Gram
    jackpotMinNano: 1_000n * GRAM,
    reserveTargetNano: 1_000n * GRAM,
    manifestGame: '12x24',
    entry: { main: { count: 12, max: 24 }, bonus: null, extra: null },
    draw: { mainCount: 12, mainMax: 24, bonusCount: 0, bonusMax: 0, extraCount: 0, extraMax: 0 },
    categories: CATS_TOP12,
  },
];

export const ACTIVE_LOTTERIES = LOTTERIES.filter((l) => l.active);

/** draws.game values -> lottery id (including legacy format names). */
export function normalizeLotteryId(game: string | null | undefined): LotteryId {
  switch (game) {
    case '4x20':
    case '4x20+4x20':
      return '4x20';
    case '8x20p1':
    case '8x20+1x4':
      return '8x20p1';
    case '5x36':
      return '5x36';
    case 'top12':
    case '12x24':
      return 'top12';
    default:
      return '4x20';
  }
}

export function findLottery(id: string | null | undefined): LotteryDef | null {
  return LOTTERIES.find((l) => l.id === id) ?? null;
}

/** Lottery config by id or by draws.game value; throws for an unknown lottery. */
export function getLottery(id: string | null | undefined): LotteryDef {
  const norm = normalizeLotteryId(id);
  const lot = findLottery(id) ?? findLottery(norm);
  if (!lot) throw Object.assign(new Error(`Unknown lottery: ${id}`), { statusCode: 400 });
  return lot;
}

/** Jackpot share of the collected amount (category jp). */
export function jackpotShare(lot: LotteryDef): number {
  return lot.categories.find((c) => c.id === 'jp')?.share ?? 0.2;
}

/** Sum of all category shares (the prize fund). */
export function prizeFundShare(lot: LotteryDef): number {
  return lot.categories.reduce((sum, c) => sum + c.share, 0);
}

function checkFieldNumbers(nums: unknown, spec: FieldSpec, label: string): string | null {
  if (!Array.isArray(nums) || nums.length !== spec.count) return `${label}: expected ${spec.count} numbers`;
  if (new Set(nums).size !== spec.count) return `${label}: numbers repeat`;
  for (const n of nums) {
    if (!Number.isInteger(n) || n < 1 || n > spec.max) return `${label}: number out of range 1..${spec.max}`;
  }
  return null;
}

/**
 * Checks ticket numbers against the lottery rules: count, uniqueness and range
 * for each field. The draw functions use Set-based matching, so an invalid
 * ticket (repeated or out-of-range numbers) could otherwise count as a winner.
 * Returns an error message, or null when the ticket is valid.
 */
export function validateTicketNumbers(lotteryId: LotteryId | string, ticket: TicketNumbers): string | null {
  const lot = getLottery(lotteryId);
  const mainErr = checkFieldNumbers(ticket.main, lot.entry.main, 'main field');
  if (mainErr) return mainErr;
  if (lot.entry.bonus) {
    const b = ticket.bonus;
    if (!Number.isInteger(b) || b < 1 || b > lot.entry.bonus.max) {
      return `bonus: number out of range 1..${lot.entry.bonus.max}`;
    }
  } else if (ticket.bonus !== 0) {
    return 'bonus: this lottery has no bonus field';
  }
  if (lot.entry.extra) {
    const extraErr = checkFieldNumbers(ticket.extra ?? [], lot.entry.extra, 'second field');
    if (extraErr) return extraErr;
  } else if (Array.isArray(ticket.extra) && ticket.extra.length > 0) {
    return 'second field: this lottery has no second field';
  }
  return null;
}
