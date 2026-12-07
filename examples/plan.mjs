// Plan offline from positions you already have (no network). Run after `npm run build`: node examples/plan.mjs
import { buildEvmTransfer, planMoves } from "../dist/core/index.js";

const positions = [
  { family: "evm", address: "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045", chain: "base", chainName: "Base", chainId: 8453, nonce: 4, status: "exposed", reason: "Sent from here.", holdings: [{ symbol: "ETH", decimals: 18, amount: 10n ** 17n }] },
];
const plan = planMoves(positions, { evm: "0xabABabABabABabABabABabABabABabABabABabAB" });
for (const s of plan.steps) console.log(`${s.order}. ${s.priority} ${s.chainName} -> ${s.to}`);

// Fees normally come from the chain (the CLI reads them); fixed here.
const tx = buildEvmTransfer({ chainId: 8453, from: positions[0].address, to: plan.steps[0].to, balance: 10n ** 17n, nonce: 4, maxFeePerGas: 2_000_000n, maxPriorityFeePerGas: 1_000_000n });
console.log(tx.kind, tx.request ?? tx.reason);
console.log("raw unsigned:", tx.unsignedSerialized);
