/**
 * Canonical ticket list (pure logic).
 *
 * The canonical list is a text format, one line per ticket, strictly by seq_no:
 *   <publicId>:<m1>,<m2>,...,<m7>:<bonus>
 *   with a second field (4 of 20): <publicId>:<main>:<extra>:<bonus>
 *   261126-1800-4x20-1:3,11,14,22:2,5,9,18:0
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

/** Canonical line of one ticket. */
export function canonicalTicketLine(t: TicketRow): string {
  const main = [...t.main].sort((x, y) => x - y).join(',');
  const extra = t.extra && t.extra.length > 0 ? `:${[...t.extra].sort((x, y) => x - y).join(',')}` : '';
  return `${t.publicId}:${main}${extra}:${t.bonus}`;
}

export function canonicalTicketList(tickets: TicketRow[]): string {
  return [...tickets]
    .sort((a, b) => a.seqNo - b.seqNo)
    .map(canonicalTicketLine)
    .join('\n');
}

export function ticketListHash(tickets: TicketRow[]): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalTicketList(tickets))));
}

/** Matches one canonical ticket line (publicId must not contain ':' or spaces). */
export const TICKET_LINE_RE = /^[^:\s]+:[0-9,]+(?::[0-9,]+){1,2}$/;
