/**
 * drand round verification (BLS12-381) for the networks used by LoToTo.
 *
 * quicknet (unchained, scheme bls-unchained-g1-rfc9380):
 *   - message  = SHA256(round as 8-byte big-endian)
 *   - signature is a point on G1 (48 bytes), public key is a point on G2 (96 bytes)
 *   - the HTTP API returns only the signature, randomness = SHA256(signature)
 *
 * Round endpoints:
 *   quicknet: https://api.drand.sh/v2/chains/<chainHash>/rounds/<round>
 *   default:  https://api.drand.sh/public/<round>
 */

import { bls12_381 as bls } from '@noble/curves/bls12-381';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

export interface DrandNetwork {
  /** Chain hash; null for the default network (root endpoint of api.drand.sh). */
  chainHash: string | null;
  /** BLS public key of the League of Entropy (quicknet only). */
  publicKey: string | null;
  periodSec: number;
  genesis: number;
  scheme: string;
}

export const DRAND_NETWORKS: Record<string, DrandNetwork> = {
  quicknet: {
    chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
    publicKey:
      '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
    periodSec: 3,
    genesis: 1692803367,
    scheme: 'bls-unchained-g1-rfc9380',
  },
  default: {
    chainHash: null,
    publicKey: null,
    periodSec: 30,
    genesis: 1595431050,
    scheme: 'pedersen-bls-chained',
  },
};

/** Public drand API mirrors, tried in order. */
export const DRAND_MIRRORS = [
  'https://api.drand.sh',
  'https://api2.drand.sh',
  'https://api3.drand.sh',
  'https://drand.cloudflare.com',
];

export function drandNetwork(chain: string): DrandNetwork {
  const net = DRAND_NETWORKS[chain];
  if (!net) throw new Error(`Unknown drand network: ${chain}`);
  return net;
}

/** URL of one round on a drand API host. */
export function drandRoundUrl(round: number, chain = 'quicknet', base = 'https://api.drand.sh'): string {
  const net = drandNetwork(chain);
  if (!net.chainHash) return `${base}/public/${round}`;
  return `${base}/v2/chains/${net.chainHash}/rounds/${round}`;
}

/** Message that drand signs for an unchained round: SHA256(round as uint64 big-endian). */
export function drandRoundMessage(round: number): Uint8Array {
  const buf = new Uint8Array(8);
  new DataView(buf.buffer).setBigUint64(0, BigInt(round));
  return sha256(buf);
}

/** Quicknet randomness = SHA256(signature). */
export function drandRandomness(signatureHex: string): string {
  return bytesToHex(sha256(hexToBytes(signatureHex)));
}

/** Checks the BLS signature of a quicknet round against the League of Entropy public key. */
export function verifyDrandSignature(round: number, signatureHex: string, chain = 'quicknet'): boolean {
  const net = DRAND_NETWORKS[chain];
  if (!net?.publicKey) return false;
  if (!Number.isSafeInteger(round) || round < 1) return false;
  if (!/^[0-9a-f]{96}$/.test(signatureHex.toLowerCase())) return false;
  try {
    const msgPoint = bls.shortSignatures.hash(drandRoundMessage(round));
    return bls.shortSignatures.verify(
      hexToBytes(signatureHex.toLowerCase()),
      msgPoint,
      hexToBytes(net.publicKey),
    );
  } catch {
    return false;
  }
}

export interface VerifiedDrandRound {
  round: number;
  signature: string;
  randomness: string;
}

/**
 * Fetches one round from the drand network (mirrors are tried in order) and
 * verifies its BLS signature. Throws if no mirror returns a valid round.
 */
export async function fetchDrandRound(
  round: number,
  chain = 'quicknet',
  mirrors: string[] = DRAND_MIRRORS,
): Promise<VerifiedDrandRound> {
  let lastErr: unknown;
  for (const base of mirrors) {
    try {
      const res = await fetch(drandRoundUrl(round, chain, base), {
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { round?: number; signature?: string; randomness?: string };
      if (j.round !== undefined && Number(j.round) !== round) throw new Error('round mismatch');
      const signature = (j.signature ?? '').toLowerCase();
      let randomness = (j.randomness ?? '').toLowerCase();
      if (chain === 'quicknet') {
        if (!signature) throw new Error('response has no signature');
        if (!verifyDrandSignature(round, signature, chain)) throw new Error('bad BLS signature');
        randomness = drandRandomness(signature);
      } else if (!randomness && signature) {
        randomness = drandRandomness(signature);
      }
      if (!/^[0-9a-f]{64}$/.test(randomness)) throw new Error('response has no randomness');
      return { round, signature, randomness };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`All drand mirrors are unavailable for round ${round}: ${(lastErr as Error)?.message ?? lastErr}`);
}
