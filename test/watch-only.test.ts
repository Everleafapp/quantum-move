/** Guarantees checked on the source itself: the core is pure, nothing signs or broadcasts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const files = (d: string): string[] =>
  readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith(".ts") ? [join(d, e.name)] : []));

test("src/core uses no network, no Node APIs", () => {
  for (const f of files("src/core")) {
    const s = readFileSync(join(root, f), "utf8");
    assert.ok(!/\bfetch\(|from "node:|require\(/.test(s), f);
  }
});

test("nothing signs or broadcasts", () => {
  const banned = /eth_sendRawTransaction|eth_sendTransaction"|sendTransaction\(|signTransaction|sendRawTransaction|starknet_addInvokeTransaction|\/tx"|privateKey|secretKey/;
  for (const f of files("src")) {
    const s = readFileSync(join(root, f), "utf8");
    assert.ok(!banned.test(s), f);
  }
});
