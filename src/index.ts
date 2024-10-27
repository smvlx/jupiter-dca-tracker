import { startWebhookServer } from './webhook_server';
import { TelegramNotifier } from './telegram_bot';
import dotenv from 'dotenv';

dotenv.config();

const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || '';
const TG_CHAT_ID = process.env.TG_CHAT_ID || '';
const PORT = parseInt(process.env.PORT || '3000');

const telegramNotifier = new TelegramNotifier(TG_BOT_TOKEN, TG_CHAT_ID);

startWebhookServer(PORT, telegramNotifier);

console.log(`DCA Tracker webhook server is running on port ${PORT}. Press Ctrl+C to stop.`);