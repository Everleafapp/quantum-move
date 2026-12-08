/** EVM and Solana positions, read with quantum-kit's exposure scanner (Everleafapp/quantum-kit). */
import { scanEvm, scanSolana, EVM_CHAINS, type EvmScanOptions, type SolanaScanOptions, type ExposureReport } from "@everleaf/quantum-kit/exposure";
import type { Holding, Position, Status } from "../core/types.js";

type TokenRow = NonNullable<ExposureReport["chains"][number]["tokens"]>[number];

/** A Solana token account as a holding. Symbols are not read (no metadata): the mint, shortened, stands in. */
export function tokenHolding(owner: string, t: TokenRow): Holding {
  const closable =
    t.state === "initialized" && t.withheldFees === 0n && (t.closeAuthority === null || t.closeAuthority === owner) && !t.extensions.includes("ConfidentialTransferAccount");
  return {
    symbol: t.nativeReserve !== null ? "wSOL" : `${t.mint.slice(0, 4)}…${t.mint.slice(-4)}`,
    decimals: t.decimals ?? 0,
    amount: t.amount,
    token: t.mint,
    solanaToken: {
      program: t.program,
      account: t.account,
      movable: t.movable,
      warnings: t.warnings.map((w) => ({ code: w.code, level: w.level, message: w.message })),
      transferFee: t.transferFee,
      nativeReserve: t.nativeReserve,
      closable,
      ...(t.mintAccountSize !== undefined ? { newAccountSize: t.mintAccountSize } : {}),
      ...(t.warnings.some((w) => w.code === "NEW_ACCOUNTS_FROZEN") ? { newAccountsFrozen: true } : {}),
    },
  };
}

function rows(r: ExposureReport, family: "evm" | "solana"): Position[] {
  return r.chains.map((c) => ({
    family,
    address: r.address,
    chain: c.chain,
    chainName: c.name,
    status: c.status as Status,
    reason: c.reason,
    holdings: [
      ...(c.balance == null ? [] : [{ symbol: c.symbol, decimals: c.decimals, amount: c.balance }]),
      ...(c.tokens ?? []).filter((t) => t.amount > 0n).map((t) => tokenHolding(r.address, t)),
    ],
    ...(family === "evm" ? { chainId: EVM_CHAINS.find((x) => x.id === c.chain)?.chainId } : {}),
    ...(c.nonce != null ? { nonce: c.nonce } : {}),
  }));
}

export async function evmPositions(address: string, o: EvmScanOptions = {}): Promise<Position[]> {
  return rows(await scanEvm(address, o), "evm");
}

export async function solanaPositions(address: string, o: SolanaScanOptions = {}): Promise<Position[]> {
  return rows(await scanSolana(address, o), "solana");
}
