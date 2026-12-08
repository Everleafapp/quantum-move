/**
 * Unsigned Solana token moves: SPL Token and Token-2022 balances to the destination's associated token accounts,
 * packed into as few classic (1,232-byte) transactions as fit, then emptied source accounts closed so their rent goes
 * to the destination too. Pure and browser-safe: no network, no keys.
 *
 * Per token account, in one transaction:
 *   CreateIdempotent  the destination's associated token account (the owner pays its rent if it is new)
 *   TransferChecked   the whole balance (amount and decimals checked by the token program)
 *   CloseAccount      the emptied source account, its rent to the destination (only when closing is safe)
 * Wrapped SOL is not transferred as a token: closing the account moves its lamports (balance and rent) as SOL.
 *
 * Every transaction is signed by the owner alone, who is also the fee payer. Sign them in order, then the SOL move.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { base58, base64 } from "@scure/base";
import { concat } from "./hex.js";
import { SYSTEM_PROGRAM, BASE_FEE_LAMPORTS } from "./solana.js";

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const ASSOCIATED_TOKEN_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const CLASSIC_TX_LIMIT = 1232;

// ---------------------------------------------------------------------------------------------------------------
// Program-derived addresses

const P = (1n << 255n) - 19n;
const D = (-121665n * inv(121666n)) % P;

function mod(a: bigint): bigint {
  const r = a % P;
  return r < 0n ? r + P : r;
}
function pow(b: bigint, e: bigint): bigint {
  let r = 1n;
  b = mod(b);
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
function inv(a: bigint): bigint {
  return pow(mod(a), P - 2n);
}

/**
 * True if 32 bytes decompress to a point on ed25519, as the runtime decides it (curve25519-dalek: the y coordinate is
 * read mod p with the sign bit cleared, and decompression succeeds iff (y^2 - 1) / (d y^2 + 1) is a square).
 */
export function isOnCurve(bytes: Uint8Array): boolean {
  if (bytes.length !== 32) return false;
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = (y << 8n) | BigInt(i === 31 ? bytes[i] & 0x7f : bytes[i]);
  y = mod(y);
  const y2 = (y * y) % P;
  const u = mod(y2 - 1n);
  const v = mod(D * y2 + 1n);
  if (u === 0n) return true;
  if (v === 0n) return false;
  return pow((u * inv(v)) % P, (P - 1n) / 2n) === 1n;
}

const PDA_MARKER = new TextEncoder().encode("ProgramDerivedAddress");

/** findProgramAddress: the first bump from 255 down whose address is off the curve. */
export function findProgramAddress(seeds: Uint8Array[], programId: string): { address: string; bump: number } {
  const pid = base58.decode(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(...seeds, Uint8Array.of(bump), pid, PDA_MARKER));
    if (!isOnCurve(h)) return { address: base58.encode(h), bump };
  }
  throw new Error("no program address found");
}

/** The associated token account of `wallet` for `mint` under `tokenProgram` (works for off-curve wallets too). */
export function associatedTokenAddress(wallet: string, mint: string, tokenProgram: string): string {
  return findProgramAddress([base58.decode(wallet), base58.decode(tokenProgram), base58.decode(mint)], ASSOCIATED_TOKEN_PROGRAM).address;
}

// ---------------------------------------------------------------------------------------------------------------
// Legacy messages

export interface AccountMeta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface Instruction {
  programId: string;
  keys: AccountMeta[];
  data: Uint8Array;
}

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

function key(a: string): Uint8Array {
  const k = base58.decode(a);
  if (k.length !== 32) throw new Error(`not a Solana address: ${a}`);
  return k;
}

/** A legacy message: the fee payer first, then signers (writable, read-only), then the rest (writable, read-only). */
export function compileLegacyMessage(feePayer: string, ixs: Instruction[], recentBlockhash: string): Uint8Array {
  const metas = new Map<string, { signer: boolean; writable: boolean; order: number }>();
  const add = (k: string, signer: boolean, writable: boolean) => {
    const m = metas.get(k);
    if (m) {
      m.signer ||= signer;
      m.writable ||= writable;
    } else metas.set(k, { signer, writable, order: metas.size });
  };
  add(feePayer, true, true);
  for (const ix of ixs) {
    for (const k of ix.keys) add(k.pubkey, k.isSigner, k.isWritable);
    add(ix.programId, false, false);
  }
  const rank = (m: { signer: boolean; writable: boolean }) => (m.signer ? (m.writable ? 0 : 1) : m.writable ? 2 : 3);
  const keys = [...metas.entries()].sort((a, b) => (a[0] === feePayer ? -1 : b[0] === feePayer ? 1 : rank(a[1]) - rank(b[1]) || a[1].order - b[1].order));
  const index = new Map(keys.map(([k], i) => [k, i]));
  const signers = keys.filter(([, m]) => m.signer).length;
  const roSigned = keys.filter(([, m]) => m.signer && !m.writable).length;
  const roUnsigned = keys.filter(([, m]) => !m.signer && !m.writable).length;
  const parts: Uint8Array[] = [Uint8Array.of(signers, roSigned, roUnsigned), shortvec(keys.length), ...keys.map(([k]) => key(k)), key(recentBlockhash), shortvec(ixs.length)];
  for (const ix of ixs) {
    parts.push(Uint8Array.of(index.get(ix.programId)!), shortvec(ix.keys.length), Uint8Array.from(ix.keys.map((k) => index.get(k.pubkey)!)), shortvec(ix.data.length), ix.data);
  }
  return concat(...parts);
}

/** Unsigned wire bytes: one zeroed signature slot per signer, then the message. */
export function unsignedWire(message: Uint8Array): Uint8Array {
  return concat(shortvec(message[0]), new Uint8Array(64 * message[0]), message);
}

// ---------------------------------------------------------------------------------------------------------------
// Token instructions

const u64le = (v: bigint) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, v, true);
  return b;
};

export function createIdempotentIx(payer: string, wallet: string, mint: string, tokenProgram: string): Instruction {
  return {
    programId: ASSOCIATED_TOKEN_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: associatedTokenAddress(wallet, mint, tokenProgram), isSigner: false, isWritable: true },
      { pubkey: wallet, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: Uint8Array.of(1),
  };
}

export function transferCheckedIx(tokenProgram: string, source: string, mint: string, destination: string, owner: string, amount: bigint, decimals: number): Instruction {
  return {
    programId: tokenProgram,
    keys: [
      { pubkey: source, isSigner: false, isWritable: true },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: concat(Uint8Array.of(12), u64le(amount), Uint8Array.of(decimals)),
  };
}

export function closeAccountIx(tokenProgram: string, account: string, destination: string, owner: string): Instruction {
  return {
    programId: tokenProgram,
    keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: destination, isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
    ],
    data: Uint8Array.of(9),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Moves

export interface TokenMove {
  tokenProgram: string;
  /** The source token account. */
  account: string;
  mint: string;
  /** Base units to transfer (0 for an account that is only closed). */
  amount: bigint;
  decimals: number;
  /** Close the source account after the transfer, its rent to the destination wallet. */
  close: boolean;
  /** Wrapped SOL: closed instead of transferred (amount must be the wrapped balance; close must be true). */
  native?: boolean;
}

export interface SolanaTokenMovesInput {
  owner: string;
  /** The destination wallet (or vault); its associated token accounts receive the tokens. */
  to: string;
  recentBlockhash: string;
  moves: TokenMove[];
}

export interface SolanaUnsignedTx {
  /** Unsigned transaction (one zeroed signature slot), base64. */
  transaction: string;
  /** The message alone, base64 (what the signer signs). */
  message: string;
  /** Plain words: what this transaction does. */
  purpose: string;
  /** Serialized size in bytes. */
  bytes: number;
}

function movesIxs(owner: string, to: string, m: TokenMove): Instruction[] {
  if (m.native) {
    if (!m.close) throw new Error("wrapped SOL is moved by closing its account");
    return [closeAccountIx(m.tokenProgram, m.account, to, owner)];
  }
  const ixs: Instruction[] = [];
  if (m.amount > 0n) {
    ixs.push(createIdempotentIx(owner, to, m.mint, m.tokenProgram));
    ixs.push(transferCheckedIx(m.tokenProgram, m.account, m.mint, associatedTokenAddress(to, m.mint, m.tokenProgram), owner, m.amount, m.decimals));
  }
  if (m.close) ixs.push(closeAccountIx(m.tokenProgram, m.account, to, owner));
  return ixs;
}

function describe(m: TokenMove): string {
  if (m.native) return `unwrap ${m.amount} lamports of wrapped SOL (${m.account}) to the destination`;
  const parts = [];
  if (m.amount > 0n) parts.push(`move ${m.amount} base units of ${m.mint}`);
  if (m.close) parts.push(`close ${m.account}`);
  return parts.join(", ");
}

/** Token moves packed into classic-size transactions, in the given order. */
export function buildSolanaTokenMoves(i: SolanaTokenMovesInput): SolanaUnsignedTx[] {
  if (i.owner === i.to) throw new Error("destination is the same as the source");
  const out: SolanaUnsignedTx[] = [];
  let ixs: Instruction[] = [];
  let what: string[] = [];
  const emit = () => {
    if (!ixs.length) return;
    const message = compileLegacyMessage(i.owner, ixs, i.recentBlockhash);
    const wire = unsignedWire(message);
    out.push({ transaction: base64.encode(wire), message: base64.encode(message), purpose: what.join("; "), bytes: wire.length });
    ixs = [];
    what = [];
  };
  for (const m of i.moves) {
    const next = movesIxs(i.owner, i.to, m);
    if (!next.length) continue;
    const size = unsignedWire(compileLegacyMessage(i.owner, [...ixs, ...next], i.recentBlockhash)).length;
    if (size > CLASSIC_TX_LIMIT) {
      emit();
      if (unsignedWire(compileLegacyMessage(i.owner, next, i.recentBlockhash)).length > CLASSIC_TX_LIMIT) throw new Error(`one token move does not fit in a transaction: ${m.account}`);
    }
    ixs.push(...next);
    what.push(describe(m));
  }
  emit();
  return out;
}

/** Lamports the token transactions cost the owner: one base fee each, plus rent for every new destination account. */
export function tokenMovesCost(txs: number, newAccountRents: bigint[]): bigint {
  return BASE_FEE_LAMPORTS * BigInt(txs) + newAccountRents.reduce((a, b) => a + b, 0n);
}
