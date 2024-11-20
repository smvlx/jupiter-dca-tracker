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

export interface TokenInfo {
  name: string;
  symbol: string;
  price: number;
  mc: number;
  fdv: number;
}

export interface TokenFullInfo extends TokenInfo {
  priceChange24h: number;
  liquidity: number;
  volume24h: number;
  website?: string;
  twitter?: string;
  telegram?: string;
}

export interface MessageWithButtons {
  text: string;
  buttons: {
    text: string;
    url: string;
  }[][];
}

export interface MessageResult {
  messageId: number;
  chatId: number;
}
