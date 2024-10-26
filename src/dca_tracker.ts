import { Connection, PublicKey, ParsedTransactionWithMeta, ParsedInstruction, PartiallyDecodedInstruction } from '@solana/web3.js';
import { DcaEvent } from './types';

const DCA_PROGRAM_ID = new PublicKey('DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M');

export class DcaTracker {
  private connection: Connection;

  constructor(rpcUrl: string) {
    const httpUrl = rpcUrl.replace('wss://', 'https://');
    this.connection = new Connection(httpUrl, {
      commitment: 'confirmed',
      confirmTransactionInitialTimeout: 60000
    });
  }

  async trackDcaTransactions(callback: (event: DcaEvent) => void) {
    console.log('Starting to track DCA creation transactions...');

    await this.connection.onLogs(DCA_PROGRAM_ID, async (logs) => {
      const { signature, err } = logs;

      if (err) return;

      try {
        const transaction = await this.connection.getParsedTransaction(signature, {
          maxSupportedTransactionVersion: 0
        });
        if (!transaction) return;

        const dcaCreationEvent = this.parseDcaCreationEvent(transaction);
        if (dcaCreationEvent) {
          callback(dcaCreationEvent);
        }
      } catch (error) {
        console.error('Error processing transaction:', error);
      }
    }, 'confirmed');
  }

  private parseDcaCreationEvent(transaction: ParsedTransactionWithMeta): DcaEvent | null {
    const instructions = transaction.transaction.message.instructions;
    const dcaInstruction = instructions.find(
      ix => ix.programId.toString() === DCA_PROGRAM_ID.toString() &&
      this.isDcaCreationInstruction(ix)
    );

    if (!dcaInstruction || !this.isDcaCreationInstruction(dcaInstruction)) return null;

    const info = (dcaInstruction as ParsedInstruction).parsed.info;
    return {
      signature: transaction.transaction.signatures[0],
      userKey: new PublicKey(info.user),
      dcaKey: new PublicKey(info.dca),
      inDeposited: BigInt(info.inAmount),
      inputMint: new PublicKey(info.inputMint),
      outputMint: new PublicKey(info.outputMint),
      cycleFrequency: parseInt(info.cycleFrequency),
      inAmountPerCycle: BigInt(info.inAmountPerCycle),
      createdAt: transaction.blockTime ? transaction.blockTime * 1000 : Date.now()
    };
  }

  private isDcaCreationInstruction(ix: ParsedInstruction | PartiallyDecodedInstruction): ix is ParsedInstruction {
    return 'parsed' in ix && (ix.parsed.type === 'openDca' || ix.parsed.type === 'openDcaV2');
  }
}
