import express from 'express';
import { DcaEvent } from './types';
import { PublicKey } from '@solana/web3.js';
import { TelegramNotifier } from './telegram_bot';
import { RedisService } from './redis_service';
import { DexscreenerService, TokenInfo } from './dexscreener_service';
import { HeliusService } from './helius_service';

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
const MIN_SOL_AMOUNT = 20 * 1e9;
const MAX_SOL_AMOUNT = 400 * 1e9;

const HELIUS_API_KEY = process.env.HELIUS_API_KEY || '';

export function startWebhookServer(port: number, telegramNotifier: TelegramNotifier) {
  const redisService = new RedisService();
  const dexscreenerService = new DexscreenerService();
  const heliusService = new HeliusService(HELIUS_API_KEY, redisService);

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

  async function processTransaction(tx: any) {
    try {
      const dcaEvents = tx.sfm_meta?.events?.[DCA_PROGRAM_ID] || [];
      const openEvent = dcaEvents.find((event: any) => event.name === 'Opened');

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
      }
    } catch (error) {
      console.error('Error processing transaction:', error);
    }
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

    // Fetch token info if not in cache
    if (!tokenInfo || !tokenFullInfo) {
      const dexscreenerData = await dexscreenerService.getTokenInfo(outputToken);
      if (dexscreenerData) {
        tokenInfo = dexscreenerData.basic;
        tokenFullInfo = dexscreenerData.full;
        await redisService.setTokenInfo(outputToken, tokenInfo, tokenFullInfo);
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

    let inputTokenInfo = null;

    // Get input token info for USD conversion
    if (inputToken === SOL_MINT) {
      const solData = await dexscreenerService.getTokenInfo('8HoQnePLqPj4M7PUDzfw8e3Ymdwgc7NLGnaTUapubyvu');
      if (solData) {
        inputTokenInfo = solData.basic;
      }
    } else {
      inputTokenInfo = await redisService.getTokenInfo(inputToken);
      if (!inputTokenInfo) {
        const dexscreenerData = await dexscreenerService.getTokenInfo(inputToken);
        if (dexscreenerData) {
          inputTokenInfo = dexscreenerData.basic;
        }
      }
    }

    const tokenCount = await redisService.incrementTokenCount(outputToken);

    const frequencyInHours = event.cycleFrequency / 3600;
    const frequencyText = frequencyInHours < 1 
      ? `Every ${Math.round(frequencyInHours * 60)} minutes`
      : `Every ${frequencyInHours.toFixed(2)} hours`;

    // Handle decimals based on input token
    const decimals = inputToken === SOL_MINT ? 1e9 : 1e6;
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

    await telegramNotifier.sendNotification({
      text: messageText,
      buttons: buttons
    });
  }

  app.listen(port, () => {
    console.log(`Webhook server listening on port ${port}`);
  });
}
