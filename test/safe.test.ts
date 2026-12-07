import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSafeBatch, safeBatchChecksum, serializeForChecksum } from "../src/core/safe.js";
import { planMoves } from "../src/core/plan.js";
import { buildUnsigned } from "../src/scan/build.js";

const SAFE = "0x" + "5a".repeat(20);
const VAULT = "0x" + "ab".repeat(20);

test("the checksum serialisation sorts keys and ends each value with a comma, like the Transaction Builder", () => {
  assert.equal(serializeForChecksum({ b: 1, a: [true, null] }), '{["a","b"][true,null],1,}');
  assert.equal(serializeForChecksum({ x: undefined }), '{["x"]null,}');
});

test("a batch file: version 1.0, string chain id and values, checksum over the file without meta.name", () => {
  const f = buildSafeBatch({ chainId: 8453, safe: SAFE, transfers: [{ to: VAULT, value: 123n }], createdAt: 1_700_000_000_000 });
  assert.equal(f.version, "1.0");
  assert.equal(f.chainId, "8453");
  assert.deepEqual(f.transactions, [{ to: VAULT, value: "123", data: null, contractMethod: null, contractInputsValues: null }]);
  assert.match(f.meta.checksum!, /^0x[0-9a-f]{64}$/);
  assert.equal(safeBatchChecksum(f), f.meta.checksum);
  // The name does not enter the checksum; everything else does.
  assert.equal(safeBatchChecksum({ ...f, meta: { ...f.meta, name: "other" } }), f.meta.checksum);
  assert.notEqual(safeBatchChecksum({ ...f, chainId: "1" }), f.meta.checksum);
  assert.throws(() => buildSafeBatch({ chainId: 1, safe: SAFE, transfers: [], createdAt: 0 }));
  assert.throws(() => buildSafeBatch({ chainId: 1, safe: SAFE, transfers: [{ to: VAULT, value: 0n }], createdAt: 0 }));
});

test("a Safe you name gets a destination and a Transaction Builder batch; other contracts stay manual", async () => {
  const positions = [
    { family: "evm" as const, address: SAFE, chain: "base", chainName: "Base", status: "contract" as const, reason: "A contract.", holdings: [{ symbol: "ETH", decimals: 18, amount: 5n * 10n ** 17n }], chainId: 8453 },
    { family: "evm" as const, address: "0x" + "77".repeat(20), chain: "base", chainName: "Base", status: "contract" as const, reason: "A contract.", holdings: [{ symbol: "ETH", decimals: 18, amount: 1n }], chainId: 8453 },
  ];
  const plan = planMoves(positions, { evm: VAULT }, { safes: [SAFE.toUpperCase().replace("0X", "0x")] });
  const [safe, other] = plan.steps;
  assert.equal(safe.viaSafe, true);
  assert.equal(safe.action, "sign");
  assert.equal(safe.to, VAULT);
  assert.equal(other.action, "manual");
  assert.equal(other.to, null);
  await buildUnsigned(plan, { fetch: (async () => { throw new Error("no network needed"); }) as any });
  assert.equal(safe.unsigned?.kind, "safe-tx-builder");
  if (safe.unsigned?.kind === "safe-tx-builder") {
    assert.equal(safe.unsigned.batch.transactions[0].value, String(5n * 10n ** 17n));
    assert.equal(safe.unsigned.batch.meta.createdFromSafeAddress, SAFE);
  }
});

test("a Safe on Ethereum still meets the guard: no factory, no batch", async () => {
  const plan = planMoves(
    [{ family: "evm", address: SAFE, chain: "ethereum", chainName: "Ethereum", status: "contract", reason: "A contract.", holdings: [{ symbol: "ETH", decimals: 18, amount: 1n }] }],
    { evm: VAULT },
    { safes: [SAFE] },
  );
  assert.equal(plan.steps[0].guard?.code, "NO_VAULT_FACTORY");
  assert.equal(plan.steps[0].to, null);
  await buildUnsigned(plan);
  assert.equal(plan.steps[0].unsigned, undefined);
});
