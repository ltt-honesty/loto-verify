/**
 * LoToTo draw verifier.
 *
 * Mode 1: verify-data from the API (GET /api/v1/draws/<id>/verify-data):
 *   node dist/verify.js --data verify-data.json
 *
 * Mode 2: manifest + ticket list (canonical text format, one ticket per line):
 *   node dist/verify.js --manifest manifest.json --tickets tickets.txt
 *
 * Exit code 0 — all checks pass, 1 — at least one check failed.
 */

import { readFileSync } from 'node:fs';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { ALGORITHM_ID, generateDrawLottery, normalizeSeed } from './draw.js';
import { allocatePrizesFor, matchCategoryFor } from './prizes.js';
import { getLottery, validateTicketNumbers, type LotteryId } from './lotteries.js';
import { canonicalTicketList, ticketListHash, type DrawManifest, type TicketRow } from './manifest.js';
import { TICKET_LINE_RE } from './ticketList.js';
import { drandRandomness, verifyDrandSignature } from './drandRound.js';

let failed = 0;

function check(ok: boolean, title: string, detail = ''): boolean {
  if (!ok) failed++;
  console.log(`${ok ? '✓' : '✗'} ${title}${detail ? `\n    ${detail}` : ''}`);
  return ok;
}

function parseArgs(argv: string[]): Record<string, string> {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--') && argv[i + 1] !== undefined) {
      args[a.slice(2)] = argv[++i];
    }
  }
  return args;
}

function lotteryIdOf(game: string): string {
  return getLottery(game as LotteryId | string).id;
}

function sameNumbers(a: number[], b: number[]): boolean {
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.length === sb.length && sa.every((n, i) => n === sb[i]);
}

/** Parses the canonical ticket list text into ticket rows. */
export function parseTicketList(text: string): TicketRow[] {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => TICKET_LINE_RE.test(l));
  return lines.map((line, idx) => {
    const parts = line.split(':');
    if (parts.length !== 3 && parts.length !== 4) throw new Error(`Bad ticket line: ${line}`);
    const publicId = parts[0];
    const nums = (s: string) => s.split(',').map((x) => Number(x));
    if (parts.length === 3) {
      return { seqNo: idx + 1, publicId, main: nums(parts[1]), bonus: Number(parts[2]), extra: [] };
    }
    return { seqNo: idx + 1, publicId, main: nums(parts[1]), extra: nums(parts[2]), bonus: Number(parts[3]) };
  });
}

function verifyData(file: string): void {
  const data = JSON.parse(readFileSync(file, 'utf8')) as {
    game: string;
    seed: string;
    winMain: number[];
    winBonus: number;
    winExtra?: number[];
    ticketsSha256?: string;
    drandChain?: string;
    drandRound?: number;
    signature?: string;
    tickets?: { seqNo?: number; publicId: string; main: number[]; bonus: number; extra?: number[] }[];
  };
  const lot = getLottery(data.game);
  console.log(`Lottery: ${lot.id} (${lot.manifestGame})`);

  if (data.signature && data.drandRound) {
    check(
      verifyDrandSignature(data.drandRound, data.signature, data.drandChain ?? 'quicknet'),
      `drand BLS signature of round ${data.drandRound} is valid`,
    );
    check(
      drandRandomness(data.signature) === (data.seed ?? '').toLowerCase(),
      'Seed = SHA256(drand signature) (quicknet spec)',
    );
  } else {
    console.log('· No drand signature in the file — skipping the BLS check');
  }

  let seed = '';
  try {
    seed = normalizeSeed(data.seed);
    check(true, 'Seed is 32 bytes of hex', seed);
  } catch (e) {
    check(false, 'Seed is 32 bytes of hex', (e as Error).message);
    return;
  }

  const computed = generateDrawLottery(seed, lot.draw);
  check(
    sameNumbers(computed.main, data.winMain) && computed.bonus === data.winBonus &&
      sameNumbers(computed.extra, data.winExtra ?? []),
    'Winning numbers match the recomputed ones',
    `recomputed: ${computed.main.join(' ')}` +
      `${computed.bonus ? ` + ${computed.bonus}` : ''}` +
      `${computed.extra.length ? ` | ${computed.extra.join(' ')}` : ''}`,
  );

  if (data.tickets && data.tickets.length > 0) {
    const rows: TicketRow[] = data.tickets.map((t, i) => ({
      seqNo: t.seqNo ?? i + 1,
      publicId: t.publicId,
      main: t.main,
      bonus: t.bonus,
      extra: t.extra ?? [],
    }));
    if (data.ticketsSha256) {
      const hash = ticketListHash(rows);
      check(hash === data.ticketsSha256, 'Ticket list hash matches tickets_sha256', hash);
    }
    const bad: string[] = [];
    for (const t of rows) {
      const err = validateTicketNumbers(lot.id, { main: t.main, bonus: t.bonus, extra: t.extra ?? [] });
      if (err) bad.push(`${t.publicId}: ${err}`);
    }
    check(bad.length === 0, 'All ticket numbers are valid for this lottery', bad.slice(0, 5).join('; '));

    const counts = new Map<string, number>();
    for (const t of rows) {
      if (validateTicketNumbers(lot.id, { main: t.main, bonus: t.bonus, extra: t.extra ?? [] })) continue;
      const m = matchCategoryFor(lot.id, { main: t.main, bonus: t.bonus, extra: t.extra ?? [] }, computed);
      if (m) counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    }
    const summary = [...counts.entries()].map(([c, n]) => `${c}: ${n}`).join(', ') || 'none';
    check(true, `Winners recomputed from ${data.tickets.length} tickets`, summary);
  }
}

function verifyManifest(manifestFile: string, ticketsFile?: string): void {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as DrawManifest;
  console.log(`Draw: ${manifest.draw_id}, game: ${manifest.game}`);

  check(manifest.algorithm === ALGORITHM_ID, `Algorithm is ${ALGORITHM_ID}`, manifest.algorithm);

  const result = manifest.result;
  if (!result) {
    check(false, 'Manifest has a result section (the draw is not finished yet)');
    return;
  }

  // 1. Ticket list: hash and count
  let tickets: TicketRow[] | null = null;
  if (ticketsFile) {
    tickets = parseTicketList(readFileSync(ticketsFile, 'utf8'));
    check(tickets.length === manifest.tickets_count, 'Ticket count matches the manifest', `${tickets.length} tickets`);
    const hash = bytesToHex(sha256(new TextEncoder().encode(canonicalTicketList(tickets))));
    check(hash === manifest.tickets_sha256, 'Ticket list hash matches tickets_sha256', hash);
  } else {
    console.log('· Ticket list file is not given — skipping the list hash check');
  }

  // 2. drand randomness and signature
  const randomness = normalizeSeed(result.randomness);
  if (manifest.drand.network === 'quicknet') {
    const fromSignature = bytesToHex(sha256(hexToBytes(result.signature)));
    check(fromSignature === randomness, 'Randomness = SHA256(signature) (quicknet spec)', randomness);
    check(
      verifyDrandSignature(manifest.drand.round, result.signature, manifest.drand.network),
      `drand BLS signature of round ${manifest.drand.round} is valid`,
    );
  }
  if (tickets) {
    const bad: string[] = [];
    for (const t of tickets) {
      const err = validateTicketNumbers(lotteryIdOf(manifest.game), { main: t.main, bonus: t.bonus, extra: t.extra ?? [] });
      if (err) bad.push(`${t.publicId}: ${err}`);
    }
    check(bad.length === 0, 'All ticket numbers are valid for this lottery', bad.slice(0, 5).join('; '));
  }

  // 3. Winning numbers from randomness
  const lot = getLottery(manifest.game as LotteryId | string);
  const combo = generateDrawLottery(randomness, lot.draw);
  check(
    sameNumbers(combo.main, result.winning_main) && combo.bonus === result.winning_bonus &&
      sameNumbers(combo.extra, result.winning_extra ?? []),
    'Winning numbers match the recomputed ones',
    `${combo.main.join(' ')}${combo.bonus ? ` + ${combo.bonus}` : ''}${combo.extra.length ? ` | ${combo.extra.join(' ')}` : ''}`,
  );

  // 4. Prize allocation
  if (tickets && result.reserve) {
    const collected = BigInt(tickets.length) * BigInt(manifest.ticket_price_nano);
    const reserveBefore = BigInt(manifest.reserve_balance_nano);
    const alloc = allocatePrizesFor(
      lot.id,
      tickets.map((t) => ({ main: t.main, bonus: t.bonus, extra: t.extra ?? [] })),
      { main: combo.main, bonus: combo.bonus, extra: combo.extra },
      collected,
      BigInt(manifest.jackpot_carry_in_nano),
      reserveBefore,
    );
    const reserveAfterIn = reserveBefore + alloc.reserveInNano;
    const jpWon = (alloc.results.find((r) => r.category === 'jp')?.winnersCount ?? 0) > 0;
    const shortfall = jpWon ? lot.jackpotMinNano - alloc.totalRolloverNano : 0n;
    const topup = shortfall > 0n ? (shortfall < reserveAfterIn ? shortfall : reserveAfterIn) : 0n;
    const reserveAfter = reserveAfterIn - topup;

    check(alloc.reserveInNano.toString() === result.reserve.in_nano, 'Reserve in matches', `${alloc.reserveInNano} nano`);
    check(
      alloc.reserveToJackpotNano.toString() === result.reserve.to_jackpot_nano,
      'Reserve to jackpot matches',
      `${alloc.reserveToJackpotNano} nano`,
    );
    check(topup.toString() === result.reserve.topup_nano, 'Reserve top-up matches', `${topup} nano`);
    check(reserveAfter.toString() === result.reserve.balance_nano, 'Reserve balance matches', `${reserveAfter} nano`);
    if (result.min_topup_nano !== undefined) {
      check(
        alloc.minTopupNano.toString() === result.min_topup_nano,
        'Minimum-win top-up from the jackpot matches',
        `${alloc.minTopupNano} nano`,
      );
    }

    console.log(`  Paid: ${alloc.totalPaidNano} nano, rollover: ${alloc.totalRolloverNano} nano, min top-up: ${alloc.minTopupNano} nano, winners: ${alloc.winners.size}`);
    for (const r of alloc.results) {
      console.log(`  ${r.category}: pool ${r.poolNano}, winners ${r.winnersCount}, each ${r.perWinnerNano}, topup ${r.topupNano}, rollover ${r.rolloverNano}`);
    }
  } else if (tickets) {
    console.log('· Manifest has no result.reserve section — skipping the prize checks');
  }
}

const args = parseArgs(process.argv.slice(2));
try {
  if (args.data) {
    verifyData(args.data);
  } else if (args.manifest) {
    verifyManifest(args.manifest, args.tickets);
  } else {
    console.error('Usage: node dist/verify.js --data <verify-data.json>');
    console.error('   or: node dist/verify.js --manifest <manifest.json> [--tickets <tickets.txt>]');
    process.exit(2);
  }
} catch (e) {
  console.error('Error:', (e as Error).message);
  process.exit(1);
}

console.log(failed === 0 ? '\nAll checks passed ✓' : `\nChecks failed: ${failed} ✗`);
process.exit(failed === 0 ? 0 : 1);
