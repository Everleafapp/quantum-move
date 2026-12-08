/**
 * The shapes the planner works on. Everything in src/core is pure and browser-safe: no Node APIs, no network, no
 * keys. The scanners (src/scan) fill these in from public chain data; the website fills them from its own API.
 */

export type Family = "evm" | "solana" | "bitcoin" | "starknet";

/**
 * - exposed: the public key is visible on-chain, so a large enough quantum computer could in principle derive the
 *   private key from it. Nobody can do that today.
 * - hidden: only a hash of the key is visible; the first send (or Starknet account deploy) reveals it.
 * - contract: no key of its own; as safe as whoever controls it.
 * - vault: already behind hash-based keys (a Leaf Vault, or a Starknet leaf account).
 * - empty: nothing held.
 * - unread: the chain did not answer.
 */
export type Status = "exposed" | "hidden" | "contract" | "vault" | "empty" | "unread";

export interface Holding {
  symbol: string;
  decimals: number;
  /** Base units (wei, lamports, satoshis, fri). */
  amount: bigint;
  /** Token contract when the asset is a token (Starknet STRK and ETH are tokens). Absent for a native coin. */
  token?: string;
  /** Optional USD value, used only to order the plan. */
  valueUsd?: number | null;
  /** Solana tokens (SPL Token or Token-2022): the source account and what the scanner found about it. */
  solanaToken?: SolanaTokenFacts;
}

export interface SolanaTokenFacts {
  program: "spl-token" | "token-2022";
  /** The source token account. */
  account: string;
  /** false when a warning blocks the move (frozen, paused, non-transferable, transfer hook, unreadable mint). */
  movable: boolean;
  warnings: { code: string; level: "block" | "warn" | "info"; message: string }[];
  /** Token-2022 transfer fee for moving the whole amount (0 if none). */
  transferFee: bigint;
  /** Wrapped SOL: the account's rent reserve; null for ordinary tokens. */
  nativeReserve: bigint | null;
  /** The source account can be closed once emptied (no withheld fees, no other close authority, not confidential). */
  closable: boolean;
  /** Bytes a new destination account for this mint takes (for its rent). */
  newAccountSize?: number;
  /** New destination accounts for this mint start frozen (Token-2022 default account state). */
  newAccountsFrozen?: boolean;
}

export interface Position {
  family: Family;
  address: string;
  /** Chain id in this tool: an EVM chain id from quantum-kit ("ethereum", "base", ...), "solana", "bitcoin", "starknet". */
  chain: string;
  chainName: string;
  status: Status;
  /** One plain sentence. */
  reason: string;
  holdings: Holding[];
  /** EVM: numeric chain id and the account nonce. Starknet: the account nonce. */
  chainId?: number;
  nonce?: number;
  /** Bitcoin address type, or Starknet "account" / "undeployed". */
  addressType?: string;
}

/** Where things should go. Each one should be a place whose keys rest on hashes, or at least have never signed. */
export interface Destinations {
  /** A Leaf Vault address (one address works on every EVM chain it is deployed on). */
  evm?: string;
  /** A Leaf Vault on Solana. */
  solana?: string;
  /** Fresh, never-used Bitcoin addresses from your own wallet (BIP-360 addresses once that soft fork is active). */
  bitcoin?: string[];
  /** A Starknet leaf account (hash-based signer). */
  starknet?: string;
  /**
   * What each destination is. Default: a Leaf Vault for EVM and Solana, a leaf account for Starknet. "address" means an
   * ordinary wallet address of your own: allowed, with a warning that it is not hash-based. A Leaf Vault is refused
   * on chains without the factory (EVM) or program (Solana).
   */
  kinds?: Partial<Record<"evm" | "solana" | "starknet", "leaf-vault" | "leaf-account" | "address">>;
}

/** The destination guard's verdict for a step (see src/core/guard.ts). */
export interface StepGuard {
  level: "ok" | "warn" | "refuse";
  /** A quantum-kit guard code, for example NO_VAULT_FACTORY. */
  code: string;
  message: string;
  /** "static" (no network) or "live" (read from the chain). */
  source: "static" | "live";
}

export type Priority = "now" | "soon" | "check" | "none";

export interface MoveStep {
  /** 1-based position in the plan. */
  order: number;
  priority: Priority;
  family: Family;
  chain: string;
  chainName: string;
  from: string;
  /** null when no destination was given for this family. */
  to: string | null;
  holdings: Holding[];
  /** Why this step is where it is, in plain words. */
  why: string;
  /** What the user does: sign the unsigned payload in their wallet, or a manual check. */
  action: "sign" | "manual" | "none";
  /** The source is a Safe you named (PlanOptions.safes): the payload is a Transaction Builder batch for its owners. */
  viaSafe?: boolean;
  /** Notes for this step (fee reserve, token transfers to do by hand, ...). */
  notes: string[];
  /** The destination guard's verdict, when a destination was given. A refused step has no destination. */
  guard?: StepGuard;
  /** Filled in by a builder once chain data (fees, nonce, blockhash, UTXOs) is known. Never signed. */
  unsigned?: UnsignedPayload;
}

export type UnsignedPayload =
  | { kind: "evm-eip1559"; request: Record<string, string>; unsignedSerialized: string }
  | { kind: "solana-legacy"; transaction: string; message: string; recentBlockhash: string }
  | {
      kind: "solana-legacy-batch";
      /** Sign and send in this order: token moves first, the SOL move last. */
      transactions: { transaction: string; message: string; purpose: string; bytes: number }[];
      recentBlockhash: string;
    }
  | { kind: "starknet-calls"; calls: { contractAddress: string; entrypoint: string; calldata: string[] }[] }
  | { kind: "bitcoin-psbt"; psbts: string[] }
  | { kind: "safe-tx-builder"; batch: import("./safe.js").SafeBatchFile }
  | { kind: "too-small"; reason: string };

export interface Plan {
  steps: MoveStep[];
  /** Positions that need nothing (empty, already in a vault). */
  skipped: { address: string; chain: string; status: Status; reason: string }[];
  warnings: string[];
  /** Destinations the guard refused, one entry per family and chain. */
  refused: { family: Family; chain: string; to: string; code: string; message: string }[];
  createdAt: number;
}
