/**
 * Draw manifest and canonical ticket list (pure logic).
 *
 * The canonical list is a text format, one line per ticket, strictly by seq_no:
 *   <publicId>:<m1>,<m2>,...,<m7>:<bonus>
 *   with a second field (4 of 20): <publicId>:<main>:<extra>:<bonus>
 *   261126-1800-7x36-1:3,11,14,22,29,31,36:2
 * Lines are joined with '\n', no trailing newline, UTF-8 encoding.
 * The list hash = SHA256(canonical text) in hex — published when sales close.
 */

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';

export interface TicketRow {
  seqNo: number;
  publicId: string;
  main: number[];
  bonus: number;
  extra?: number[];
}

export function canonicalTicketList(tickets: TicketRow[]): string {
  return [...tickets]
    .sort((a, b) => a.seqNo - b.seqNo)
    .map((t) => {
      const main = [...t.main].sort((x, y) => x - y).join(',');
      const extra = t.extra && t.extra.length > 0 ? `:${[...t.extra].sort((x, y) => x - y).join(',')}` : '';
      return `${t.publicId}:${main}${extra}:${t.bonus}`;
    })
    .join('\n');
}

export function ticketListHash(tickets: TicketRow[]): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalTicketList(tickets))));
}

export interface DrawManifest {
  draw_id: string;           // draw code, e.g. '261126-1800'
  game: string;              // '7x36+1x4'
  ticket_price_nano: string; // bigint as string — JSON cannot hold 64-bit integers
  sales_close_at: string;    // ISO
  draw_delay_seconds: number; // pause between sales close and the drand round (sec)
  tickets_count: number;
  tickets_sha256: string;
  drand: {
    network: string;         // 'quicknet'
    chain_hash: string;      // fixed chain hash of the network
    round: number;
    expected_time: string;   // ISO
  };
  algorithm: string;         // 'sha256-seed-counter-v1'
  prize_rules: { service_share: number; reserve_share: number; shares: Record<string, number> };
  fallback: string;          // fallback round rule
  jackpot_carry_in_nano: string;
  jackpot_min_nano: string;  // minimum guaranteed jackpot (reserve target)
  reserve_balance_nano: string; // reserve balance when sales closed
  // filled after the draw:
  result?: {
    randomness: string;
    signature: string;
    winning_main: number[];
    winning_bonus: number;
    winning_extra?: number[];
    published_at: string;
    reserve?: {
      in_nano: string;           // sent to the reserve (10% of sales, up to the target)
      to_jackpot_nano: string;   // reserve share added to the jackpot pool (reserve full)
      topup_nano: string;        // reserve top-up for the next draw's jackpot (after a jackpot win)
      balance_nano: string;      // reserve balance after the draw
    };
  };
}

export const DRAND_CHAINS: Record<string, { chainHash: string | null; periodSec: number }> = {
  quicknet: {
    chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
    periodSec: 3,
  },
  default: {
    chainHash: null, // available in the root context of api.drand.sh
    periodSec: 30,
  },
};

export const FALLBACK_RULE =
  'If the drand round is unavailable for 1 hour after expected_time, round + 1200 (quicknet) / round + 120 (default) is used.';

export function buildManifest(params: {
  code: string;
  /** Manifest game string; 7 of 36 +1 by default. */
  game?: string;
  ticketPriceNano: bigint;
  salesCloseAt: Date;
  tickets: TicketRow[];
  drandChain: string;
  drandRound: number;
  drandExpectedAt: Date;
  /** Pause between sales close and the drand round (sec). */
  drawDelaySeconds?: number;
  jackpotCarryInNano: bigint;
  prizeShares: Record<string, number>;
  serviceShare: number;
  reserveShare: number;
  jackpotMinNano: bigint;
  reserveBalanceNano: bigint;
  algorithm: string;
}): DrawManifest {
  const chain = DRAND_CHAINS[params.drandChain];
  if (!chain) throw new Error(`Unknown drand network: ${params.drandChain}`);
  return {
    draw_id: params.code,
    game: params.game ?? '7x36+1x4',
    ticket_price_nano: params.ticketPriceNano.toString(),
    sales_close_at: params.salesCloseAt.toISOString(),
    draw_delay_seconds: params.drawDelaySeconds ?? 180,
    tickets_count: params.tickets.length,
    tickets_sha256: ticketListHash(params.tickets),
    drand: {
      network: params.drandChain,
      chain_hash: chain.chainHash ?? '',
      round: params.drandRound,
      expected_time: params.drandExpectedAt.toISOString(),
    },
    algorithm: params.algorithm,
    prize_rules: {
      service_share: params.serviceShare,
      reserve_share: params.reserveShare,
      shares: params.prizeShares,
    },
    fallback: FALLBACK_RULE,
    jackpot_carry_in_nano: params.jackpotCarryInNano.toString(),
    jackpot_min_nano: params.jackpotMinNano.toString(),
    reserve_balance_nano: params.reserveBalanceNano.toString(),
  };
}
