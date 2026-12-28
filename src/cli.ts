/**
 * LoToTo draw CLI.
 *
 * Usage:
 *   node dist/cli.js --seed <64 hex>                         # seed from the command line
 *   node dist/cli.js --round <N> [--chain quicknet]         # seed from drand
 *   node dist/cli.js --round latest [--chain quicknet]       # latest drand round
 *   flags: --trace (show hash steps), --json, --game <7x36|20x20|5x49|12x12>
 */

import { generateDraw, generateDrawLottery, verifyDraw, ALGORITHM_ID } from './draw.js';
import { getLottery, normalizeLotteryId } from './lotteries.js';
import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils';

const CHAINS: Record<string, string | null> = {
  // quicknet — unchained, a round every 3 seconds
  quicknet: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  // default — chained, a round every 30 seconds; available without a chain hash
  default: null,
};

interface DrandBeacon {
  round: number;
  randomness: string;
  signature: string;
}

async function fetchDrand(chain: string, round: string): Promise<DrandBeacon> {
  const hash = CHAINS[chain];
  if (!(chain in CHAINS)) throw new Error(`Unknown network: ${chain}. Available: ${Object.keys(CHAINS)}`);
  // the default network is available in the root context without /v2 and without a chain hash
  const base = hash ? 'https://api.drand.sh/v2' : 'https://api.drand.sh';
  const url = hash
    ? `${base}/chains/${hash}/rounds/${round}`
    : round === 'latest'
      ? `${base}/public/latest`
      : `${base}/public/${round}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`drand returned ${res.status} for ${url}`);
  const beacon = (await res.json()) as DrandBeacon;
  // quicknet (unchained) does not return the randomness field — by the drand spec
  // randomness = SHA256(signature), so we compute it ourselves.
  if (!beacon.randomness && beacon.signature) {
    beacon.randomness = bytesToHex(sha256(hexToBytes(beacon.signature)));
  }
  return beacon;
}

function parseArgs(argv: string[]) {
  const args: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let seed = args.seed as string | undefined;
  let beacon: DrandBeacon | undefined;

  if (!seed) {
    const round = (args.round as string) ?? 'latest';
    const chain = (args.chain as string) ?? 'quicknet';
    beacon = await fetchDrand(chain, round);
    seed = beacon.randomness;
  }

  const game = args.game ? normalizeLotteryId(String(args.game)) : null;

  if (game && game !== '7x36') {
    const lot = getLottery(game);
    const result = generateDrawLottery(seed, lot.draw);
    if (args.json) {
      console.log(JSON.stringify({ ...(beacon ? { drand: beacon } : {}), draw: result }, null, 2));
      return;
    }
    console.log(`algorithm: ${ALGORITHM_ID}`);
    console.log(`seed:      ${result.seed}`);
    console.log(`numbers:   ${result.main.join(' ')}${result.bonus ? `  +  bonus ${result.bonus}` : ''}${result.extra.length ? `  |  extra ${result.extra.join(' ')}` : ''}`);
    return;
  }

  const result = generateDraw(seed, undefined, Boolean(args.trace));

  if (args.json) {
    console.log(JSON.stringify({ ...(beacon ? { drand: beacon } : {}), draw: result }, null, 2));
    return;
  }

  if (beacon) {
    console.log(`drand: network=${(args.chain as string) ?? 'quicknet'} round=${beacon.round}`);
    console.log(`randomness: ${beacon.randomness}`);
    console.log(`signature:  ${beacon.signature.slice(0, 32)}…`);
  } else {
    console.log(`seed: ${result.seed}`);
  }
  console.log(`algorithm:  ${ALGORITHM_ID}`);
  console.log(`\nWinning combination:  ${result.main.join(' ')}  +  bonus ${result.bonus}`);

  if (result.trace) {
    console.log('\nSteps (main field):');
    for (const t of result.trace.main) console.log(`  SHA256("${t.message}") = ${t.digest.slice(0, 16)}…`);
    console.log('Steps (bonus):');
    for (const t of result.trace.bonus) console.log(`  SHA256("${t.message}") = ${t.digest.slice(0, 16)}…`);
  }

  const check = verifyDraw(result.seed, result.main, result.bonus);
  console.log(`\nSelf-check verifyDraw: ${check.ok ? 'OK ✓' : 'MISMATCH ✗'}`);
}

main().catch((e) => {
  console.error('Error:', e.message);
  process.exit(1);
});
