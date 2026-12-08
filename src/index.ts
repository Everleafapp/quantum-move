/**
 * quantum-move: find which of your keys are exposed on-chain and plan the moves to safe places, as unsigned
 * transactions and PSBTs for your own wallet. It never asks for, holds, or uses a private key.
 *
 *   import { scanAll, planMoves, buildUnsigned } from "@everleaf/quantum-move";
 *   import { planMoves } from "@everleaf/quantum-move/core";   // browser-safe part only
 */
export const VERSION = "0.3.0";
export * from "./core/index.js";
export * from "./scan/index.js";
