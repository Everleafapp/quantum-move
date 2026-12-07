/** The Starknet scanner against a fake node: deployed, undeployed, leaf account, plain contract, no answer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanStarknet, selector } from "../src/scan/starknet.js";
import { ETH, STRK } from "../src/core/starknet.js";

interface Account {
  cls?: string;
  nonce?: number;
  views?: Record<string, string[]>;
  strk?: bigint;
  eth?: bigint;
}

function fakeNode(accounts: Record<string, Account>) {
  const names = ["get_public_key", "getPublicKey", "get_owner", "get_signers", "getSigner", "leaves_left", "balanceOf"];
  const bySel = Object.fromEntries(names.map((n) => [BigInt(selector(n)).toString(), n]));
  const find = (a: string) => accounts[BigInt(a).toString(16)];
  return (async (_url: string, init?: { body?: string }) => {
    const { method, params } = JSON.parse(init!.body!);
    const ok = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, result }) });
    const err = (code: number, message: string) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0", id: 1, error: { code, message } }) });
    if (method === "starknet_getClassHashAt") {
      const a = find(params[1]);
      return a?.cls ? ok(a.cls) : err(20, "Contract not found");
    }
    if (method === "starknet_getNonce") return ok("0x" + (find(params[1])?.nonce ?? 0).toString(16));
    if (method === "starknet_call") {
      const { contract_address, entry_point_selector, calldata } = params[0];
      const fn = bySel[BigInt(entry_point_selector).toString()];
      if (fn === "balanceOf") {
        const a = find(calldata[0]);
        const v = BigInt(contract_address) === BigInt(STRK) ? a?.strk ?? 0n : BigInt(contract_address) === BigInt(ETH) ? a?.eth ?? 0n : 0n;
        return ok(["0x" + v.toString(16), "0x0"]);
      }
      const v = find(contract_address)?.views?.[fn];
      return v ? ok(v) : err(21, "Requested entry point does not exist in the contract");
    }
    return err(-32601, "no");
  }) as never;
}

const node = fakeNode({
  aaa: { cls: "0x1", nonce: 3, views: { get_public_key: ["0x47bf"] }, strk: 5n * 10n ** 18n },
  bbb: { strk: 10n },
  ccc: { cls: "0x2", views: { leaves_left: ["0x400"] }, strk: 1n },
  ddd: { cls: "0x3" },
  eee: {},
  fff: { cls: "0x4", nonce: 2 },
  abc: { cls: "0x99", strk: 1n },
});
const o = { fetch: node, rpcs: ["https://fake.node"] };

test("deployed account showing its key is exposed", async () => {
  const p = await scanStarknet("0xaaa", o);
  assert.equal(p.status, "exposed");
  assert.equal(p.address, "0x" + "aaa".padStart(64, "0"));
  assert.equal(p.holdings[0].amount, 5n * 10n ** 18n);
  assert.equal(p.nonce, 3);
});

test("undeployed with funds is hidden, without funds empty", async () => {
  assert.equal((await scanStarknet("0xbbb", o)).status, "hidden");
  assert.equal((await scanStarknet("0xeee", o)).status, "empty");
});

test("a leaf account (answers leaves_left) or a listed class is a vault", async () => {
  assert.equal((await scanStarknet("0xccc", o)).status, "vault");
  assert.equal((await scanStarknet("0xabc", { ...o, safeClassHashes: ["0x99"] })).status, "vault");
});

test("a contract without a key and without sends is a contract; with sends it is exposed", async () => {
  assert.equal((await scanStarknet("0xddd", o)).status, "contract");
  assert.equal((await scanStarknet("0xfff", o)).status, "exposed");
});

test("no node answers: unread", async () => {
  const down = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never;
  assert.equal((await scanStarknet("0xaaa", { fetch: down, rpcs: ["https://down"] })).status, "unread");
});
