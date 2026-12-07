/**
 * An unsigned Solana transfer of the whole SOL balance (minus the fee) as a legacy transaction with an empty
 * signature slot, base64-encoded: the shape wallets accept for "sign this transaction".
 *
 * A Solana transaction carries a recent blockhash and is only valid for about a minute after it, so build it right
 * before signing (the website fetches a fresh blockhash when you press the button).
 */
import { base58, base64 } from "@scure/base";
import { concat } from "./hex.js";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
/** One signature at the base fee (no priority fee). */
export const BASE_FEE_LAMPORTS = 5000n;
/** Rent-exempt minimum of an empty system account. A new destination must receive at least this much. */
export const RENT_EXEMPT_MIN = 890_880n;

function shortvec(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v) b |= 0x80;
    out.push(b);
    if (!v) break;
  }
  return new Uint8Array(out);
}

function u64le(v: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, v, true);
  return out;
}

function key(a: string): Uint8Array {
  const k = base58.decode(a);
  if (k.length !== 32) throw new Error(`not a Solana address: ${a}`);
  return k;
}

export interface SolanaTransferInput {
  from: string;
  to: string;
  lamports: bigint;
  recentBlockhash: string;
  fee?: bigint;
  /** Set when the destination account doesn't exist yet: then it must receive at least the rent-exempt minimum. */
  destinationIsNew?: boolean;
}

export interface SolanaUnsignedTransfer {
  kind: "solana-legacy";
  /** Unsigned transaction (one zeroed signature slot), base64. */
  transaction: string;
  /** The message alone, base64 (what the signer signs). */
  message: string;
  lamports: bigint;
  recentBlockhash: string;
}

export function buildSolanaTransfer(i: SolanaTransferInput): SolanaUnsignedTransfer | { kind: "too-small"; reason: string } {
  if (i.from === i.to) throw new Error("destination is the same as the source");
  const fee = i.fee ?? BASE_FEE_LAMPORTS;
  if (i.lamports <= fee) return { kind: "too-small", reason: "The balance does not cover the network fee." };
  const send = i.lamports - fee;
  if (i.destinationIsNew && send < RENT_EXEMPT_MIN) return { kind: "too-small", reason: "A new destination must receive at least 0.00089088 SOL." };
  const bh = key(i.recentBlockhash);
  // Legacy message: header [signers=1, readonly signed=0, readonly unsigned=1], keys [from, to, system], blockhash,
  // one instruction: system transfer (index 2) with data u32 LE 2 || u64 LE lamports.
  const message = concat(
    new Uint8Array([1, 0, 1]),
    shortvec(3),
    key(i.from),
    key(i.to),
    key(SYSTEM_PROGRAM),
    bh,
    shortvec(1),
    new Uint8Array([2]),
    shortvec(2),
    new Uint8Array([0, 1]),
    shortvec(12),
    new Uint8Array([2, 0, 0, 0]),
    u64le(send),
  );
  const tx = concat(shortvec(1), new Uint8Array(64), message);
  return { kind: "solana-legacy", transaction: base64.encode(tx), message: base64.encode(message), lamports: send, recentBlockhash: i.recentBlockhash };
}
