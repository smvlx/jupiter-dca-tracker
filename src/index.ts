import { startWebhookServer } from './webhook_server';
import { RedisService } from './redis_service';
import { TelegramNotifier } from './telegram_bot';
import dotenv from 'dotenv';

dotenv.config();

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const PORT = parseInt(process.env.PORT || '3000');

async function main() {
  const redisService = new RedisService();
  const telegramNotifier = new TelegramNotifier(TELEGRAM_BOT_TOKEN, redisService);
  
  startWebhookServer(PORT, telegramNotifier);
}

main().catch(console.error);

console.log(`DCA Tracker webhook server is running on port ${PORT}. Press Ctrl+C to stop.`);