import { test } from "node:test";
import assert from "node:assert/strict";
import { main, UsageError } from "../src/cli/main.js";
import { SecretRefused } from "../src/core/detect.js";

const io = () => {
  const out: string[] = [];
  return { out, io: { out: (s: string) => out.push(s), err: (s: string) => out.push(s) } };
};

test("help", async () => {
  const t = io();
  assert.equal(await main(["--help"], t.io), 0);
  assert.match(t.out[0], /unsigned/);
});

test("usage errors", async () => {
  await assert.rejects(main(["nope"], io().io), UsageError);
  await assert.rejects(main(["plan"], io().io), UsageError);
});

test("a private key is refused before any network call", async () => {
  let fetched = false;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetched = true;
    throw new Error("no network in this test");
  }) as typeof fetch;
  try {
    await assert.rejects(main(["scan", "0x" + "cd".repeat(32)], io().io), SecretRefused);
    await assert.rejects(main(["plan", "abandon ".repeat(11) + "about"], io().io), SecretRefused);
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(fetched, false);
});
