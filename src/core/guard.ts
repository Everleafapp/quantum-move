/**
 * The destination guard, browser-safe part. A Leaf Vault address can be computed for any chain, but it only belongs
 * to someone on a chain where the LeafVaultFactory (EVM) or the Leaf Vault program (Solana) is deployed. Anywhere
 * else nobody can ever sign for it, so coins sent there are stuck for good. The planner runs this check on every
 * step, with no network; the scanner side (src/scan/guard.ts) adds the live check from quantum-kit.
 *
 * Codes and messages match quantum-kit's `checkDestinationStatic` (Everleafapp/quantum-kit, src/guard); a test keeps
 * them in step. This copy has no dependencies so websites can vendor src/core as is.
 */
import type { Family } from "./types.js";
import { isEvmAddress, isSolanaAddress, isStarknetAddress } from "./detect.js";

export type DestinationKind = "leaf-vault" | "leaf-account" | "address";
export type GuardLevel = "ok" | "warn" | "refuse";
export type StaticGuardCode = "VAULT_CHAIN_OPEN" | "PLAIN_ADDRESS" | "BAD_ADDRESS" | "UNKNOWN_CHAIN" | "NO_VAULT_FACTORY" | "NO_VAULT_PROGRAM" | "WRONG_KIND";

export interface GuardVerdict {
  allowed: boolean;
  level: GuardLevel;
  /** A quantum-kit guard code (the live check can return more codes than the static one). */
  code: string;
  message: string;
}

/** EVM chains (quantum-kit ids and numeric chain ids) with the LeafVaultFactory deployed. */
export const LEAF_VAULT_EVM_CHAINS: Readonly<Record<string, { name: string; chainId: number }>> = {
  elysium: { name: "Elysium", chainId: 99901 },
  bsc: { name: "BNB Chain", chainId: 56 },
  base: { name: "Base", chainId: 8453 },
  arbitrum: { name: "Arbitrum One", chainId: 42161 },
  avalanche: { name: "Avalanche C-Chain", chainId: 43114 },
  hyperevm: { name: "HyperEVM", chainId: 999 },
  robinhood: { name: "Robinhood Chain", chainId: 4663 },
  megaeth: { name: "MegaETH", chainId: 4326 },
  arc: { name: "Arc", chainId: 5042 },
  monad: { name: "Monad", chainId: 143 },
  xlayer: { name: "X Layer", chainId: 196 },
  stable: { name: "Stable", chainId: 988 },
};

/** EVM chains the scanner knows that have no factory. */
export const NO_VAULT_EVM_CHAINS: Readonly<Record<string, { name: string; chainId: number }>> = {
  ethereum: { name: "Ethereum", chainId: 1 },
};

/** The Leaf Vault program per Solana cluster; null where it is not deployed (every cluster, as of 2026-12-07). */
export const LEAF_VAULT_SOLANA_PROGRAMS: Readonly<Record<string, string | null>> = {
  solana: null,
  "solana-devnet": null,
  "solana-testnet": null,
  "solana-localnet": null,
};

const SOLANA_NAMES: Record<string, string> = {
  solana: "Solana mainnet",
  "solana-devnet": "Solana devnet",
  "solana-testnet": "Solana testnet",
  "solana-localnet": "a local Solana validator",
};

export const STATIC_GUARD_MESSAGES: Readonly<Record<StaticGuardCode, string>> = {
  VAULT_CHAIN_OPEN: "The Leaf Vault is deployed on {chain}.",
  PLAIN_ADDRESS: "An ordinary address with a classical key, not a hash-based vault. Its key is exposed once it sends (on Solana, at once: the address is the key).",
  BAD_ADDRESS: "This is not a valid address for {chain}.",
  UNKNOWN_CHAIN: "Unknown chain: {chain}.",
  NO_VAULT_FACTORY:
    "There is no Leaf Vault factory on {chain}. A vault address there belongs to nobody: coins sent to it could not be moved again. Pick a chain where the factory is deployed.",
  NO_VAULT_PROGRAM:
    "The Leaf Vault program is not deployed on {chain}. A vault address there belongs to nobody: coins sent to it could not be moved again.",
  WRONG_KIND: "This kind of destination does not exist on {chain}.",
};

const LEVEL: Record<StaticGuardCode, GuardLevel> = {
  VAULT_CHAIN_OPEN: "ok",
  PLAIN_ADDRESS: "warn",
  BAD_ADDRESS: "refuse",
  UNKNOWN_CHAIN: "refuse",
  NO_VAULT_FACTORY: "refuse",
  NO_VAULT_PROGRAM: "refuse",
  WRONG_KIND: "refuse",
};

export const DEFAULT_KIND: Readonly<Record<Exclude<Family, "bitcoin">, DestinationKind>> = { evm: "leaf-vault", solana: "leaf-vault", starknet: "leaf-account" };

function evmEntry(chain: string): { id: string; name: string; vault: boolean } | null {
  const all = [...Object.entries(LEAF_VAULT_EVM_CHAINS).map(([id, c]) => ({ id, ...c, vault: true })), ...Object.entries(NO_VAULT_EVM_CHAINS).map(([id, c]) => ({ id, ...c, vault: false }))];
  const hit = all.find((c) => c.id === chain || String(c.chainId) === chain);
  return hit ? { id: hit.id, name: hit.name, vault: hit.vault } : null;
}

function verdict(code: StaticGuardCode, chainName: string): GuardVerdict {
  const level = LEVEL[code];
  return { allowed: level !== "refuse", level, code, message: STATIC_GUARD_MESSAGES[code].replaceAll("{chain}", chainName) };
}

/**
 * May `address` on `chain` be used as the destination of a move? No network. `chain` is the planner's chain id: a
 * quantum-kit EVM id ("ethereum", "bsc", ...) or a numeric chain id, "solana" (mainnet) or "solana-devnet" etc., or
 * "starknet".
 */
export function guardDestination(family: Exclude<Family, "bitcoin">, chain: string, address: string, kind: DestinationKind = DEFAULT_KIND[family]): GuardVerdict {
  if (family === "evm") {
    const c = evmEntry(chain);
    if (!c) return verdict("UNKNOWN_CHAIN", chain);
    if (!isEvmAddress(address)) return verdict("BAD_ADDRESS", c.name);
    if (kind === "address") return verdict("PLAIN_ADDRESS", c.name);
    if (kind !== "leaf-vault") return verdict("WRONG_KIND", c.name);
    return verdict(c.vault ? "VAULT_CHAIN_OPEN" : "NO_VAULT_FACTORY", c.name);
  }
  if (family === "solana") {
    const name = SOLANA_NAMES[chain] ?? chain;
    if (!(chain in LEAF_VAULT_SOLANA_PROGRAMS)) return verdict("UNKNOWN_CHAIN", name);
    if (!isSolanaAddress(address)) return verdict("BAD_ADDRESS", name);
    if (kind === "address") return verdict("PLAIN_ADDRESS", name);
    if (kind !== "leaf-vault") return verdict("WRONG_KIND", name);
    return verdict(LEAF_VAULT_SOLANA_PROGRAMS[chain] ? "VAULT_CHAIN_OPEN" : "NO_VAULT_PROGRAM", name);
  }
  if (chain !== "starknet") return verdict("UNKNOWN_CHAIN", chain);
  if (!isStarknetAddress(address)) return verdict("BAD_ADDRESS", "Starknet");
  if (kind === "address") return verdict("PLAIN_ADDRESS", "Starknet");
  if (kind !== "leaf-account") return verdict("WRONG_KIND", "Starknet");
  return verdict("VAULT_CHAIN_OPEN", "Starknet");
}
