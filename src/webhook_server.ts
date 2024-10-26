import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';

export function startWebhookServer(port: number, callback: (event: DcaEvent) => void) {
  app.post('/webhook', (req, res) => {
    const transactions = Array.isArray(req.body) ? req.body : [req.body];
    
    transactions.forEach((tx: any) => {
      if (tx.type === 'transaction' && tx.accountData) {
        const dcaInstruction = tx.accountData.find((acc: any) => 
          acc.program === DCA_PROGRAM_ID && 
          (acc.parsed?.type === 'openDca' || acc.parsed?.type === 'openDcaV2')
        );

        if (dcaInstruction) {
          console.log(`DCA Creation Transaction ID: ${tx.signature}`);
          const parsed = dcaInstruction.parsed;
          const dcaEvent: DcaEvent = {
            signature: tx.signature,
            userKey: new PublicKey(parsed.info.user),
            dcaKey: new PublicKey(parsed.info.dca),
            inDeposited: BigInt(parsed.info.inAmount),
            inputMint: new PublicKey(parsed.info.inputMint),
            outputMint: new PublicKey(parsed.info.outputMint),
            cycleFrequency: parseInt(parsed.info.cycleFrequency),
            inAmountPerCycle: BigInt(parsed.info.inAmountPerCycle),
            createdAt: tx.timestamp
          };
          callback(dcaEvent);
        }
      }
    });
    res.sendStatus(200);
  });

  app.use((req, res) => {
    console.log('Received request on unhandled route:', req.method, req.url);
    res.status(404).send('Not found');
  });

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}
