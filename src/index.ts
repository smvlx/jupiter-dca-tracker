import { startWebhookServer } from './webhook_server';
import { TelegramNotifier } from './telegram_bot';
import { DcaEvent } from './types';
import dotenv from 'dotenv';

dotenv.config();

const TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || '';
const TG_CHAT_ID = process.env.TG_CHAT_ID || '';
const PORT = parseInt(process.env.PORT || '3000');

const telegramNotifier = new TelegramNotifier(TG_BOT_TOKEN, TG_CHAT_ID);

startWebhookServer(PORT, async (event) => {
  console.log(`New DCA creation detected (ID: ${event.signature}):`);
  console.log(JSON.stringify(event, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2));

  if (shouldNotify(event)) {
    try {
      await telegramNotifier.sendNotification(event);
      console.log('Notification sent successfully');
    } catch (error) {
      console.error('Failed to send notification:', error);
    }
  }
});

function shouldNotify(event: DcaEvent): boolean {
  return event.inDeposited > BigInt(1000);
}

console.log(`DCA Tracker webhook server is running on port ${PORT}. Press Ctrl+C to stop.`);