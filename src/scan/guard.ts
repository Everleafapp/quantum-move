/**
 * The live destination check: quantum-kit's `checkDestination` reads each destination chain (factory code, vault
 * status, nonce, Starknet signer) once per family and chain, and downgrades any step it refuses: no destination, no
 * transaction. A chain that does not answer is a refusal, never a pass.
 */
import { checkDestination, type GuardOptions } from "@everleaf/quantum-kit/guard";
import type { Plan } from "../core/types.js";

export interface LiveGuardOptions extends GuardOptions {
  /** EVM: the vault's first root and salt, to prove an undeployed vault address. */
  firstRoot?: string;
  salt?: string;
}

export async function checkPlanDestinations(plan: Plan, kinds: Partial<Record<"evm" | "solana" | "starknet", "leaf-vault" | "leaf-account" | "address">> = {}, o: LiveGuardOptions = {}): Promise<Plan> {
  const todo = plan.steps.filter((s) => s.to && s.family !== "bitcoin" && s.guard && s.guard.level !== "refuse");
  const cache = new Map<string, ReturnType<typeof checkDestination>>();
  await Promise.all(
    todo.map(async (s) => {
      const family = s.family as "evm" | "solana" | "starknet";
      const key = `${family}|${s.chain}|${s.to}`;
      if (!cache.has(key)) {
        cache.set(key, checkDestination({ family, chain: s.chain, address: s.to!, kind: kinds[family], ...(family === "evm" && o.firstRoot && o.salt ? { firstRoot: o.firstRoot, salt: o.salt } : {}) }, o));
      }
      const r = await cache.get(key)!;
      const before = s.guard!;
      s.guard = { level: r.level, code: r.code, message: r.message, source: "live" };
      s.notes = s.notes.filter((n) => !n.startsWith(`${before.code}: `));
      if (r.level === "refuse") {
        if (!plan.refused.some((x) => x.family === s.family && x.chain === s.chain)) {
          plan.refused.push({ family: s.family, chain: s.chain, to: s.to!, code: r.code, message: r.message });
          plan.warnings.push(`Refused ${s.to} on ${s.chain} (${r.code}): ${r.message}`);
        }
        s.notes.push(`Destination refused (${r.code}): ${r.message}`);
        s.to = null;
        s.action = "none";
        delete s.unsigned;
      } else if (r.level === "warn") {
        s.notes.push(`${r.code}: ${r.message}`);
      }
    }),
  );
  return plan;
}
