import { parseArgs } from "node:util";
import { planMoves } from "../core/plan.js";
import type { Destinations } from "../core/types.js";
import { bitcoinPsbts } from "../scan/bitcoin.js";
import { buildUnsigned } from "../scan/build.js";
import { scanAll } from "../scan/index.js";
import { checkPlanDestinations } from "../scan/guard.js";
import { formatPlan, formatPositions, toJson } from "./format.js";

export interface Io {
  out(s: string): void;
  err(s: string): void;
  /** Writes a file that must not exist yet. */
  writeNew?(path: string, data: string): void;
  mkdir?(path: string): void;
  exists?(path: string): boolean;
}

export class UsageError extends Error {}

export const HELP = `quantum-move: find exposed keys and plan the moves to safe places, as unsigned transactions.

Usage:
  quantum-move scan <address...> [--json]
  quantum-move plan <address...> [destinations] [options]

Addresses: EVM (0x + 40 hex, read on every EVM chain), Solana, Bitcoin, Starknet (0x + up to 64 hex,
or starknet:0x...). Never a private key, seed or recovery phrase: those are refused and never sent.

Destinations (where funds should go):
  --to-evm <0x...>         a Leaf Vault (only on chains where its factory is deployed; refused elsewhere)
  --to-solana <address>    a Leaf Vault on Solana (refused: the program is not deployed on any cluster yet)
  --to-bitcoin <address>   a fresh, never-used address from your own wallet (repeat for several)
  --to-starknet <0x...>    a Starknet leaf account
  --dest-kind f=kind       what a destination is: evm=address, solana=address or starknet=address for an ordinary
                           wallet of your own (allowed, with a warning: not hash-based)
  --vault-root <hex>       with --vault-salt: prove that --to-evm is your undeployed vault's address
  --vault-salt <hex>
  --safe <0x...>           this scanned EVM address is your Safe: build a Transaction Builder file for its owners
                           (repeat for several)

Every destination is checked before anything is built: a Leaf Vault on a chain without the vault factory or
program, another contract, or an address that has already sent is refused with a code (NO_VAULT_FACTORY, ...).

Options:
  --btc-fee-rate <n|preset> sat/vB, or fastest, halfHour, hour, economy, minimum (default halfHour)
  --strk-reserve <strk>     STRK left on Starknet for the fee (default 1)
  --safe-class <hash>       a Starknet class hash to count as safe (repeat)
  --btc-network <name>      mainnet (default), testnet, testnet4, signet, regtest
  --no-build                plan only, without fetching fees and building unsigned transactions
  --out <dir>               write plan.json and one file per step into a new directory
  --json                    machine-readable output

Nothing is signed or broadcast. Sign each step in your own wallet, after checking it.`;

function strk(v: string | undefined): bigint | undefined {
  if (v === undefined) return undefined;
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(v);
  if (!m) throw new UsageError("--strk-reserve must be a number of STRK");
  return BigInt(m[1]) * 10n ** 18n + BigInt((m[2] ?? "").padEnd(18, "0"));
}

export async function main(argv: string[], io: Io): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") return io.out(HELP), 0;
  if (cmd !== "scan" && cmd !== "plan") throw new UsageError(`unknown command: ${cmd.slice(0, 40)}`);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      "to-evm": { type: "string" },
      "to-solana": { type: "string" },
      "to-bitcoin": { type: "string", multiple: true },
      "to-starknet": { type: "string" },
      "btc-fee-rate": { type: "string", default: "halfHour" },
      "btc-network": { type: "string", default: "mainnet" },
      "strk-reserve": { type: "string" },
      "safe-class": { type: "string", multiple: true },
      "dest-kind": { type: "string", multiple: true },
      "vault-root": { type: "string" },
      "vault-salt": { type: "string" },
      safe: { type: "string", multiple: true },
      "no-build": { type: "boolean", default: false },
      out: { type: "string" },
      json: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return io.out(HELP), 0;
  if (!positionals.length) throw new UsageError("give at least one address");
  if (values.out && io.exists?.(values.out)) throw new UsageError(`${values.out} already exists: choose a new directory`);

  const scan = await scanAll(positionals, { bitcoin: { network: values["btc-network"] }, starknet: { safeClassHashes: values["safe-class"] } });
  for (const u of scan.unknown) io.err(`skipped, not a known address: ${u}`);
  if (cmd === "scan") {
    io.out(values.json ? toJson(scan.positions) : formatPositions(scan.positions));
    return 0;
  }

  const kinds: NonNullable<Destinations["kinds"]> = {};
  for (const k of values["dest-kind"] ?? []) {
    const m = /^(evm|solana|starknet)=(address|leaf-vault|leaf-account)$/.exec(k);
    if (!m) throw new UsageError(`--dest-kind wants evm|solana|starknet=address|leaf-vault|leaf-account, got ${k.slice(0, 40)}`);
    kinds[m[1] as "evm"] = m[2] as "address";
  }
  if (!!values["vault-root"] !== !!values["vault-salt"]) throw new UsageError("--vault-root and --vault-salt go together");
  for (const a of values.safe ?? []) if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new UsageError(`--safe wants an 0x address, got ${a.slice(0, 44)}`);
  const dest: Destinations = { evm: values["to-evm"], solana: values["to-solana"], bitcoin: values["to-bitcoin"], starknet: values["to-starknet"], kinds };
  const plan = planMoves(scan.positions, dest, { safes: values.safe });
  await checkPlanDestinations(plan, kinds, { firstRoot: values["vault-root"], salt: values["vault-salt"] });
  if (!values["no-build"]) {
    await buildUnsigned(plan, { strkReserve: strk(values["strk-reserve"]) });
    const btcSteps = plan.steps.filter((s) => s.family === "bitcoin" && s.priority === "now" && s.to);
    if (btcSteps.length && scan.bitcoinReport) {
      try {
        const p = await bitcoinPsbts(scan.bitcoinReport, dest.bitcoin ?? [], values["btc-fee-rate"]!, { network: values["btc-network"] });
        if (p) {
          btcSteps[0].unsigned = { kind: "bitcoin-psbt", psbts: p.psbts.map((x) => x.psbt) };
          btcSteps[0].notes.push(`One PSBT sweeps the exposed coins of every Bitcoin address above, at ${p.feeRate} sat/vB (${p.feeSource}); fee ${p.totals.fee} sats.`);
          for (const s of btcSteps.slice(1)) s.notes.push(`Included in the PSBT of step ${btcSteps[0].order}.`);
          plan.warnings.push(...p.warnings);
        }
      } catch (e) {
        plan.warnings.push(`Bitcoin PSBT not built: ${(e as Error)?.message ?? e}`);
      }
    }
  }

  let files: Record<number, string> | undefined;
  if (values.out) {
    if (!io.writeNew || !io.mkdir) throw new UsageError("writing files is not available here");
    io.mkdir(values.out);
    files = {};
    for (const s of plan.steps) {
      if (!s.unsigned || s.unsigned.kind === "too-small") continue;
      const u = s.unsigned;
      const name = `${String(s.order).padStart(2, "0")}-${s.chain}${u.kind === "safe-tx-builder" ? "-safe-tx-builder" : ""}.${u.kind === "bitcoin-psbt" ? "psbt" : "json"}`;
      io.writeNew(`${values.out}/${name}`, u.kind === "bitcoin-psbt" ? u.psbts.join("\n") + "\n" : u.kind === "safe-tx-builder" ? JSON.stringify(u.batch, null, 2) + "\n" : toJson(u) + "\n");
      files[s.order] = `${values.out}/${name}`;
    }
    io.writeNew(`${values.out}/plan.json`, toJson(plan) + "\n");
  }
  io.out(values.json ? toJson(plan) : formatPlan(plan, files));
  return 0;
}
