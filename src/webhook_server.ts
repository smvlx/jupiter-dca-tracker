import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';
import { TelegramNotifier } from './telegram_bot';
import { RedisService } from './redis_service';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';
const SOL_MINT = 'So11111111111111111111111111111111111111112';
const MIN_SOL_AMOUNT = 2 * 1e9;
const MAX_SOL_AMOUNT = 15 * 1e9;

const EXCLUDED_OUTPUT_TOKENS = [
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1'
];

export function startWebhookServer(port: number, telegramNotifier: TelegramNotifier) {
  const redisService = new RedisService();

  app.post('/webhook', async (req, reply) => {
    console.log("Received webhook payload");
    console.log("Payload structure:", JSON.stringify(req.body, null, 2));

    const payload = req.body;

    if (Array.isArray(payload)) {
      console.log(`Processing ${payload.length} transactions`);
      for (const tx of payload) {
        await processTransaction(tx);
      }
    } else {
      console.log(`Processing single transaction`);
      await processTransaction(payload);
    }

    reply.status(200).send({ message: "Webhook received successfully" });
  });

  app.get('/webhook', (req, reply) => {
    reply.status(200).send({ status: "OK", message: "Webhook server is running" });
  });

  async function processTransaction(tx: any) {
    console.log('Processing transaction data:', JSON.stringify(tx, null, 2));

    try {
      // Check if the transaction has instructions array
      const instructions = tx.instructions || (tx.transaction && tx.transaction.instructions);
      
      if (!instructions || !Array.isArray(instructions)) {
        console.log('No instructions array found in transaction');
        return;
      }

      for (const instruction of instructions) {
        console.log('Processing instruction:', JSON.stringify(instruction, null, 2));
        
        if (instruction.program === DCA_PROGRAM_ID || instruction.programId === DCA_PROGRAM_ID) {
          console.log('Found DCA instruction');
          
          // Handle both parsed.info and direct info structures
          const info = instruction.parsed?.info || instruction.info;
          if (!info) {
            console.log('No instruction info found');
            continue;
          }

          const dcaEvent: DcaEvent = {
            signature: tx.signature || tx.transaction?.signatures?.[0],
            userKey: new PublicKey(info.user),
            dcaKey: new PublicKey(info.dca),
            inDeposited: BigInt(info.inAmount),
            inputMint: new PublicKey(info.inputMint),
            outputMint: new PublicKey(info.outputMint),
            cycleFrequency: parseInt(info.cycleFrequency),
            inAmountPerCycle: BigInt(info.inAmountPerCycle),
            createdAt: tx.blockTime ? tx.blockTime * 1000 : Date.now()
          };

          console.log('Created DCA event:', JSON.stringify(dcaEvent, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
          await sendTelegramNotification(dcaEvent);
        }
      }
    } catch (error) {
      console.error('Error processing transaction:', error);
      console.error('Transaction data:', JSON.stringify(tx, null, 2));
    }
  }

  async function sendTelegramNotification(event: DcaEvent) {
    console.log(`Preparing to send notification for event: ${event.signature}`);
    if (event.inputMint.toBase58() === SOL_MINT &&
        event.inDeposited >= MIN_SOL_AMOUNT &&
        event.inDeposited <= MAX_SOL_AMOUNT &&
        !EXCLUDED_OUTPUT_TOKENS.includes(event.outputMint.toBase58())) {
      
      const outputToken = event.outputMint.toBase58();
      const tokenCount = await redisService.incrementTokenCount(outputToken);
      console.log(`Token count for ${outputToken}: ${tokenCount}`);

      const message = `
New SOL DCA opened:
Wallet: ${event.userKey.toBase58()}
Input Token: SOL
Output Token: ${outputToken}
Amount In: ${(Number(event.inDeposited) / 1e9).toFixed(2)} SOL
Duration: ${(event.cycleFrequency / 3600).toFixed(2)} hours
Transaction: https://solscan.io/tx/${event.signature}
Times this token was DCA'd into: ${tokenCount}
`;
      console.log('Sending Telegram notification');
      await telegramNotifier.sendNotification(message);
    } else {
      console.log('DCA event not meeting criteria, skipping notification');
      console.log('Input mint:', event.inputMint.toBase58());
      console.log('Amount:', event.inDeposited.toString());
      console.log('Output mint:', event.outputMint.toBase58());
    }
  }

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}
