import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';

export function startWebhookServer(port: number, callback: (event: DcaEvent) => void) {
  // Add a GET route for webhook verification
  app.get('/webhook', (req, res) => {
    console.log('Received GET request on /webhook');
    res.sendStatus(200);
  });

  app.post('/webhook', (req, res) => {
    console.log('Received webhook payload:', JSON.stringify(req.body, null, 2));
    
    const transactions = Array.isArray(req.body) ? req.body : [req.body];
    
    transactions.forEach((tx: any) => {
      if (tx.transaction && tx.transaction.message && tx.transaction.message.accountKeys) {
        const instructions = tx.transaction.message.instructions;
        const accountKeys = tx.transaction.message.accountKeys;

        instructions.forEach((ix: any, index: number) => {
          if (ix.programId === DCA_PROGRAM_ID) {
            const instructionType = ix.data.slice(0, 8); // First 8 bytes are instruction type
            if (instructionType === '0100000000000000' || instructionType === '0200000000000000') { // openDca or openDcaV2
              console.log(`Found DCA instruction: ${instructionType === '0100000000000000' ? 'openDca' : 'openDcaV2'}`);
              
              const dcaEvent: DcaEvent = {
                signature: tx.transaction.signatures[0],
                userKey: new PublicKey(accountKeys[ix.accounts[1]]),
                dcaKey: new PublicKey(accountKeys[ix.accounts[0]]),
                inDeposited: BigInt(parseInt(ix.data.slice(8, 24), 16)),
                inputMint: new PublicKey(accountKeys[ix.accounts[2]]),
                outputMint: new PublicKey(accountKeys[ix.accounts[3]]),
                cycleFrequency: parseInt(ix.data.slice(40, 56), 16),
                inAmountPerCycle: BigInt(parseInt(ix.data.slice(24, 40), 16)),
                createdAt: tx.blockTime * 1000
              };

              console.log('Created DCA event:', JSON.stringify(dcaEvent, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));
              callback(dcaEvent);
            }
          }
        });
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
