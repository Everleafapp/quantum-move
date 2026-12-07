/** EVM and Solana positions, read with quantum-kit's exposure scanner (Everleafapp/quantum-kit). */
import { scanEvm, scanSolana, EVM_CHAINS, type EvmScanOptions, type SolanaScanOptions, type ExposureReport } from "@everleaf/quantum-kit/exposure";
import type { Position, Status } from "../core/types.js";

function rows(r: ExposureReport, family: "evm" | "solana"): Position[] {
  return r.chains.map((c) => ({
    family,
    address: r.address,
    chain: c.chain,
    chainName: c.name,
    status: c.status as Status,
    reason: c.reason,
    holdings: c.balance == null ? [] : [{ symbol: c.symbol, decimals: c.decimals, amount: c.balance }],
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
