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

export interface StoredDcaInfo {
  messageId: number;
  chatId: number;
  startTime: number;
  totalBuys: number;
}
