/**
 * Starknet positions, read with quantum-kit's Starknet scanner (Everleafapp/quantum-kit, `exposure`), so the rules
 * live in one place: not deployed is hidden; a deployed STARK-curve account is exposed; an Ethereum-address or GUID
 * owner is exposed once the account has sent; a leaf account (or a class in `safeClassHashes`) is hash-based.
 */
import { scanStarknet as kitScanStarknet, STARKNET_RPCS, STARKNET_TOKENS, type ExposureReport, type StarknetScanOptions } from "@everleaf/quantum-kit/exposure";
import { normalizeStarknet } from "../core/detect.js";
import type { Holding, Position, Status } from "../core/types.js";

export { STARKNET_RPCS, type StarknetScanOptions };

/** One Position from the kit's Starknet report: one row per token there, one position here with both holdings. */
export function starknetPosition(r: ExposureReport): Position {
  const holdings: Holding[] = r.chains
    .filter((c) => c.balance !== null)
    .map((c) => {
      const t = STARKNET_TOKENS.find((x) => x.chain === c.chain);
      return { symbol: c.symbol, decimals: c.decimals, amount: c.balance!, ...(t ? { token: t.address } : {}) };
    });
  const base = { family: "starknet" as const, address: r.address, chain: "starknet", chainName: "Starknet" };
  if (r.exposure === "unknown" || r.chains.every((c) => c.status === "unread")) return { ...base, status: "unread", reason: "Starknet did not answer.", holdings: [] };
  const held = holdings.some((h) => h.amount > 0n);
  const nonce = r.chains.find((c) => c.nonce != null)?.nonce;
  let status: Status = r.exposure === "hidden" && !held ? "empty" : (r.exposure as Status);
  if (r.chains.some((c) => c.status === "unread") && status !== "vault") {
    // A balance could not be read: keep the verdict, but never call it empty.
    if (status === "empty") status = "hidden";
  }
  const addressType = r.exposure === "vault" ? "leaf-account" : r.exposure === "contract" ? "contract" : /^Not deployed/.test(r.reason) ? "undeployed" : "account";
  return { ...base, status, reason: r.reason, holdings, addressType, ...(nonce != null ? { nonce } : {}) };
}

export async function scanStarknet(input: string, o: StarknetScanOptions = {}): Promise<Position> {
  return starknetPosition(await kitScanStarknet(normalizeStarknet(input), o));
}

/** STRK and ETH balances of an address (base units), from the kit's scanner. */
export async function starknetBalances(address: string, o: StarknetScanOptions = {}): Promise<Holding[]> {
  const p = await scanStarknet(address, o);
  if (p.status === "unread") throw new Error("Starknet balances could not be read");
  return p.holdings;
}
