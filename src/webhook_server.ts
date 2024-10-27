import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';
import { TelegramNotifier } from './telegram_bot';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';
const SOL_MINT = 'So11111111111111111111111111111111111111112';

export function startWebhookServer(port: number, telegramNotifier: TelegramNotifier) {
  app.post('/', (req, reply) => {
    //console.log("Received webhook payload:", JSON.stringify(req.body, null, 2));

    const payload = req.body;

    if (Array.isArray(payload)) {
      payload.forEach(processTransaction);
    } else {
      processTransaction(payload);
    }

    reply.status(200).send({ message: "Webhook received successfully" });
  });

  app.get('/', (req, reply) => {
    reply.status(200).send({ status: "OK", message: "Webhook server is running" });
  });

  function processTransaction(tx: any) {
    if (tx.instructions && Array.isArray(tx.instructions)) {
      tx.instructions.forEach((instruction: any) => {
        if (instruction.programId === DCA_PROGRAM_ID && 
            (instruction.parsed.type === 'openDca' || instruction.parsed.type === 'openDcaV2')) {
          //console.log(`Found DCA instruction: ${instruction.parsed.type}`);
          
          const info = instruction.parsed.info;
          const dcaEvent: DcaEvent = {
            signature: tx.signature,
            userKey: new PublicKey(info.user),
            dcaKey: new PublicKey(info.dca),
            inDeposited: BigInt(info.inAmount),
            inputMint: new PublicKey(info.inputMint),
            outputMint: new PublicKey(info.outputMint),
            cycleFrequency: parseInt(info.cycleFrequency),
            inAmountPerCycle: BigInt(info.inAmountPerCycle),
            createdAt: tx.blockTime * 1000
          };

          //console.log('Created DCA event:', JSON.stringify(dcaEvent, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
          sendTelegramNotification(dcaEvent);
        }
      });
    }
  }

  function sendTelegramNotification(event: DcaEvent) {
    // Only send notification if the input mint is SOL
    if (event.inputMint.toBase58() === SOL_MINT) {
      const message = `
New SOL DCA opened:
Wallet: ${event.userKey.toBase58()}
Input Token: SOL
Output Token: ${event.outputMint.toBase58()}
Amount In: ${(Number(event.inDeposited) / 1e9).toFixed(2)} SOL
Duration: ${(event.cycleFrequency / 3600).toFixed(2)} hours
Transaction: https://solscan.io/tx/${event.signature}
`;
      telegramNotifier.sendNotification(message);
    } else {
      //console.log('DCA event not involving SOL as input, skipping notification');
    }
  }

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}
