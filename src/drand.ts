/**
 * drand client with mirrors.
 * quicknet (unchained): randomness = SHA256(signature) — computed locally.
 * default (chained): the randomness field comes in the response.
 */

import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';
import { DRAND_CHAINS } from './manifest.js';

export interface DrandBeacon {
  round: number;
  randomness: string;
  signature: string;
}

const MIRRORS = ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh'];

function beaconUrl(base: string, chain: string, round: number): string {
  const chainHash = DRAND_CHAINS[chain]?.chainHash;
  return chainHash
    ? `${base}/v2/chains/${chainHash}/rounds/${round}`
    : `${base}/public/${round}`;
}

export async function fetchBeacon(chain: string, round: number): Promise<DrandBeacon> {
  let lastErr: unknown;
  for (const base of MIRRORS) {
    try {
      const res = await fetch(beaconUrl(base, chain, round), {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const beacon = (await res.json()) as DrandBeacon;
      if (!beacon.randomness && beacon.signature) {
        beacon.randomness = bytesToHex(sha256(hexToBytes(beacon.signature)));
      }
      if (!beacon.randomness) throw new Error('Response has no randomness/signature');
      return beacon;
    } catch (e) {
      lastErr = e; // try the next mirror
    }
  }
  throw new Error(`All drand mirrors are unavailable for round ${round}: ${lastErr}`);
}

/** Expected publication time of a round. */
export function roundTime(chain: string, round: number): Date {
  // quicknet genesis: 1692803367, period 3s; default genesis: 1595431050, period 30s.
  const GENESIS: Record<string, number> = { quicknet: 1692803367, default: 1595431050 };
  const genesis = GENESIS[chain];
  const period = DRAND_CHAINS[chain]?.periodSec;
  if (!genesis || !period) throw new Error(`Unknown drand network: ${chain}`);
  return new Date((genesis + round * period) * 1000);
}

/** Delay between sales close and the draw round (sec). 3 minutes by default. */
export const DEFAULT_DRAW_DELAY_SECONDS = 180;

/**
 * Nearest future drand round: fixed when sales close, while its value
 * is not known yet.
 */
export function pickFutureRound(chain: string, now = new Date(), delaySec = DEFAULT_DRAW_DELAY_SECONDS): { round: number; expectedAt: Date } {
  const GENESIS: Record<string, number> = { quicknet: 1692803367, default: 1595431050 };
  const genesis = GENESIS[chain];
  const period = DRAND_CHAINS[chain]?.periodSec;
  if (!genesis || !period) throw new Error(`Unknown drand network: ${chain}`);
  const currentRound = Math.floor((now.getTime() / 1000 - genesis) / period) + 1;
  const lead = Math.max(1, Math.ceil(delaySec / period));
  const round = currentRound + lead;
  return { round, expectedAt: roundTime(chain, round) };
}
