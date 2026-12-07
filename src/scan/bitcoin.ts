/**
 * Bitcoin positions and unsigned PSBTs, with Everleafapp/bitcoin-quantum-tools: its watch-only audit finds the coins
 * behind a revealed key, and its planner builds a BIP-174 PSBT to fresh addresses. Nothing is signed.
 */
import { auditTargets, checkDestinations, ChainReader, Esplora, network, planMove, PoliteLimiter, resolveFeeRate, targetsFromInputs, type AuditReport, type MovePlan } from "bitcoin-quantum-tools";
import type { Position, Status } from "../core/types.js";

export interface BitcoinOptions {
  network?: string;
  apis?: string[];
  minIntervalMs?: number;
}

export function bitcoinReader(o: BitcoinOptions = {}) {
  const net = network(o.network ?? "mainnet");
  const api = new Esplora({ bases: o.apis?.length ? o.apis : net.esplora, limiter: new PoliteLimiter({ minIntervalMs: o.minIntervalMs ?? 250 }) });
  return { net, chain: new ChainReader(api) };
}

const STATUS: Record<string, Status> = { exposed: "exposed", hidden: "hidden", empty: "empty", unread: "unread", "not-active": "unread" };

export async function bitcoinAudit(addresses: string[], o: BitcoinOptions = {}): Promise<{ report: AuditReport; positions: Position[] }> {
  const { net, chain } = bitcoinReader(o);
  const report = await auditTargets(chain, targetsFromInputs(addresses, net), net);
  const positions: Position[] = report.addresses.map((a) => ({
    family: "bitcoin",
    address: a.address,
    chain: "bitcoin",
    chainName: net.name === "mainnet" ? "Bitcoin" : `Bitcoin ${net.name}`,
    status: STATUS[a.exposure] ?? "unread",
    reason: a.reason,
    addressType: a.type,
    holdings: a.activity ? [{ symbol: "BTC", decimals: 8, amount: a.activity.balance }] : [],
  }));
  return { report, positions };
}

/** Unsigned PSBT(s) that sweep the exposed coins of `report` to fresh destinations. */
export async function bitcoinPsbts(report: AuditReport, destinations: string[], feeRate: string, o: BitcoinOptions = {}): Promise<MovePlan | null> {
  if (!report.exposedUtxos.length || !destinations.length) return null;
  const { net, chain } = bitcoinReader(o);
  const fee = await resolveFeeRate(feeRate, chain);
  const dest = await checkDestinations(destinations, { net, chain, sources: new Set(report.addresses.map((a) => a.address)) });
  const plan = await planMove({ utxos: report.exposedUtxos, destinations: dest.addresses, feeRate: fee.rate, feeSource: fee.source, net, chain });
  plan.warnings.unshift(...dest.warnings);
  return plan;
}
