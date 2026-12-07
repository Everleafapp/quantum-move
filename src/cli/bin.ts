#!/usr/bin/env node
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { main, UsageError } from "./main.js";

main(process.argv.slice(2), {
  out: (s) => console.log(s),
  err: (s) => console.error(s),
  exists: (p) => existsSync(p),
  mkdir: (p) => mkdirSync(p, { recursive: false }),
  writeNew: (p, d) => writeFileSync(p, d, { flag: "wx", mode: 0o600 }),
}).then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof UsageError ? `${e.message}\n(run quantum-move --help)` : `error: ${(e as Error)?.message ?? e}`);
    process.exit(e instanceof UsageError ? 2 : 1);
  },
);
