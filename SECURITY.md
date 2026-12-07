# Security

Please report vulnerabilities to **leaf@everleaf-app.xyz**. Do not open a public issue for a vulnerability.

Status: **beta, not audited.**

Boundaries this tool keeps (and tests on its own source):

- It never needs, accepts or stores a private key, seed or recovery phrase. Inputs shaped like one are refused
  before any network call and are not echoed back.
- It never signs and never broadcasts. It only reads public chain data (JSON-RPC reads and Esplora GETs).
- Files are written only into a new directory, never over an existing file.

Before you sign a step, check in your own wallet:

- the destination is yours (your Leaf Vault, your Starknet leaf account, a fresh address from your own wallet);
- the amount and the fee;
- the chain.
