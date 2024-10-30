import TelegramBot from 'node-telegram-bot-api';
import { RedisService } from './redis_service';

export class TelegramNotifier {
  private bot: TelegramBot;
  private chatId: string;
  private redisService: RedisService;

  constructor(token: string, chatId: string) {
    this.bot = new TelegramBot(token, { polling: true });
    this.chatId = chatId;
    this.redisService = new RedisService();
    console.log('TelegramNotifier initialized with chat ID:', chatId);

    this.setupCommands();
  }

  private setupCommands() {
    this.bot.onText(/\/exclude (.+)/, async (msg, match) => {
      if (msg.chat.id.toString() !== this.chatId) return;
      
      const token = match?.[1];
      if (!token) {
        await this.bot.sendMessage(this.chatId, 'Please provide a token address');
        return;
      }

      const added = await this.redisService.addExcludedToken(token);
      const message = added 
        ? `✅ Token ${token} added to exclusion list`
        : `⚠️ Token ${token} is already in exclusion list`;
      
      await this.bot.sendMessage(this.chatId, message);
    });

    this.bot.onText(/\/include (.+)/, async (msg, match) => {
      if (msg.chat.id.toString() !== this.chatId) return;
      
      const token = match?.[1];
      if (!token) {
        await this.bot.sendMessage(this.chatId, 'Please provide a token address');
        return;
      }

      const removed = await this.redisService.removeExcludedToken(token);
      const message = removed 
        ? `✅ Token ${token} removed from exclusion list`
        : `⚠️ Token ${token} is not in exclusion list`;
      
      await this.bot.sendMessage(this.chatId, message);
    });

    this.bot.onText(/\/excluded/, async (msg) => {
      if (msg.chat.id.toString() !== this.chatId) return;
      
      const tokens = await this.redisService.getExcludedTokens();
      const message = tokens.length > 0
        ? `*Excluded Tokens:*\n${tokens.map(t => `\`${t}\``).join('\n')}`
        : 'No tokens in exclusion list';
      
      await this.bot.sendMessage(this.chatId, message, { parse_mode: 'Markdown' });
    });
  }

  async sendNotification(message: string) {
    try {
      console.log('Attempting to send Telegram notification');
      const result = await this.bot.sendMessage(this.chatId, message, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true
      });
      console.log('Telegram notification sent successfully');
    } catch (error) {
      console.error('Failed to send Telegram notification:', error);
      if (error instanceof Error) {
        console.error('Error message:', error.message);
        console.error('Error stack:', error.stack);
      }
    }
  }
}
