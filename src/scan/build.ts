/**
 * Fill each planned step with an unsigned payload, using fresh chain data (fees, nonce, blockhash). Read-only: the
 * only calls are public JSON-RPC reads.
 */
import { EVM_CHAINS, SOLANA_RPCS, jsonRpc, type RpcOptions } from "@everleaf/quantum-kit/exposure";
import { buildEvmTransfer, CONTRACT_RECEIVE_GAS, suggestFees } from "../core/evm.js";
import { base64 } from "@scure/base";
import { buildSolanaTransfer, BASE_FEE_LAMPORTS } from "../core/solana.js";
import { associatedTokenAddress, buildSolanaTokenMoves, tokenMovesCost, TOKEN_PROGRAM, TOKEN_2022_PROGRAM, type TokenMove } from "../core/solana-token.js";
import { buildStarknetMove } from "../core/starknet.js";
import { buildSafeBatch } from "../core/safe.js";
import type { MoveStep, Plan } from "../core/types.js";

export interface BuildOptions extends RpcOptions {
  evmRpcs?: Record<string, string[]>;
  solanaRpcs?: readonly string[];
  /** STRK left for the fee on Starknet, in fri (1e18 = 1 STRK). */
  strkReserve?: bigint;
}

const ONE_GWEI = 1_000_000_000n;

async function evmStep(s: MoveStep, o: BuildOptions): Promise<void> {
  const chain = EVM_CHAINS.find((c) => c.id === s.chain);
  if (!chain || !s.to) return;
  const urls = o.evmRpcs?.[chain.id] ?? chain.rpcs;
  const [block, tip, nonce, balance, code] = await Promise.all([
    jsonRpc<{ baseFeePerGas?: string }>(urls, "eth_getBlockByNumber", ["latest", false], o),
    jsonRpc<string>(urls, "eth_maxPriorityFeePerGas", [], o).then(BigInt, () => ONE_GWEI),
    jsonRpc<string>(urls, "eth_getTransactionCount", [s.from, "latest"], o).then((n) => Number(BigInt(n))),
    jsonRpc<string>(urls, "eth_getBalance", [s.from, "latest"], o).then(BigInt),
    jsonRpc<string>(urls, "eth_getCode", [s.to, "latest"], o),
  ]);
  if (!block.baseFeePerGas) {
    s.unsigned = { kind: "too-small", reason: `${chain.name} has no EIP-1559 base fee; build this one in your wallet.` };
    return;
  }
  const destIsContract = code !== "0x" && code !== "0x0";
  const fees = suggestFees(BigInt(block.baseFeePerGas), tip);
  const r = buildEvmTransfer({ chainId: chain.chainId, from: s.from, to: s.to, balance, nonce, ...fees, gasLimit: destIsContract ? CONTRACT_RECEIVE_GAS : 21_000n });
  if (r.kind === "too-small") s.unsigned = r;
  else {
    s.unsigned = { kind: r.kind, request: r.request, unsignedSerialized: r.unsignedSerialized };
    s.notes.push(`Sends the balance minus a fee reserve of ${r.maxFee} wei (the unused part of the reserve stays in the source).`);
    if (destIsContract) s.notes.push("The destination is a contract (a vault); the gas limit allows for its receive code.");
  }
}

async function solanaStep(s: MoveStep, o: BuildOptions): Promise<void> {
  if (!s.to) return;
  const to = s.to;
  const urls = o.solanaRpcs ?? SOLANA_RPCS;
  const [bh, bal, dest] = await Promise.all([
    jsonRpc<{ value: { blockhash: string } }>(urls, "getLatestBlockhash", [{ commitment: "confirmed" }], o),
    jsonRpc<{ value: number }>(urls, "getBalance", [s.from, { commitment: "confirmed" }], o),
    jsonRpc<{ value: unknown | null }>(urls, "getAccountInfo", [to, { encoding: "base64", dataSlice: { offset: 0, length: 0 } }], o),
  ]);
  const blockhash = bh.value.blockhash;
  const tokens = s.holdings.filter((h) => h.solanaToken && h.amount > 0n && h.solanaToken.movable);

  // Destination token accounts: which exist (no rent to pay) and whether any existing one is frozen.
  const moves: TokenMove[] = [];
  const rents: bigint[] = [];
  const plain = tokens.filter((h) => h.solanaToken!.nativeReserve === null);
  const atas = plain.map((h) => associatedTokenAddress(to, h.token!, programId(h.solanaToken!.program)));
  const existing = atas.length
    ? (await jsonRpc<{ value: ({ data: [string, string] } | null)[] }>(urls, "getMultipleAccounts", [atas, { encoding: "base64", commitment: "confirmed" }], o)).value
    : [];
  const rentBySize = new Map<number, bigint>();
  for (const h of tokens) {
    const t = h.solanaToken!;
    if (t.nativeReserve !== null) {
      moves.push({ tokenProgram: programId(t.program), account: t.account, mint: h.token!, amount: h.amount, decimals: h.decimals, close: true, native: true });
      continue;
    }
    const i = plain.indexOf(h);
    const acc = existing[i];
    if (acc) {
      const state = base64.decode(acc.data[0])[108];
      if (state === 2) {
        s.notes.push(`Not moved: ${h.symbol}: the destination's token account for it is frozen.`);
        continue;
      }
    } else {
      if (t.newAccountsFrozen) {
        s.notes.push(`Not moved: ${h.symbol}: the destination has no token account for it yet, and new ones start frozen.`);
        continue;
      }
      const size = t.newAccountSize ?? 165;
      if (!rentBySize.has(size)) rentBySize.set(size, BigInt(await jsonRpc<number>(urls, "getMinimumBalanceForRentExemption", [size], o)));
      rents.push(rentBySize.get(size)!);
    }
    moves.push({ tokenProgram: programId(t.program), account: t.account, mint: h.token!, amount: h.amount, decimals: h.decimals, close: t.closable });
  }

  const tokenTxs = buildSolanaTokenMoves({ owner: s.from, to, recentBlockhash: blockhash, moves });
  const cost = tokenMovesCost(tokenTxs.length, rents);
  const balance = BigInt(bal.value);
  if (tokenTxs.length && balance < cost + BASE_FEE_LAMPORTS) {
    s.unsigned = { kind: "too-small", reason: `The token moves need ${cost} lamports for fees and new token accounts, but the address holds ${balance}. Send a little SOL to it first.` };
    return;
  }
  const r = buildSolanaTransfer({ from: s.from, to, lamports: balance - cost, recentBlockhash: blockhash, destinationIsNew: dest.value == null });
  s.notes.push("Solana transactions expire about a minute after their blockhash: sign this soon, or build it again.");
  if (!tokenTxs.length) {
    s.unsigned = r.kind === "too-small" ? r : { kind: r.kind, transaction: r.transaction, message: r.message, recentBlockhash: r.recentBlockhash };
    return;
  }
  if (rents.length) s.notes.push(`${rents.length} new token account(s) at the destination: their rent (${rents.reduce((a, b) => a + b, 0n)} lamports) is paid from this address.`);
  const closes = moves.filter((m) => m.close).length;
  if (closes) s.notes.push(`${closes} emptied token account(s) are closed; their rent goes to the destination.`);
  const transactions = tokenTxs.map((t) => ({ transaction: t.transaction, message: t.message, purpose: t.purpose, bytes: t.bytes }));
  if (r.kind === "too-small") s.notes.push(`SOL: ${r.reason}`);
  else transactions.push({ transaction: r.transaction, message: r.message, purpose: `move ${r.lamports} lamports of SOL`, bytes: base64.decode(r.transaction).length });
  s.unsigned = { kind: "solana-legacy-batch", transactions, recentBlockhash: blockhash };
}

const programId = (p: "spl-token" | "token-2022") => (p === "spl-token" ? TOKEN_PROGRAM : TOKEN_2022_PROGRAM);

function starknetStep(s: MoveStep, o: BuildOptions): void {
  if (!s.to) return;
  const r = buildStarknetMove({ from: s.from, to: s.to, holdings: s.holdings, strkReserve: o.strkReserve });
  s.unsigned = r.kind === "too-small" ? r : { kind: r.kind, calls: r.calls };
}

/** A Safe pays gas from the owner who executes, so the whole native balance can move. No network needed. */
export function safeStep(s: MoveStep, now: number = Date.now()): void {
  const chain = EVM_CHAINS.find((c) => c.id === s.chain);
  if (!chain || !s.to) return;
  const value = s.holdings.reduce((a, h) => a + (h.token ? 0n : h.amount), 0n);
  if (value <= 0n) {
    s.unsigned = { kind: "too-small", reason: "The Safe holds no native coin here." };
    return;
  }
  s.unsigned = { kind: "safe-tx-builder", batch: buildSafeBatch({ chainId: chain.chainId, safe: s.from, transfers: [{ to: s.to, value }], createdAt: now }) };
}

/** Attach unsigned payloads to every signable step (Bitcoin PSBTs are attached by the caller). */
export async function buildUnsigned(plan: Plan, o: BuildOptions = {}): Promise<Plan> {
  await Promise.all(
    plan.steps
      .filter((s) => s.action === "sign")
      .map(async (s) => {
        try {
          if (s.viaSafe) safeStep(s);
          else if (s.family === "evm") await evmStep(s, o);
          else if (s.family === "solana") await solanaStep(s, o);
          else if (s.family === "starknet") starknetStep(s, o);
        } catch (e) {
          plan.warnings.push(`Could not build step ${s.order} (${s.chainName}): ${(e as Error)?.message ?? e}`);
        }
      }),
  );
  return plan;
}
