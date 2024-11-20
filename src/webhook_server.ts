import express from 'express';
import { DcaEvent, StoredDcaInfo } from './types';
import { PublicKey } from '@solana/web3.js';
import { TelegramNotifier } from './telegram_bot';
import { RedisService } from './redis_service';
import { DexscreenerService, TokenInfo } from './dexscreener_service';
import { HeliusService } from './helius_service';
import { MongoService } from './mongo_service';
import { AnalysisService } from './analysis_service';

const app = express();
app.use(express.json());

const DCA_PROGRAM_ID = 'DCA265Vj8a9CEuX1eb1LWRnDT7uK6q1xMipnNyatn23M';

const EXCLUDED_OUTPUT_TOKENS = [
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
  'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
  'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1',
  'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
  'HUBsveNpjo5pWqNkH57QzxjQASdTVXcSK7bVKTSZtcSX',
  'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So'
];

const MIN_MARKET_VALUE = 1000000; // $1M minimum for either FDV or MCAP
const MAX_MARKET_VALUE = 50000000; // $50M maximum for both FDV and MCAP

const SOL_MINT = 'So11111111111111111111111111111111111111112';

const HELIUS_API_KEY = process.env.HELIUS_API_KEY || '';

const MIN_TOKEN_AMOUNT_USD = 1000;    // $100 minimum for token inputs
const MAX_TOKEN_AMOUNT_USD = 300000;  // $50k maximum for token inputs
const MIN_SOL_AMOUNT = 10 * 1e9;    // 0.5 SOL minimum
const MAX_SOL_AMOUNT = 500 * 1e9;    // 500 SOL maximum

export function startWebhookServer(port: number, telegramNotifier: TelegramNotifier) {
  const redisService = new RedisService();
  const dexscreenerService = new DexscreenerService();
  const heliusService = new HeliusService(HELIUS_API_KEY, redisService);
  const mongoService = new MongoService();
  const analysisService = new AnalysisService(mongoService);

  app.post('/', async (req, reply) => {
    const payload = req.body;

    if (Array.isArray(payload)) {
      for (const tx of payload) {
        await processTransaction(tx);
      }
    } else {
      await processTransaction(payload);
    }

    reply.status(200).send({ message: "Webhook received successfully" });
  });

  app.get('/', (req, reply) => {
    reply.status(200).send({ status: "OK" });
  });

  app.get('/analysis/performance/:dcaKey', async (req, reply) => {
    try {
      const { dcaKey } = req.params;
      const performance = await analysisService.analyzeDcaPerformance(dcaKey);
      reply.send(performance);
    } catch (error) {
      reply.status(500).send({ error: 'Failed to analyze DCA performance' });
    }
  });

  app.get('/analysis/strategies', async (req, reply) => {
    try {
      const strategies = await analysisService.getTopPerformingStrategies();
      reply.send(strategies);
    } catch (error) {
      reply.status(500).send({ error: 'Failed to get top performing strategies' });
    }
  });

  telegramNotifier.addCommand('/analyze', async (msg) => {
    try {
      const strategies = await analysisService.getTopPerformingStrategies();
      const message = `
📊 *DCA Analysis Report*

🕒 *Best Times to Start DCA:*
${strategies.bestHours.map(h => `• ${h.hour}:00 UTC (${h.avgROI.toFixed(2)}% avg ROI, ${h.count} DCAs)`).join('\n')}

📅 *Best Days:*
${strategies.bestDays.map(d => `• ${getDayName(d.day)} (${d.avgROI.toFixed(2)}% avg ROI, ${d.count} DCAs)`).join('\n')}

💎 *Optimal Market Conditions:*
${strategies.optimalConditions.map(c => 
  `• MCap: ${c.mcapRange}, Price: ${c.priceAction}, Liq: ${c.liquidity}
   ROI: ${c.avgROI.toFixed(2)}% (${c.count} DCAs)`
).join('\n')}`;

      await telegramNotifier.sendAdminNotification(message);
    } catch (error) {
      console.error('Error running analysis:', error);
      await telegramNotifier.sendAdminNotification('❌ Error running analysis');
    }
  });

  async function processTransaction(tx: any) {
    try {
      const dcaEvents = tx.sfm_meta?.events?.[DCA_PROGRAM_ID] || [];
      const openEvent = dcaEvents.find((event: any) => event.name === 'Opened');
      const closeEvent = dcaEvents.find((event: any) => event.name === 'Closed');

      if (openEvent) {
        const data = openEvent.data;
        const signature = tx.signature || tx.transaction?.transaction?.signatures?.[0] || 'unknown';

        const isNew = await redisService.checkAndSetProcessed(signature);
        if (!isNew) return;

        const dcaEvent: DcaEvent = {
          signature,
          userKey: new PublicKey(data.userKey),
          dcaKey: new PublicKey(data.dcaKey),
          inDeposited: BigInt(data.inDeposited),
          inputMint: new PublicKey(data.inputMint),
          outputMint: new PublicKey(data.outputMint),
          cycleFrequency: parseInt(data.cycleFrequency),
          inAmountPerCycle: BigInt(data.inAmountPerCycle),
          createdAt: parseInt(data.createdAt) * 1000
        };

        await sendTelegramNotification(dcaEvent);
      } else if (closeEvent) {
        console.log("DCA CLOSE:  ", closeEvent.data, tx.signature)
        await handleCloseEvent(closeEvent.data, tx.signature);
      }
    } catch (error) {
      console.error('Error processing transaction:', error);
    }
  }

  async function handleCloseEvent(data: any, signature: string) {
    try {
      const dcaKey = new PublicKey(data.dcaKey).toBase58();
      
      // Get DCA order from MongoDB first
      const dcaOrder = await mongoService.getDcaOrder(dcaKey);
      if (!dcaOrder) {
        console.log(`DCA order not found in MongoDB: ${dcaKey}`);
        return;
      }

      // Update MongoDB with close data
      await mongoService.closeDcaOrder(dcaKey, {
        totalInWithdrawn: data.totalInWithdrawn,
        totalOutWithdrawn: data.totalOutWithdrawn,
        unfilledAmount: data.unfilledAmount,
        userClosed: data.userClosed
      });

      // Get stored info from Redis as fallback
      const storedInfo = await redisService.getDcaInfo(dcaKey);
      let chatId = storedInfo?.chatId;
      let messageId = storedInfo?.messageId;

      // If Redis info is missing, get subscribers from Redis and send as new message
      if (!chatId || !messageId) {
        const subscribers = await redisService.getAllTelegramUsers();
        if (subscribers.length === 0) {
          console.log('No subscribers found for notifications');
          return;
        }
        chatId = subscribers[0]; // Send to first subscriber (usually admin)
      }

      const duration = Math.floor((Date.now() - dcaOrder.createdAt) / 1000);
      const durationText = formatDuration(duration);

      const totalBuys = Math.floor(Number(dcaOrder.inDeposited) / Number(dcaOrder.inAmountPerCycle));

      const closeMessage = `
━━━━━━━━━━━━━━━━━
🔚 *DCA Position Closed*

⏱ *Duration:* ${durationText}
🎯 *Total Buys:* ${totalBuys}
${data.userClosed ? '👤 *Closed by user*' : '✅ *Completed*'}
💰 *Total In:* ${(Number(data.totalInWithdrawn) / 1e6).toFixed(2)}
💰 *Total Out:* ${(Number(data.totalOutWithdrawn) / 1e6).toFixed(2)}
💰 *Unfilled:* ${(Number(data.unfilledAmount) / 1e6).toFixed(2)}

🔍 [Close Transaction](https://solscan.io/tx/${signature})
━━━━━━━━━━━━━━━━━`;

      try {
        if (messageId) {
          // Try to send as reply if we have the original message ID
          await telegramNotifier.sendCloseNotification(closeMessage, chatId, messageId);
        } else {
          // Send as new message if we don't have the original message ID
          await telegramNotifier.sendNotification({
            text: closeMessage,
            buttons: [[
              { text: 'Transaction', url: `https://solscan.io/tx/${signature}` }
            ]]
          });
        }
      } catch (error: any) {
        console.error('Error sending close notification:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        console.error(`Failed to send close notification: ${errorMessage}`);
      }

      // Clean up Redis data if it exists
      if (storedInfo) {
        await redisService.removeDcaInfo(dcaKey);
      }

    } catch (error: any) {
      console.error('Error handling close event:', error);
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      console.error(`Failed to handle close event: ${errorMessage}`);
    }
  }

  function formatDuration(seconds: number): string {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);

    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);

    return parts.join(' ') || '< 1m';
  }

  function formatMarketValue(value: number): string {
    if (!value) return '$0';
    
    if (value >= 1000000) {
      return `$${(value / 1000000).toFixed(2)}M`;
    } else {
      return `$${(value / 1000).toFixed(0)}K`;
    }
  }

  async function sendTelegramNotification(event: DcaEvent) {
    const outputToken = event.outputMint.toBase58();
    const inputToken = event.inputMint.toBase58();
    
    // Check if token is excluded
    const isExcluded = await redisService.isTokenExcluded(outputToken);
    if (isExcluded) {
      console.log(`Skipping excluded token: ${outputToken}`);
      return;
    }

    let tokenInfo = await redisService.getTokenInfo(outputToken);
    let tokenFullInfo = await redisService.getTokenFullInfo(outputToken);
    let inputTokenInfo = await redisService.getTokenInfo(inputToken);

    // Fetch token info if not in cache
    if (!tokenInfo || !tokenFullInfo) {
      const dexscreenerData = await dexscreenerService.getTokenInfo(outputToken);
      if (dexscreenerData) {
        tokenInfo = dexscreenerData.basic;
        tokenFullInfo = dexscreenerData.full;
        await redisService.setTokenInfo(outputToken, tokenInfo, tokenFullInfo);
        // Save metrics to MongoDB
        await mongoService.saveTokenMetrics(outputToken, dexscreenerData);
      }
    }

    // Get input token info for USD conversion
    if (!inputTokenInfo) {
      const dexscreenerData = await dexscreenerService.getTokenInfo(inputToken);
      if (dexscreenerData) {
        inputTokenInfo = dexscreenerData.basic;
        await redisService.setTokenInfo(inputToken, dexscreenerData.basic, dexscreenerData.full);
      }
    }

    // Check input amounts
    const decimals = (inputToken === SOL_MINT ? 1e9 : 1e6);
    const inputAmount = Number(event.inDeposited);
    
    if (inputToken === SOL_MINT) {
      // Check SOL amount
      if (inputAmount < MIN_SOL_AMOUNT || inputAmount > MAX_SOL_AMOUNT) {
        console.log(`Skipping DCA: SOL amount outside bounds (${inputAmount / 1e9} SOL)`);
        return;
      }
    } else if (inputTokenInfo?.price) {
      // Check USD value for other tokens
      const usdValue = (inputAmount / decimals) * inputTokenInfo.price;
      if (usdValue < MIN_TOKEN_AMOUNT_USD || usdValue > MAX_TOKEN_AMOUNT_USD) {
        console.log(`Skipping DCA: Token amount outside bounds ($${usdValue.toFixed(2)})`);
        return;
      }
    }

    // Check market cap and FDV thresholds
    if (tokenInfo) {
      const mcapTooLow = tokenInfo.mc < MIN_MARKET_VALUE;
      const mcapTooHigh = tokenInfo.mc > MAX_MARKET_VALUE;
      const fdvTooLow = tokenInfo.fdv < MIN_MARKET_VALUE;
      const fdvTooHigh = tokenInfo.fdv > MAX_MARKET_VALUE;

      if (mcapTooLow || mcapTooHigh || fdvTooLow || fdvTooHigh) {
        console.log(`Skipping token ${outputToken} due to market metrics:
          MCAP: ${tokenInfo.mc} (min: ${MIN_MARKET_VALUE}, max: ${MAX_MARKET_VALUE})
          FDV: ${tokenInfo.fdv} (min: ${MIN_MARKET_VALUE}, max: ${MAX_MARKET_VALUE})`);
        return;
      }
    }

    const tokenCount = await redisService.incrementTokenCount(outputToken);

    const frequencyInHours = event.cycleFrequency / 3600;
    const frequencyText = frequencyInHours < 1 
      ? `Every ${Math.round(frequencyInHours * 60)} minutes`
      : `Every ${frequencyInHours.toFixed(2)} hours`;

    // Handle decimals based on input token
    //const decimals = inputToken === SOL_MINT ? 1e9 : 1e6;
    const totalBuys = Math.floor(Number(event.inDeposited) / Number(event.inAmountPerCycle));
    const formattedAmount = (Number(event.inDeposited) / decimals).toFixed(2);

    // Calculate USD value
    let usdValue = 0;
    if (inputTokenInfo?.price) {
      usdValue = (Number(event.inDeposited) / decimals) * inputTokenInfo.price;
    }

    const headerEmoji = tokenCount > 5 ? '🔥' : '🔄';

    // Get whale information
    const whaleInfo = await heliusService.getWhaleInfo(
      event.userKey.toBase58(),
      event.outputMint.toBase58()
    );

    const whaleSection = whaleInfo.isWhale ? `
🐋 *Whale Alert:*
${whaleInfo.tokens.map(token => 
  `• ${token.token_name}: $${token.total_price.toLocaleString()}`
).join('\n')}
` : '';

    const messageText = `
━━━━━━━━━━━━━━━━━
${headerEmoji} *New DCA Position*${whaleInfo.isWhale ? ' 🐋' : ''}

👤 *Wallet:* \`${event.userKey.toBase58()}\`
📈 *CA:* \`${event.outputMint.toBase58()}\`

💰 *Amount:* ${formattedAmount} ${inputToken === SOL_MINT ? 'SOL' : inputTokenInfo?.symbol || 'Tokens'} ($${usdValue.toLocaleString(undefined, {maximumFractionDigits: 2})}) ➜ ${tokenInfo ? `${tokenInfo.name} (${tokenInfo.symbol})` : outputToken}
⏱ *Frequency:* ${frequencyText}
🎯 *Total Buys:* ${totalBuys}
📊 *DCA Count:* #${tokenCount} for this token
${whaleSection}
💎 *Market Metrics:*
• MC: ${tokenInfo ? formatMarketValue(tokenInfo.mc) : 'N/A'}
• FDV: ${tokenInfo ? formatMarketValue(tokenInfo.fdv) : 'N/A'}
• Price: $${tokenInfo?.price.toFixed(6) || 'N/A'}
${tokenFullInfo ? `• 24h: ${tokenFullInfo.priceChange24h.toFixed(2)}%` : ''}
${tokenFullInfo ? `• Liq: ${formatMarketValue(tokenFullInfo.liquidity)}` : ''}
━━━━━━━━━━━━━━━━━`;

    // Create buttons array - simplified version
    const buttons = [
      [
        { text: 'Transaction', url: `https://solscan.io/tx/${event.signature}` },
        { text: 'User', url: `https://solscan.io/account/${event.userKey.toBase58()}` }
      ],
      [
        { text: 'Birdeye', url: `https://birdeye.so/token/${outputToken}?chain=solana` },
        { text: 'DexScreener', url: `https://dexscreener.com/solana/${outputToken}` }
      ]
    ];

    // Store DCA info with verification
    const result = await telegramNotifier.sendNotification({
      text: messageText,
      buttons: buttons
    });

    if (result) {
      const dcaKey = event.dcaKey.toBase58();
      
      // Store in Redis
      const dcaInfo = {
        messageId: result.messageId,
        chatId: result.chatId,
        startTime: Date.now(),
        totalBuys: totalBuys
      };
      
      try {
        await redisService.storeDcaInfo(dcaKey, dcaInfo);
        // Verify storage
        const storedInfo = await redisService.getDcaInfo(dcaKey);
        if (!storedInfo) {
          console.error(`Failed to verify Redis storage for DCA: ${dcaKey}`);
          await telegramNotifier.sendAdminNotification(`⚠️ Failed to store DCA info in Redis: ${dcaKey}`);
        }
      } catch (error: any) {
        console.error('Error storing DCA info in Redis:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await telegramNotifier.sendAdminNotification(`⚠️ Error storing DCA in Redis: ${dcaKey}\nError: ${errorMessage}`);
      }

      // Store in MongoDB
      try {
        await mongoService.saveDcaOrder(event, inputTokenInfo, tokenFullInfo, usdValue);
        // Verify storage
        const storedOrder = await mongoService.getDcaOrder(dcaKey);
        if (!storedOrder) {
          console.error(`Failed to verify MongoDB storage for DCA: ${dcaKey}`);
          await telegramNotifier.sendAdminNotification(`⚠️ Failed to store DCA info in MongoDB: ${dcaKey}`);
        }
      } catch (error: any) {
        console.error('Error storing DCA info in MongoDB:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        await telegramNotifier.sendAdminNotification(`⚠️ Error storing DCA in MongoDB: ${dcaKey}\nError: ${errorMessage}`);
      }
    }
  }

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}

function getDayName(day: number): string {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day];
}
