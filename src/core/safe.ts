/**
 * Safe{Wallet} Transaction Builder batch files. A Safe has no key of its own, so the planner lists it as "check";
 * when you say an address is your Safe (`safes` in the plan options, `--safe` in the CLI), its native balance gets a
 * batch file you import in the Safe app's Transaction Builder ("Upload a JSON file"). The Safe's owners review and
 * sign it there, as with any Safe transaction. Nothing here signs.
 *
 * Format: Transaction Builder batch file version "1.0", with the checksum the app computes (keccak256 over a sorted-
 * key serialisation, with meta.name set to null), as in safe-global/safe-react-apps, apps/tx-builder/src/lib/checksum.ts.
 */
import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "./hex.js";

export interface SafeBatchTransaction {
  to: string;
  /** Wei, as a decimal string. */
  value: string;
  data: string | null;
  contractMethod: null;
  contractInputsValues: null;
}

export interface SafeBatchFile {
  version: "1.0";
  chainId: string;
  createdAt: number;
  meta: {
    name: string;
    description: string;
    txBuilderVersion: string;
    createdFromSafeAddress: string;
    createdFromOwnerAddress: string;
    checksum?: string;
  };
  transactions: SafeBatchTransaction[];
}

const replacer = (_k: string, v: unknown) => (v === undefined ? null : v);

/** The Transaction Builder's own serialisation (sorted keys, a trailing comma after every value). */
export function serializeForChecksum(json: unknown): string {
  if (Array.isArray(json)) return `[${json.map((el) => serializeForChecksum(el)).join(",")}]`;
  if (typeof json === "object" && json !== null) {
    const keys = Object.keys(json).sort();
    let acc = `{${JSON.stringify(keys, replacer)}`;
    for (const k of keys) acc += `${serializeForChecksum((json as Record<string, unknown>)[k])},`;
    return `${acc}}`;
  }
  return `${JSON.stringify(json, replacer)}`;
}

/** keccak256 of the serialisation of the file without its checksum and with meta.name = null. */
export function safeBatchChecksum(file: SafeBatchFile): string {
  const { checksum: _drop, ...meta } = file.meta;
  const s = serializeForChecksum({ ...file, meta: { ...meta, name: null } });
  return "0x" + bytesToHex(keccak_256(new TextEncoder().encode(s)));
}

export interface SafeBatchInput {
  chainId: number;
  safe: string;
  transfers: { to: string; value: bigint }[];
  name?: string;
  description?: string;
  createdAt: number;
}

/** A batch file that sends native coin from the Safe to each destination. */
export function buildSafeBatch(i: SafeBatchInput): SafeBatchFile {
  if (!i.transfers.length) throw new Error("no transfers");
  for (const t of i.transfers) if (t.value <= 0n) throw new Error("transfer value must be positive");
  const file: SafeBatchFile = {
    version: "1.0",
    chainId: String(i.chainId),
    createdAt: i.createdAt,
    meta: {
      name: i.name ?? "quantum-move",
      description: i.description ?? "Move the Safe's native balance to a hash-based vault. Built by quantum-move; review every transaction before signing.",
      txBuilderVersion: "1.16.5",
      createdFromSafeAddress: i.safe,
      createdFromOwnerAddress: "",
    },
    transactions: i.transfers.map((t) => ({ to: t.to, value: t.value.toString(), data: null, contractMethod: null, contractInputsValues: null })),
  };
  file.meta.checksum = safeBatchChecksum(file);
  return file;
}
