import TelegramBot from 'node-telegram-bot-api';
import { DcaEvent } from './types';

export class TelegramNotifier {
  private bot: TelegramBot;
  private chatId: string;

  constructor(token: string, chatId: string) {
    this.bot = new TelegramBot(token, { polling: true });
    this.chatId = chatId;
  }

  async sendNotification(event: DcaEvent) {
    const message = `
New DCA transaction detected:
Signature: ${event.signature}
User: ${event.userKey.toBase58()}
DCA Key: ${event.dcaKey.toBase58()}
Input Mint: ${event.inputMint.toBase58()}
Output Mint: ${event.outputMint.toBase58()}
In Deposited: ${event.inDeposited.toString()}
Cycle Frequency: ${event.cycleFrequency}
In Amount Per Cycle: ${event.inAmountPerCycle.toString()}
Created At: ${new Date(event.createdAt * 1000).toISOString()}
    `;

    await this.bot.sendMessage(this.chatId, message);
  }
}
