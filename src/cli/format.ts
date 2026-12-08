import { formatUnits } from "../core/hex.js";
import type { Plan, Position } from "../core/types.js";

const short = (a: string) => (a.length > 20 ? `${a.slice(0, 8)}…${a.slice(-6)}` : a);
const amounts = (hs: Position["holdings"]) => hs.filter((h) => h.amount > 0n).map((h) => `${formatUnits(h.amount, h.decimals)} ${h.symbol}`).join(" + ") || "nothing";
const LABEL = { now: "NOW", soon: "SOON", check: "CHECK", none: "" } as const;

export function formatPositions(ps: readonly Position[]): string {
  if (!ps.length) return "No addresses scanned.";
  const w = Math.max(...ps.map((p) => p.chainName.length));
  return ps
    .map((p) => `${p.status.toUpperCase().padEnd(8)} ${p.chainName.padEnd(w)}  ${short(p.address).padEnd(16)}  ${amounts(p.holdings)}\n         ${p.reason}`)
    .join("\n");
}

export function formatPlan(plan: Plan, files?: Record<number, string>): string {
  const out: string[] = [];
  if (!plan.steps.length) out.push("Nothing to move.");
  for (const s of plan.steps) {
    out.push(`${String(s.order).padStart(2)}. ${LABEL[s.priority].padEnd(5)} ${s.chainName}: ${short(s.from)} -> ${s.to ? short(s.to) : "(no destination)"}   ${amounts(s.holdings)}`);
    out.push(`      ${s.why}`);
    for (const n of s.notes) out.push(`      - ${n}`);
    if (s.unsigned?.kind === "too-small") out.push(`      ! ${s.unsigned.reason}`);
    else if (s.unsigned) {
      const n = s.unsigned.kind === "solana-legacy-batch" ? ` (${s.unsigned.transactions.length} transactions, sign them in order)` : "";
      out.push(`      unsigned ${s.unsigned.kind}${n}${files?.[s.order] ? `: ${files[s.order]}` : " (see --json or --out)"}`);
    }
  }
  if (plan.skipped.length) {
    out.push("", "Nothing to do:");
    for (const k of plan.skipped) out.push(`  ${k.chain}: ${short(k.address)} (${k.reason})`);
  }
  if (plan.warnings.length) {
    out.push("", "Warnings:");
    for (const w of plan.warnings) out.push(`  - ${w}`);
  }
  out.push("", "Nothing was signed or sent. Check every transaction in your own wallet before you sign it.");
  return out.join("\n");
}

/** Bigints as decimal strings, for JSON. */
export const toJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
