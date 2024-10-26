import { PublicKey } from '@solana/web3.js';

export interface DcaEvent {
  signature: string;
  userKey: PublicKey;
  dcaKey: PublicKey;
  inDeposited: bigint;
  inputMint: PublicKey;
  outputMint: PublicKey;
  cycleFrequency: number;
  inAmountPerCycle: bigint;
  createdAt: number;
}
