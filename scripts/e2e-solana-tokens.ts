/**
 * End-to-end token moves on a local validator (never a public cluster):
 *   1. make SPL Token and Token-2022 mints and accounts with the spl-token CLI: plain tokens, a non-associated account,
 *      wrapped SOL, a transfer fee, a permanent delegate, confidential transfers allowed, a delegate approval, and the
 *      blocked cases (non-transferable, transfer hook, paused, frozen account, new accounts frozen by default);
 *   2. scan the owner with quantum-kit, plan with quantum-move, build the unsigned transactions;
 *   3. sign them locally with the throwaway owner key, send them in order;
 *   4. check every balance afterwards.
 *
 *   node build/scripts/e2e-solana-tokens.js <rpc-url> <work-dir> [fixtures-out.json]
 *
 * The work dir holds throwaway keys made for this run (scripts/e2e-solana-tokens-local.sh makes and deletes it).
 */
import { execFileSync } from "node:child_process";
import { createPrivateKey, sign as edSign } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { base64 } from "@scure/base";
import { scanSolana } from "@everleaf/quantum-kit/exposure";
import { planMoves } from "../src/core/plan.js";
import { associatedTokenAddress, TOKEN_PROGRAM, TOKEN_2022_PROGRAM } from "../src/core/solana-token.js";
import { buildUnsigned } from "../src/scan/build.js";
import { solanaPositions } from "../src/scan/evm-solana.js";

const [RPC, WORK, FIXTURES] = process.argv.slice(2);
if (!RPC || !WORK) throw new Error("usage: e2e-solana-tokens.js <rpc-url> <work-dir> [fixtures-out.json]");
const CFG = `${WORK}/config.yml`;
const OWNER_FILE = `${WORK}/owner.json`;
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

function cli(args: string[]): any {
  const out = execFileSync("spl-token", ["--config", CFG, "--output", "json", ...args], { encoding: "utf8" });
  try {
    return JSON.parse(out);
  } catch {
    return out;
  }
}
const pubkeyOf = (file: string) => execFileSync("solana-keygen", ["pubkey", file], { encoding: "utf8" }).trim();

async function rpc<T = any>(method: string, params: unknown[]): Promise<T> {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j: any = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}

function mint(opts: string[], program2022 = false): string {
  const r = cli([...(program2022 ? ["--program-2022"] : []), "create-token", ...opts]);
  return r.commandOutput?.address ?? r.address;
}

async function account(address: string): Promise<{ data: Uint8Array; owner: string; lamports: number } | null> {
  const r = await rpc("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
  return r.value ? { data: base64.decode(r.value.data[0]), owner: r.value.owner, lamports: r.value.lamports } : null;
}
const amountOf = (d: Uint8Array) => new DataView(d.buffer, d.byteOffset).getBigUint64(64, true);

async function main() {
  const owner = pubkeyOf(OWNER_FILE);
  const dest = pubkeyOf(`${WORK}/dest.json`);
  const hook = pubkeyOf(`${WORK}/hook.json`);
  const delegate = pubkeyOf(`${WORK}/delegate.json`);
  say(`owner ${owner} (throwaway), destination ${dest} (throwaway)`);

  // 1. Mints and accounts.
  const A = mint(["--decimals", "6"]);
  cli(["create-account", A]);
  cli(["mint", A, "1000"]);
  const B = mint(["--decimals", "0"]);
  cli(["create-account", B, `${WORK}/aux.json`]);
  const aux = pubkeyOf(`${WORK}/aux.json`);
  cli(["mint", B, "5", aux]);
  cli(["wrap", "0.5"]);
  const C = mint(["--decimals", "2"], true);
  cli(["create-account", C]);
  cli(["mint", C, "100"]);
  const D = mint(["--decimals", "0", "--transfer-fee-basis-points", "100", "--transfer-fee-maximum-fee", "5000"], true);
  cli(["create-account", D]);
  cli(["mint", D, "1000000"]);
  const E = mint(["--decimals", "0", "--enable-permanent-delegate"], true);
  cli(["create-account", E]);
  cli(["mint", E, "10"]);
  const F = mint(["--decimals", "0", "--enable-non-transferable"], true);
  cli(["create-account", F]);
  cli(["mint", F, "1"]);
  const G = mint(["--decimals", "0", "--transfer-hook", hook], true);
  cli(["create-account", G]);
  cli(["mint", G, "3"]);
  const H = mint(["--decimals", "0", "--enable-confidential-transfers", "auto"], true);
  cli(["create-account", H]);
  cli(["mint", H, "7"]);
  const I = mint(["--decimals", "0", "--enable-pause"], true);
  cli(["create-account", I]);
  cli(["mint", I, "4"]);
  cli(["pause", I]);
  const J = mint(["--decimals", "0", "--enable-freeze"]);
  cli(["create-account", J]);
  cli(["mint", J, "9"]);
  cli(["freeze", associatedTokenAddress(owner, J, TOKEN_PROGRAM)]);
  const K = mint(["--decimals", "0", "--enable-freeze", "--default-account-state", "frozen"], true);
  cli(["create-account", K]);
  cli(["thaw", associatedTokenAddress(owner, K, TOKEN_2022_PROGRAM)]);
  cli(["mint", K, "6"]);
  const L = mint(["--decimals", "0"]);
  cli(["create-account", L]);
  cli(["mint", L, "8"]);
  cli(["approve", associatedTokenAddress(owner, L, TOKEN_PROGRAM), "2", delegate]);
  const names: Record<string, string> = { [A]: "A classic", [B]: "B classic, non-associated account", [C]: "C Token-2022 plain", [D]: "D transfer fee", [E]: "E permanent delegate", [F]: "F non-transferable", [G]: "G transfer hook", [H]: "H confidential transfers allowed", [I]: "I paused", [J]: "J frozen account", [K]: "K new accounts frozen", [L]: "L delegate approved" };

  // Fixtures for quantum-kit's parser tests: raw mint and account bytes as the programs wrote them.
  const scan = await scanSolana(owner, { rpcs: [RPC] });
  const tokens = scan.chains[0].tokens ?? [];
  if (FIXTURES) {
    const fx: any = { note: "Raw account data written by the SPL Token and Token-2022 programs on a local validator (scripts/e2e-solana-tokens-local.sh in Everleafapp/quantum-move). Throwaway keys.", mints: {}, accounts: [] };
    for (const t of tokens) {
      const mAcc = await account(t.mint);
      fx.mints[t.mint] = { name: names[t.mint] ?? "wrapped SOL", owner: mAcc!.owner, data: base64.encode(mAcc!.data) };
      const a = await account(t.account);
      fx.accounts.push({ address: t.account, owner: a!.owner, data: base64.encode(a!.data), expect: { movable: t.movable, warnings: t.warnings.map((w) => w.code), extensions: t.extensions } });
    }
    writeFileSync(FIXTURES, JSON.stringify(fx, null, 2) + "\n");
    say(`fixtures: ${tokens.length} accounts written`);
  }
  for (const t of tokens) say(`scan: ${names[t.mint] ?? "wrapped SOL"}: ${t.amount} ${t.movable ? "movable" : "BLOCKED"} [${t.warnings.map((w) => w.code).join(", ")}]`);

  // 2. Plan and build.
  const positions = await solanaPositions(owner, { rpcs: [RPC] });
  const plan = planMoves(positions, { solana: dest, kinds: { solana: "address" } });
  await buildUnsigned(plan, { solanaRpcs: [RPC] });
  const step = plan.steps[0];
  for (const n of step.notes) say(`note: ${n}`);
  if (step.unsigned?.kind !== "solana-legacy-batch") throw new Error(`expected a batch, got ${JSON.stringify(step.unsigned)}`);
  const before = await rpc("getBalance", [dest, { commitment: "confirmed" }]);

  // 3. Sign locally and send in order.
  const secret = Uint8Array.from(JSON.parse(readFileSync(OWNER_FILE, "utf8")) as number[]);
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(secret.subarray(0, 32))]), format: "der", type: "pkcs8" });
  for (const [i, t] of step.unsigned.transactions.entries()) {
    const wire = base64.decode(t.transaction);
    const msg = base64.decode(t.message);
    wire.set(new Uint8Array(edSign(null, msg, key)), 1);
    const sig: string = await rpc("sendTransaction", [base64.encode(wire), { encoding: "base64", preflightCommitment: "confirmed" }]);
    for (let n = 0; ; n++) {
      const st = (await rpc("getSignatureStatuses", [[sig]])).value[0];
      if (st?.confirmationStatus === "confirmed" || st?.confirmationStatus === "finalized") {
        if (st.err) throw new Error(`tx ${i + 1} failed: ${JSON.stringify(st.err)}`);
        break;
      }
      if (n > 60) throw new Error(`tx ${i + 1} not confirmed`);
      await new Promise((r) => setTimeout(r, 500));
    }
    say(`sent ${i + 1}/${step.unsigned.transactions.length} (${t.bytes} bytes): ${t.purpose}`);
  }

  // 4. Check.
  const checks: [string, boolean][] = [];
  const destBal = async (m: string, prog: string) => {
    const a = await account(associatedTokenAddress(dest, m, prog));
    return a ? amountOf(a.data) : null;
  };
  checks.push(["A arrived", (await destBal(A, TOKEN_PROGRAM)) === 1_000_000_000n]);
  checks.push(["B arrived from a non-associated account", (await destBal(B, TOKEN_PROGRAM)) === 5n]);
  checks.push(["C arrived", (await destBal(C, TOKEN_2022_PROGRAM)) === 10_000n]);
  checks.push(["D arrived minus the 5,000 fee", (await destBal(D, TOKEN_2022_PROGRAM)) === 995_000n]);
  checks.push(["E arrived", (await destBal(E, TOKEN_2022_PROGRAM)) === 10n]);
  checks.push(["H arrived", (await destBal(H, TOKEN_2022_PROGRAM)) === 7n]);
  checks.push(["L arrived", (await destBal(L, TOKEN_PROGRAM)) === 8n]);
  for (const [m, prog, n] of [[F, TOKEN_2022_PROGRAM, 1n], [G, TOKEN_2022_PROGRAM, 3n], [I, TOKEN_2022_PROGRAM, 4n], [J, TOKEN_PROGRAM, 9n], [K, TOKEN_2022_PROGRAM, 6n]] as const) {
    const src = await account(associatedTokenAddress(owner, m, prog));
    checks.push([`${names[m]} stayed with the owner`, src !== null && amountOf(src.data) === n && (await destBal(m, prog)) === null]);
  }
  for (const [m, prog] of [[A, TOKEN_PROGRAM], [C, TOKEN_2022_PROGRAM], [D, TOKEN_2022_PROGRAM], [L, TOKEN_PROGRAM]] as const) {
    checks.push([`${names[m]} source account closed`, (await account(associatedTokenAddress(owner, m, prog))) === null]);
  }
  checks.push(["B non-associated source account closed", (await account(aux)) === null]);
  const ownerAfter = await rpc("getBalance", [owner, { commitment: "confirmed" }]);
  const destAfter = await rpc("getBalance", [dest, { commitment: "confirmed" }]);
  checks.push(["owner's SOL fully moved (0 left)", ownerAfter.value === 0]);
  checks.push(["destination received SOL (wrapped SOL, rents, the sweep)", destAfter.value > before.value + 500_000_000]);
  for (const [c, ok] of checks) say(`${ok ? "PASS" : "FAIL"} ${c}`);
  writeFileSync(`${WORK}/e2e.log`, log.join("\n") + "\n");
  if (checks.some(([, ok]) => !ok)) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
