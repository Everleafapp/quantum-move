/** Scan any mix of addresses into positions. Reads public chain data only. */
import type { AuditReport } from "bitcoin-quantum-tools";
import { detectFamily, refuseSecrets } from "../core/detect.js";
import type { Position } from "../core/types.js";
import { bitcoinAudit, type BitcoinOptions } from "./bitcoin.js";
import { evmPositions, solanaPositions } from "./evm-solana.js";
import { scanStarknet, type StarknetScanOptions } from "./starknet.js";

export interface ScanAllOptions {
  bitcoin?: BitcoinOptions;
  starknet?: StarknetScanOptions;
  evmRpcs?: Record<string, string[]>;
  solanaRpcs?: readonly string[];
  timeoutMs?: number;
}

export interface ScanResult {
  positions: Position[];
  /** Kept for building PSBTs. */
  bitcoinReport: AuditReport | null;
  unknown: string[];
}

export async function scanAll(inputs: readonly string[], o: ScanAllOptions = {}): Promise<ScanResult> {
  const groups = { evm: [] as string[], solana: [] as string[], bitcoin: [] as string[], starknet: [] as string[] };
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const raw of inputs) {
    const a = raw.trim();
    if (!a) continue;
    refuseSecrets(a);
    const f = detectFamily(a);
    const key = f === "evm" || f === "starknet" ? a.toLowerCase() : a;
    if (seen.has(key)) continue;
    seen.add(key);
    if (f) groups[f].push(a);
    else unknown.push(a.slice(0, 90));
  }
  const rpc = { timeoutMs: o.timeoutMs };
  const [evm, sol, btc, sn] = await Promise.all([
    Promise.all(groups.evm.map((a) => evmPositions(a, { ...rpc, rpcs: o.evmRpcs }))),
    Promise.all(groups.solana.map((a) => solanaPositions(a, { ...rpc, rpcs: o.solanaRpcs }))),
    groups.bitcoin.length ? bitcoinAudit(groups.bitcoin, o.bitcoin) : Promise.resolve(null),
    Promise.all(groups.starknet.map((a) => scanStarknet(a, { ...rpc, ...o.starknet }))),
  ]);
  return { positions: [...btc?.positions ?? [], ...evm.flat(), ...sol.flat(), ...sn], bitcoinReport: btc?.report ?? null, unknown };
}

export { scanStarknet, starknetBalances, starknetPosition, STARKNET_RPCS, type StarknetScanOptions } from "./starknet.js";
export { checkPlanDestinations, type LiveGuardOptions } from "./guard.js";
export { evmPositions, solanaPositions } from "./evm-solana.js";
export { bitcoinAudit, bitcoinPsbts, type BitcoinOptions } from "./bitcoin.js";
export { buildUnsigned, type BuildOptions } from "./build.js";
