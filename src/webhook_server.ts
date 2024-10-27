import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';
import { TelegramNotifier } from './telegram_bot';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const MIN_SOL_AMOUNT = 2 * 1e9; // 2 SOL in lamports
const MAX_SOL_AMOUNT = 15 * 1e9; // 15 SOL in lamports

const EXCLUDED_OUTPUT_TOKENS = [
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1'
];

export function startWebhookServer(port: number, telegramNotifier: TelegramNotifier) {
  app.post('/', (req, reply) => {
    console.log("Received webhook payload");

    const payload = req.body;

    if (Array.isArray(payload)) {
      console.log(`Processing ${payload.length} transactions`);
      payload.forEach(processTransaction);
    } else {
      console.log(`Processing single transaction`);
      processTransaction(payload);
    }

    reply.status(200).send({ message: "Webhook received successfully" });
  });

  app.get('/', (req, reply) => {
    reply.status(200).send({ status: "OK", message: "Webhook server is running" });
  });

  function processTransaction(tx: any) {
    tx = tx.transaction
    console.log(`Processing transaction: ${tx.transaction.signatures[0]}`);
    if (tx.instructions && Array.isArray(tx.instructions)) {
      tx.instructions.forEach((instruction: any) => {
        if (instruction.programId === DCA_PROGRAM_ID && 
            (instruction.parsed.type === 'openDca' || instruction.parsed.type === 'openDcaV2')) {
          console.log(`Found DCA instruction: ${instruction.parsed.type}`);
          
          const info = instruction.parsed.info;
          const dcaEvent: DcaEvent = {
            signature: tx.transaction.signatures[0],
            userKey: new PublicKey(info.user),
            dcaKey: new PublicKey(info.dca),
            inDeposited: BigInt(info.inAmount),
            inputMint: new PublicKey(info.inputMint),
            outputMint: new PublicKey(info.outputMint),
            cycleFrequency: parseInt(info.cycleFrequency),
            inAmountPerCycle: BigInt(info.inAmountPerCycle),
            createdAt: tx.blockTime * 1000
          };

          console.log('Created DCA event:', JSON.stringify(dcaEvent, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
          sendTelegramNotification(dcaEvent);
        }
      });
    }
  }

  function sendTelegramNotification(event: DcaEvent) {
    console.log(`Preparing to send notification for event: ${event.signature}`);
    if (event.inputMint.toBase58() === SOL_MINT &&
        event.inDeposited >= MIN_SOL_AMOUNT &&
        event.inDeposited <= MAX_SOL_AMOUNT &&
        !EXCLUDED_OUTPUT_TOKENS.includes(event.outputMint.toBase58())) {
      const message = `
New SOL DCA opened:
Wallet: ${event.userKey.toBase58()}
Input Token: SOL
Output Token: ${event.outputMint.toBase58()}
Amount In: ${(Number(event.inDeposited) / 1e9).toFixed(2)} SOL
Duration: ${(event.cycleFrequency / 3600).toFixed(2)} hours
Transaction: https://solscan.io/tx/${event.signature}
`;
      console.log('Sending Telegram notification');
      telegramNotifier.sendNotification(message);
    } else {
      console.log('DCA event not meeting criteria (SOL input, 2-15 SOL amount, non-excluded output token), skipping notification');
    }
  }

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}
