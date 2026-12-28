import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

/**
 * loto-draw-core
 * Algorithm: sha256-seed-counter-v1
 *
 * Public, reproducible specification (easy to reimplement in any language):
 *
 *   Input: seedHex — 32 bytes of drand randomness (field `randomness`),
 *          lowercase hex string.
 *
 *   Number stream for one field:
 *     counter = 1, 2, 3, ...
 *     digest  = SHA256( UTF8( seedHex + ":" + scope + ":" + counter ) )   // 32 bytes
 *     scope: 'm' — main field, 'b' — bonus field, 'e' — second field (4 of 20)
 *     digest is split into 4 big-endian uint64 words. For each word x:
 *       limit = 2^64 - (2^64 mod M)
 *       if x >= limit        -> skip the word (rejection sampling, removes modulo bias)
 *       otherwise candidate = x mod M + 1
 *       if candidate is already picked -> skip (uniqueness)
 *       otherwise -> add to the result
 *     If 4 words of the digest are not enough — counter++, new digest.
 *
 *   Result: main — sorted array of mainCount unique numbers 1..mainMax;
 *   bonus — number 1..bonusMax (0 if the lottery has no bonus field);
 *   extra — sorted array of extraCount unique numbers 1..extraMax.
 */

export const ALGORITHM_ID = 'sha256-seed-counter-v1' as const;

export interface DrawConfig {
  mainCount: number; // how many numbers in the main field (7)
  mainMax: number;   // upper bound of the main field (36)
  bonusMax: number;  // upper bound of the bonus field (4)
}

export const LOTO_7x36_1x4: DrawConfig = { mainCount: 7, mainMax: 36, bonusMax: 4 };

/** Draw config for any lottery. */
export interface LotteryDrawConfig {
  mainCount: number;
  mainMax: number;
  bonusCount: number; // 0 — no bonus field
  bonusMax: number;
  extraCount: number; // 0 — no second field
  extraMax: number;
}

export interface DrawTraceStep {
  counter: number;
  message: string;     // what was hashed
  digest: string;      // hex
}

export interface DrawResult {
  algorithm: typeof ALGORITHM_ID;
  seed: string;        // normalized seedHex (lowercase)
  main: number[];      // sorted
  bonus: number;
  trace?: { main: DrawTraceStep[]; bonus: DrawTraceStep[] };
}

export interface LotteryDrawResult {
  algorithm: typeof ALGORITHM_ID;
  seed: string;
  main: number[];
  bonus: number;
  extra: number[];
}

const TWO_POW_64 = 1n << 64n;

/** Checks and normalizes the drand seed. */
export function normalizeSeed(seedHex: string): string {
  const s = seedHex.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(s)) {
    throw new Error(`Expected 64 hex characters (32 bytes), got: "${seedHex}"`);
  }
  // check: the string really decodes to 32 bytes
  const bytes = hexToBytes(s);
  if (bytes.length !== 32) throw new Error('Seed must be exactly 32 bytes');
  return s;
}

function digestFor(seedHex: string, scope: string, counter: number): Uint8Array {
  return sha256(utf8ToBytes(`${seedHex}:${scope}:${counter}`));
}

/** Takes four big-endian uint64 words from the digest. */
function words64(digest: Uint8Array): bigint[] {
  const out: bigint[] = [];
  for (let i = 0; i < 4; i++) {
    let v = 0n;
    for (let j = 0; j < 8; j++) v = (v << 8n) | BigInt(digest[i * 8 + j]);
    out.push(v);
  }
  return out;
}

/**
 * Draws `count` unique numbers 1..max from the SHA256 stream.
 * Rejection sampling removes modulo bias.
 */
function drawNumbers(
  seedHex: string,
  scope: string,
  count: number,
  max: number,
  trace?: DrawTraceStep[],
): number[] {
  const m = BigInt(max);
  const limit = TWO_POW_64 - (TWO_POW_64 % m);
  const picked = new Set<number>();
  let counter = 1;

  while (picked.size < count) {
    const message = `${seedHex}:${scope}:${counter}`;
    const digest = digestFor(seedHex, scope, counter);
    if (trace) trace.push({ counter, message, digest: bytesToHex(digest) });
    for (const x of words64(digest)) {
      if (x >= limit) continue;                 // drop the "tail" of the range
      const candidate = Number(x % m) + 1;      // 1..max, strictly uniform
      picked.add(candidate);                    // Set skips duplicates
      if (picked.size === count) break;
    }
    counter++;
  }
  return [...picked].sort((a, b) => a - b);
}

/** Main function: drand seed -> winning combination 7 of 36 +1. */
export function generateDraw(
  seedHex: string,
  config: DrawConfig = LOTO_7x36_1x4,
  withTrace = false,
): DrawResult {
  const seed = normalizeSeed(seedHex);
  if (config.mainCount > config.mainMax) throw new Error('mainCount cannot be greater than mainMax');

  const trace = withTrace ? { main: [] as DrawTraceStep[], bonus: [] as DrawTraceStep[] } : undefined;
  const main = drawNumbers(seed, 'm', config.mainCount, config.mainMax, trace?.main);
  const bonus = drawNumbers(seed, 'b', 1, config.bonusMax, trace?.bonus)[0];

  return { algorithm: ALGORITHM_ID, seed, main, bonus, ...(trace ? { trace } : {}) };
}

/** Quick check: does the published result match the recomputed one. */
export function verifyDraw(
  seedHex: string,
  expectedMain: number[],
  expectedBonus: number,
  config: DrawConfig = LOTO_7x36_1x4,
): { ok: boolean; computed: DrawResult } {
  const computed = generateDraw(seedHex, config);
  const ok =
    computed.bonus === expectedBonus &&
    computed.main.length === expectedMain.length &&
    computed.main.every((n, i) => n === [...expectedMain].sort((a, b) => a - b)[i]);
  return { ok, computed };
}

/** Draw for any lottery: main field, bonus (may be absent), second field. */
export function generateDrawLottery(
  seedHex: string,
  config: LotteryDrawConfig,
): LotteryDrawResult {
  const seed = normalizeSeed(seedHex);
  if (config.mainCount > config.mainMax) throw new Error('mainCount cannot be greater than mainMax');
  if (config.extraCount > config.extraMax) throw new Error('extraCount cannot be greater than extraMax');

  const main = drawNumbers(seed, 'm', config.mainCount, config.mainMax);
  const bonus = config.bonusCount > 0 ? drawNumbers(seed, 'b', config.bonusCount, config.bonusMax)[0] : 0;
  const extra = config.extraCount > 0 ? drawNumbers(seed, 'e', config.extraCount, config.extraMax) : [];

  return { algorithm: ALGORITHM_ID, seed, main, bonus, extra };
}

/** Result check for a lottery: does the published result match the recomputed one. */
export function verifyDrawLottery(
  seedHex: string,
  expected: { main: number[]; bonus: number; extra: number[] },
  config: LotteryDrawConfig,
): { ok: boolean; computed: LotteryDrawResult } {
  const computed = generateDrawLottery(seedHex, config);
  const same = (a: number[], b: number[]) => {
    const sa = [...a].sort((x, y) => x - y);
    const sb = [...b].sort((x, y) => x - y);
    return sa.length === sb.length && sa.every((n, i) => n === sb[i]);
  };
  const ok =
    computed.bonus === expected.bonus &&
    same(computed.main, expected.main) &&
    same(computed.extra, expected.extra ?? []);
  return { ok, computed };
}
