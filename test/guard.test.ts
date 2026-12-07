/** Destination guard: refusal per chain in the planner, parity with quantum-kit, and the live check on a plan. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDestinationStatic, GUARD_MESSAGES } from "@everleaf/quantum-kit/guard";
import { EVM_CHAINS } from "@everleaf/quantum-kit/exposure";
import { planMoves } from "../src/core/plan.js";
import { guardDestination, LEAF_VAULT_EVM_CHAINS, NO_VAULT_EVM_CHAINS, STATIC_GUARD_MESSAGES } from "../src/core/guard.js";
import { checkPlanDestinations } from "../src/scan/guard.js";
import type { Position } from "../src/core/types.js";

const FROM = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const VAULT = "0x" + "ab".repeat(20);
const SOL_FROM = "vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg";
const SOL_TO = "11111111111111111111111111111112";
const SN_FROM = "0x065c41a6e8f298670e8406d4f717a76ea08cb5c3d2c017232dc03b3e18c9c4db";
const SN_TO = "0x0" + "1".repeat(63);

const pos = (p: Partial<Position> & Pick<Position, "family" | "chain">): Position => ({
  address: FROM,
  chainName: p.chain,
  status: "exposed",
  reason: "r.",
  holdings: [{ symbol: "X", decimals: 18, amount: 10n ** 18n }],
  ...p,
});

test("Ethereum mainnet: a Leaf Vault destination is refused, no transaction", () => {
  const plan = planMoves([pos({ family: "evm", chain: "ethereum" })], { evm: VAULT });
  const s = plan.steps[0];
  assert.equal(s.to, null);
  assert.equal(s.action, "none");
  assert.equal(s.guard?.code, "NO_VAULT_FACTORY");
  assert.equal(s.guard?.level, "refuse");
  assert.ok(s.notes.some((n) => n.includes("belongs to nobody")));
  assert.deepEqual(plan.refused.map((r) => [r.chain, r.code]), [["ethereum", "NO_VAULT_FACTORY"]]);
  assert.ok(plan.warnings.some((w) => w.includes("NO_VAULT_FACTORY")));
});

test("Solana mainnet: a Leaf Vault destination is refused (program not deployed)", () => {
  const plan = planMoves([pos({ family: "solana", chain: "solana", address: SOL_FROM })], { solana: SOL_TO });
  assert.equal(plan.steps[0].to, null);
  assert.equal(plan.steps[0].guard?.code, "NO_VAULT_PROGRAM");
  assert.equal(plan.refused[0].code, "NO_VAULT_PROGRAM");
});

test("Solana: an ordinary wallet is allowed only when asked for, with a warning", () => {
  const plan = planMoves([pos({ family: "solana", chain: "solana", address: SOL_FROM })], { solana: SOL_TO, kinds: { solana: "address" } });
  assert.equal(plan.steps[0].to, SOL_TO);
  assert.equal(plan.steps[0].guard?.code, "PLAIN_ADDRESS");
  assert.equal(plan.steps[0].guard?.level, "warn");
  assert.ok(plan.steps[0].notes.some((n) => n.startsWith("PLAIN_ADDRESS")));
});

test("every factory chain passes the static check; the same vault on Ethereum in the same plan is refused", () => {
  const chains = Object.keys(LEAF_VAULT_EVM_CHAINS);
  const plan = planMoves([...chains, "ethereum"].map((chain) => pos({ family: "evm", chain })), { evm: VAULT });
  for (const s of plan.steps) {
    if (s.chain === "ethereum") assert.equal(s.guard?.code, "NO_VAULT_FACTORY");
    else {
      assert.equal(s.guard?.code, "VAULT_CHAIN_OPEN", s.chain);
      assert.equal(s.to, VAULT);
      assert.equal(s.action, "sign");
    }
  }
  assert.equal(plan.refused.length, 1);
});

test("an EVM chain the planner does not know is refused", () => {
  const plan = planMoves([pos({ family: "evm", chain: "zksync" })], { evm: VAULT });
  assert.equal(plan.steps[0].guard?.code, "UNKNOWN_CHAIN");
  assert.equal(plan.steps[0].to, null);
});

test("Starknet: a leaf account destination passes statically; the live check decides", () => {
  const plan = planMoves([pos({ family: "starknet", chain: "starknet", address: SN_FROM })], { starknet: SN_TO });
  assert.equal(plan.steps[0].guard?.code, "VAULT_CHAIN_OPEN");
  assert.ok(plan.steps[0].to);
});

test("Bitcoin destinations have no guard (they are your own fresh addresses)", () => {
  const plan = planMoves([pos({ family: "bitcoin", chain: "bitcoin", address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" })], { bitcoin: ["bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq"] });
  assert.equal(plan.steps[0].guard, undefined);
  assert.equal(plan.steps[0].action, "sign");
});

test("the browser-safe guard gives the same code and message as quantum-kit for every chain", () => {
  const evmIds = EVM_CHAINS.map((c) => c.id);
  assert.deepEqual([...Object.keys(LEAF_VAULT_EVM_CHAINS), ...Object.keys(NO_VAULT_EVM_CHAINS)].sort(), [...evmIds].sort());
  for (const c of EVM_CHAINS) {
    assert.equal(c.leafVault, c.id in LEAF_VAULT_EVM_CHAINS, c.id);
    for (const kind of ["leaf-vault", "address", "leaf-account"] as const) {
      for (const [chain, address] of [[c.id, VAULT], [String(c.chainId), VAULT], [c.id, "0x12"]] as const) {
        const a = guardDestination("evm", chain, address, kind);
        const b = checkDestinationStatic({ family: "evm", chain, address, kind });
        assert.deepEqual([a.code, a.level, a.message], [b.code, b.level, b.message], `${chain} ${kind}`);
      }
    }
  }
  for (const chain of ["solana", "solana-devnet", "solana-testnet", "solana-localnet", "solana-mars"]) {
    for (const kind of ["leaf-vault", "address"] as const) {
      const a = guardDestination("solana", chain, SOL_TO, kind);
      const b = checkDestinationStatic({ family: "solana", chain, address: SOL_TO, kind });
      assert.deepEqual([a.code, a.message], [b.code, b.message], chain);
    }
  }
  for (const kind of ["leaf-account", "address", "leaf-vault"] as const) {
    const a = guardDestination("starknet", "starknet", SN_TO, kind);
    const b = checkDestinationStatic({ family: "starknet", chain: "starknet", address: SN_TO, kind });
    assert.deepEqual([a.code, a.message], [b.code, b.message]);
  }
  for (const [k, v] of Object.entries(STATIC_GUARD_MESSAGES)) assert.equal(v, GUARD_MESSAGES[k as keyof typeof GUARD_MESSAGES], k);
});

/** A fake EVM network for the live check. */
function evmNet(s: { factory?: boolean; destCode?: string; nonce?: number; isVault?: boolean; down?: boolean }) {
  const FACTORY = "0x8a59bf08a900cc93e2df97a2ed43490f5ab96daf";
  const IMPL = "0x8b65aa7b631596c528a4b5f9eceda4bd5ba7e604";
  return (async (_url: string, init?: { body?: string }) => {
    if (s.down) throw new Error("down");
    const { method, params } = JSON.parse(init!.body!);
    let result: unknown;
    if (method === "eth_getCode") {
      const a = String(params[0]).toLowerCase();
      result = a === FACTORY ? (s.factory === false ? "0x" : "0x6080") : a === IMPL ? "0x6080" : (s.destCode ?? "0x");
    } else if (method === "eth_getTransactionCount") result = "0x" + (s.nonce ?? 0).toString(16);
    else if (method === "eth_call") result = "0x" + (s.isVault ? "1" : "0").padStart(64, "0");
    else throw new Error("unexpected " + method);
    return { ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result }) };
  }) as any;
}

test("live: an address that has sent is refused and loses its destination", async () => {
  const plan = planMoves([pos({ family: "evm", chain: "bsc" })], { evm: VAULT });
  assert.equal(plan.steps[0].action, "sign");
  await checkPlanDestinations(plan, {}, { fetch: evmNet({ nonce: 4 }) });
  assert.equal(plan.steps[0].to, null);
  assert.equal(plan.steps[0].action, "none");
  assert.equal(plan.steps[0].guard?.code, "DESTINATION_HAS_SENT");
  assert.equal(plan.steps[0].guard?.source, "live");
  assert.equal(plan.refused[0].code, "DESTINATION_HAS_SENT");
});

test("live: a factory without code, another contract, or a chain that does not answer are refused", async () => {
  for (const [net, code] of [
    [evmNet({ factory: false }), "FACTORY_NOT_DEPLOYED"],
    [evmNet({ destCode: "0x6080", isVault: false }), "NOT_A_LEAF_VAULT"],
    [evmNet({ down: true }), "CHAIN_UNREAD"],
  ] as const) {
    const plan = planMoves([pos({ family: "evm", chain: "base" })], { evm: VAULT });
    await checkPlanDestinations(plan, {}, { fetch: net, timeoutMs: 200 });
    assert.equal(plan.steps[0].guard?.code, code);
    assert.equal(plan.steps[0].to, null);
  }
});

test("live: a deployed vault passes; an empty address passes with a warning", async () => {
  const a = planMoves([pos({ family: "evm", chain: "arbitrum" })], { evm: VAULT });
  await checkPlanDestinations(a, {}, { fetch: evmNet({ destCode: "0x6080", isVault: true }) });
  assert.equal(a.steps[0].guard?.code, "DEPLOYED_VAULT");
  assert.equal(a.steps[0].to, VAULT);
  const b = planMoves([pos({ family: "evm", chain: "arbitrum" })], { evm: VAULT });
  await checkPlanDestinations(b, {}, { fetch: evmNet({}) });
  assert.equal(b.steps[0].guard?.code, "UNVERIFIED_VAULT_ADDRESS");
  assert.equal(b.steps[0].action, "sign");
  assert.ok(b.steps[0].notes.some((n) => n.startsWith("UNVERIFIED_VAULT_ADDRESS")));
});

test("live: a refused static step never reaches the network", async () => {
  const plan = planMoves([pos({ family: "evm", chain: "ethereum" })], { evm: VAULT });
  let called = false;
  await checkPlanDestinations(plan, {}, { fetch: (async () => { called = true; throw new Error("x"); }) as any });
  assert.equal(called, false);
  assert.equal(plan.refused.length, 1);
});
