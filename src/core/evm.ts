/**
 * An unsigned EIP-1559 transfer of the whole native balance (minus the worst-case fee) from an exposed EVM account.
 *
 * Two forms come out: a JSON request for a browser wallet (`eth_sendTransaction` shape), and the unsigned
 * serialized transaction (0x02 || rlp([...])) for signers that take raw bytes. Neither is signed here.
 */
import { bigToBytes, bytesToHex, concat, hexToBytes, toQuantity } from "./hex.js";
import { rlpEncode } from "./rlp.js";

export interface EvmTransferInput {
  chainId: number;
  from: string;
  to: string;
  balance: bigint;
  nonce: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  /** 21000 for a plain transfer to an account; a contract destination (a Leaf Vault) may need more. */
  gasLimit?: bigint;
}

export interface EvmUnsignedTransfer {
  kind: "evm-eip1559";
  /** For a browser wallet: eth_sendTransaction params. */
  request: { from: string; to: string; value: string; nonce: string; gas: string; maxFeePerGas: string; maxPriorityFeePerGas: string; chainId: string; type: "0x2" };
  /** 0x02 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas, to, value, data, accessList]) */
  unsignedSerialized: string;
  value: bigint;
  maxFee: bigint;
}

/** A contract destination runs code on receive; 60k covers a vault's receive with room to spare. */
export const CONTRACT_RECEIVE_GAS = 60_000n;

export function buildEvmTransfer(i: EvmTransferInput): EvmUnsignedTransfer | { kind: "too-small"; reason: string } {
  if (!/^0x[0-9a-fA-F]{40}$/.test(i.to) || !/^0x[0-9a-fA-F]{40}$/.test(i.from)) throw new Error("from and to must be 0x addresses");
  if (i.to.toLowerCase() === i.from.toLowerCase()) throw new Error("destination is the same as the source");
  if (i.maxPriorityFeePerGas > i.maxFeePerGas) throw new Error("priority fee above max fee");
  const gas = i.gasLimit ?? 21_000n;
  const maxFee = gas * i.maxFeePerGas;
  if (i.balance <= maxFee) return { kind: "too-small", reason: "The balance does not cover the network fee." };
  const value = i.balance - maxFee;
  const fields = [
    bigToBytes(BigInt(i.chainId)),
    bigToBytes(BigInt(i.nonce)),
    bigToBytes(i.maxPriorityFeePerGas),
    bigToBytes(i.maxFeePerGas),
    bigToBytes(gas),
    hexToBytes(i.to),
    bigToBytes(value),
    new Uint8Array(0),
    [],
  ];
  return {
    kind: "evm-eip1559",
    request: {
      from: i.from,
      to: i.to,
      value: toQuantity(value),
      nonce: toQuantity(i.nonce),
      gas: toQuantity(gas),
      maxFeePerGas: toQuantity(i.maxFeePerGas),
      maxPriorityFeePerGas: toQuantity(i.maxPriorityFeePerGas),
      chainId: toQuantity(i.chainId),
      type: "0x2",
    },
    unsignedSerialized: "0x" + bytesToHex(concat(new Uint8Array([0x02]), rlpEncode(fields))),
    value,
    maxFee,
  };
}

/** Fee suggestion from the latest base fee: maxFee = 2 x base + tip (survives about six full blocks of fee rises). */
export function suggestFees(baseFeePerGas: bigint, tip: bigint): { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } {
  return { maxFeePerGas: baseFeePerGas * 2n + tip, maxPriorityFeePerGas: tip };
}
