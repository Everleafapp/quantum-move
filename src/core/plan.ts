/**
 * The move planner: from what the scanners found to an ordered list of moves. Pure and browser-safe.
 *
 * Order:
 *   1. "now"   exposed keys that hold something, largest known USD value first (unpriced ones after, in the order
 *              given). These keys are already readable on-chain.
 *   2. "soon"  hidden keys that hold something. Their key shows on the first send, so they move in ONE transaction
 *              that empties them.
 *   3. "check" contracts: no key of their own; check who controls them.
 * Vaults and empty addresses are listed as skipped.
 *
 * Nothing here signs or sends. Each step names the destination and, once a builder has run, carries an unsigned
 * payload for the user's own wallet.
 */
import type { Destinations, Family, MoveStep, Plan, Position, Priority, StepGuard } from "./types.js";
import { isEvmAddress, isSolanaAddress, isStarknetAddress, normalizeStarknet } from "./detect.js";
import { guardDestination } from "./guard.js";

const FAMILY_ORDER: Family[] = ["bitcoin", "evm", "solana", "starknet"];
const RANK: Record<string, number> = { exposed: 0, hidden: 1, contract: 2 };
const PRIORITY: Record<string, Priority> = { exposed: "now", hidden: "soon", contract: "check" };

const SAFE_PLACE: Record<Family, string> = {
  evm: "a Leaf Vault (hash-based one-time keys) on a chain where its factory is deployed",
  solana: "a wallet of your own and --dest-kind solana=address (the Solana Leaf Vault is not deployed on any cluster yet, so a vault address is refused; a Solana address is still an ed25519 key)",
  bitcoin: "fresh never-used addresses from your own wallet (BIP-360 addresses once that is active on Bitcoin)",
  starknet: "a Starknet leaf account (hash-based signer)",
};
const FLAG: Record<Family, string> = { evm: "--to-evm", solana: "--to-solana", bitcoin: "--to-bitcoin", starknet: "--to-starknet" };

function held(p: Position): boolean {
  return p.holdings.some((h) => h.amount > 0n);
}

function usd(p: Position): number | null {
  const vals = p.holdings.map((h) => h.valueUsd).filter((v): v is number => typeof v === "number");
  return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
}

function destinationFor(p: Position, d: Destinations, warnings: string[]): string | null {
  switch (p.family) {
    case "evm": {
      if (!d.evm) return null;
      if (!isEvmAddress(d.evm)) return warnings.push(`EVM destination ${d.evm} is not an 0x address.`), null;
      return d.evm.toLowerCase() === p.address.toLowerCase() ? null : d.evm;
    }
    case "solana": {
      if (!d.solana) return null;
      if (!isSolanaAddress(d.solana)) return warnings.push(`Solana destination ${d.solana} is not a Solana address.`), null;
      return d.solana === p.address ? null : d.solana;
    }
    case "starknet": {
      if (!d.starknet) return null;
      if (!isStarknetAddress(d.starknet)) return warnings.push(`Starknet destination ${d.starknet} is not a Starknet address.`), null;
      const to = normalizeStarknet(d.starknet);
      return to === normalizeStarknet(p.address) ? null : to;
    }
    case "bitcoin": {
      const list = (d.bitcoin ?? []).filter((a) => a !== p.address);
      return list.length ? list.join(", ") : null;
    }
  }
}

/** The static guard for a step's destination; Bitcoin destinations are the user's own fresh addresses (no guard). */
function guardFor(p: Position, to: string, d: Destinations): StepGuard | undefined {
  if (p.family === "bitcoin") return undefined;
  const v = guardDestination(p.family, p.chain, to, d.kinds?.[p.family]);
  return { level: v.level, code: v.code, message: v.message, source: "static" };
}

function why(p: Position): string {
  if (p.status === "exposed") return `${p.reason} Move it before anything else.`;
  if (p.status === "hidden") {
    return p.family === "starknet"
      ? `${p.reason} Deploying the account reveals its key, so deploy and move out in one go, straight to the safe place.`
      : `${p.reason} The first send reveals the key, so move everything in that one transaction.`;
  }
  return `${p.reason} It has no key of its own: check who can control it (owner, admin or upgrade keys) and whether their keys are exposed.`;
}

/** What the plan says about a Solana address's tokens. */
function solanaNotes(p: Position): string[] {
  const tokens = p.holdings.filter((h) => h.solanaToken && h.amount > 0n);
  if (!tokens.length) return ["This moves SOL. No SPL Token or Token-2022 balances were found here (or the scan skipped them)."];
  const movable = tokens.filter((h) => h.solanaToken!.movable);
  const notes = [
    `Token accounts first (${movable.length} of ${tokens.length} can be moved), then SOL, so the fees are paid before the SOL leaves. Sign the transactions in order.`,
  ];
  for (const h of tokens) {
    const t = h.solanaToken!;
    for (const w of t.warnings) {
      if (w.level === "info") continue;
      notes.push(`${w.level === "block" ? "Not moved" : "Note"}: ${h.symbol} (${t.account}): ${w.message}`);
    }
  }
  return notes;
}

export interface PlanOptions {
  now?: number;
  /** EVM addresses that are your own Safe multisigs: their "check" steps get a destination and a Safe batch. */
  safes?: readonly string[];
}

export function planMoves(positions: readonly Position[], destinations: Destinations = {}, o: PlanOptions = {}): Plan {
  const warnings: string[] = [];
  const skipped: Plan["skipped"] = [];
  const todo: { p: Position; i: number }[] = [];
  positions.forEach((p, i) => {
    if (p.status === "unread") {
      warnings.push(`${p.chainName} did not answer for ${p.address}; it is not in this plan. Run it again later.`);
      return;
    }
    if (p.status === "vault") return void skipped.push({ address: p.address, chain: p.chain, status: p.status, reason: "Already behind hash-based keys." });
    if (p.status === "empty" || (p.status !== "contract" && !held(p))) {
      return void skipped.push({ address: p.address, chain: p.chain, status: "empty", reason: "Nothing held here." });
    }
    todo.push({ p, i });
  });

  todo.sort((a, b) => {
    const r = RANK[a.p.status] - RANK[b.p.status];
    if (r) return r;
    const ua = usd(a.p);
    const ub = usd(b.p);
    if (ua != null || ub != null) {
      if (ua == null) return 1;
      if (ub == null) return -1;
      if (ub !== ua) return ub - ua;
    }
    const f = FAMILY_ORDER.indexOf(a.p.family) - FAMILY_ORDER.indexOf(b.p.family);
    return f || a.i - b.i;
  });

  const missing = new Set<Family>();
  const refused: Plan["refused"] = [];
  const safes = new Set((o.safes ?? []).map((a) => a.toLowerCase()));
  const steps: MoveStep[] = todo.map(({ p }, n) => {
    const viaSafe = p.status === "contract" && p.family === "evm" && safes.has(p.address.toLowerCase());
    const contract = p.status === "contract" && !viaSafe;
    const wanted = contract ? null : destinationFor(p, destinations, warnings);
    const guard = wanted ? guardFor(p, wanted, destinations) : undefined;
    const to = guard?.level === "refuse" ? null : wanted;
    const notes: string[] = [];
    if (guard?.level === "refuse") {
      notes.push(`Destination refused (${guard.code}): ${guard.message}`);
      if (!refused.some((r) => r.family === p.family && r.chain === p.chain)) refused.push({ family: p.family, chain: p.chain, to: wanted!, code: guard.code, message: guard.message });
    } else if (guard?.level === "warn") {
      notes.push(`${guard.code}: ${guard.message}`);
    }
    if (!contract && !to && !guard) {
      missing.add(p.family);
      notes.push(`No destination yet: add ${FLAG[p.family]} with ${SAFE_PLACE[p.family]}.`);
    }
    if (viaSafe) notes.push("Your Safe: import the Transaction Builder file in the Safe app; its owners review and sign it there.");
    if (!contract && p.family === "evm") notes.push("This moves the native coin. Move tokens (ERC-20, NFTs) from the same address too, in the same session.");
    if (!contract && p.family === "solana") notes.push(...solanaNotes(p));
    if (!contract && p.family === "starknet") notes.push("A little STRK stays behind to pay the fee.");
    return {
      order: n + 1,
      priority: PRIORITY[p.status],
      family: p.family,
      chain: p.chain,
      chainName: p.chainName,
      from: p.address,
      to,
      holdings: p.holdings.filter((h) => h.amount > 0n),
      why: viaSafe ? `${p.reason} You named it as your Safe: its owners' keys control it, so move its balance with a Safe transaction they sign, and check whether those owner keys are exposed.` : why(p),
      action: contract ? "manual" : to ? "sign" : "none",
      notes,
      ...(viaSafe ? { viaSafe: true } : {}),
      ...(guard ? { guard } : {}),
    };
  });
  for (const f of missing) warnings.push(`No ${f} destination given (${FLAG[f]}): those steps have no transaction yet.`);
  for (const r of refused) warnings.push(`Refused ${r.to} on ${r.chain} (${r.code}): ${r.message}`);
  return { steps, skipped, warnings, refused, createdAt: o.now ?? Date.now() };
}
