# loto-verify

Open part of the LoToTo lottery: everything needed to check that the draws are fair.
The production code (API, payments, Telegram bots, interface) stays private — this
repository holds the verification code only.

**Lottery site:** https://verifairapi.com
**Public API:** https://api.verifairapi.com/api/v1

## What is here

| File | What it proves |
|---|---|
| `src/draw.ts` | Winning numbers come from the public drand randomness, using the `sha256-seed-counter-v1` algorithm |
| `src/drand.ts` | Which drand round is chosen and how the randomness is fetched |
| `src/manifest.ts` | Canonical ticket list format, its SHA256 hash, draw manifest structure |
| `src/lotteries.ts` | Fields, ticket prices and prize categories of all 4 lotteries |
| `src/prizes.ts` | Prize calculation: 10% fee, 10% reserve, 80% prize fund, equal split, rollover, jackpot |
| `src/cli.ts` | Draw numbers from any drand round or seed |
| `src/verify.ts` | Full check of a finished draw from API data or from a manifest + ticket list |
| `src/test/*` | Tests: determinism, ranges, reference vector, chi-square uniformity, prize rules |
| `examples/` | Real draw data from the live API for a quick check |

## How a draw is fair

1. When sales close, the server fixes the **next** drand round (`quicknet`, a round
   every 3 seconds) and publishes the manifest with the SHA256 hash of the ticket list.
   The round value does not exist yet at that moment.
2. 3 minutes later the drand network publishes the round. The randomness is 32 bytes.
   For `quicknet`, `randomness = SHA256(signature)`.
3. Winning numbers are computed from the randomness with `sha256-seed-counter-v1`.
   The formula is in the comment of `src/draw.ts` and is easy to reimplement in any language.
4. Prizes are computed from the sales and the winning numbers by the fixed rules in `src/prizes.ts`.

## Quick check of a real draw

```bash
npm install
npm run build

# 1. Verify a finished draw from the API (download verify-data first):
curl -s "https://api.verifairapi.com/api/v1/draws/7/verify-data" -o verify-data.json
node dist/verify.js --data verify-data.json

# 2. Or from a manifest and the ticket list (canonical text format):
node dist/verify.js --manifest manifest.json --tickets tickets.txt
```

Example from the live API (draw `261227-1111`, 7 of 36 +1):

```bash
node dist/verify.js --data examples/verify-data-7x36-draw7.json
```

Draw any combination from a drand round yourself:

```bash
node dist/cli.js --round 35213343 --chain quicknet
node dist/cli.js --seed cf2ca6ec3e4c1103855c7aeac6f19de2e805b96da4793a1ab35de3651cbdd362
node dist/cli.js --round 35213343 --chain quicknet --game 12x12   # other lotteries
```

## Algorithm `sha256-seed-counter-v1`

Input: drand `randomness` of the round — 32 bytes, lowercase hex string.

```
counter = 1, 2, 3, ...
digest  = SHA256( UTF8( seedHex + ":" + scope + ":" + counter ) )
scope: "m" main field, "b" bonus field, "e" second field (4 of 20)

digest is split into 4 big-endian uint64 words. For each word x:
  limit = 2^64 - (2^64 mod M)
  x >= limit        -> skip (rejection sampling against modulo bias)
  otherwise candidate = x mod M + 1
  duplicate         -> skip
```

Main field: unique numbers 1..mainMax, sorted. Bonus: 1..bonusMax. Extra: 1..extraMax, sorted.

Reference vector:

```
seed  = a87619810b1b41e70a01b8f903cf69977e026f80d9fd5e4c197c298a96c61cfe
main  = [11, 20, 24, 27, 32, 35, 36]
bonus = 4
```

The algorithm never changes. A new algorithm would get a new id (`...-v2`).

## Ticket list and manifest

The canonical ticket list is a text file, one ticket per line, in `seq_no` order:

```
<publicId>:<m1>,<m2>,...,<m7>:<bonus>
<publicId>:<main>:<extra>:<bonus>      (4 of 20)
261126-1800-7x36-1:3,11,14,22,29,31,36:2
```

The list hash is `SHA256(canonical text)` in hex. It is published in the manifest when
sales close, together with the drand round, the ticket count and the prize rules.

## What is not in this repository

- Order, payment and Telegram authorization code; bots; the website and mini app interface.
- Server infrastructure and configuration.

## Tests

```bash
npm test              # classes, determinism, reference vector, prize rules
npm run uniformity    # chi-square uniformity check on 200 000 draws
```

## По-русски

Здесь только код для проверки честности: алгоритм розыгрыша, хэш списка билетов,
манифест, правила призов и проверялка. Бизнес-логика (заказы, платежи, боты, интерфейс)
в репозиторий не входит. Быстрая проверка тиража — `node dist/verify.js --data verify-data.json`
после `npm install && npm run build`.
