import { startWebhookServer } from './webhook_server';
import { RedisService } from './redis_service';
import { TelegramNotifier } from './telegram_bot';
import dotenv from 'dotenv';

dotenv.config();

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const PORT = parseInt(process.env.PORT || '3000');

async function main() {
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('TELEGRAM_BOT_TOKEN is not set in environment variables');
    process.exit(1);
  }

  try {
    const redisService = new RedisService();
    const telegramNotifier = new TelegramNotifier(TELEGRAM_BOT_TOKEN, redisService);

    // Wait for bot to initialize
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Check if bot is healthy
    if (!await telegramNotifier.isHealthy()) {
      console.error('Failed to initialize Telegram bot properly');
      process.exit(1);
    }

    startWebhookServer(PORT, telegramNotifier);
    console.log(`DCA Tracker webhook server is running on port ${PORT}. Press Ctrl+C to stop.`);
  } catch (error) {
    console.error('Failed to start application:', error);
    process.exit(1);
  }
}

main().catch(error => {
  console.error('Unhandled error in main:', error);
  process.exit(1);
});

// Handle process termination
process.on('SIGTERM', () => {
  console.log('Received SIGTERM. Shutting down gracefully...');
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('Received SIGINT. Shutting down gracefully...');
  process.exit(0);
});