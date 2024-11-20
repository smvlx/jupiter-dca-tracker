import axios from 'axios';
import { RedisService } from './redis_service';

export class HeliusService {
  private heliusUrl: string;
  private redisService: RedisService;

  constructor(apiKey: string, redisService: RedisService) {
    this.heliusUrl = `https://mainnet.helius-rpc.com/?api-key=${apiKey}`;
    this.redisService = redisService;
  }

  private async fetchWithRetry(options: any, retries = 5, delayMs = 5000) {
    for (let i = 0; i < retries; i++) {
      try {
        const response = await axios(this.heliusUrl, options);
        return response;
      } catch (error: any) {
        if (error.response?.status === 429) {
          const retryAfter = error.response.headers['retry-after'];
          const waitTime = retryAfter ? parseInt(retryAfter) * 1000 : delayMs;
          console.log(`Rate limit exceeded, retrying in ${waitTime}ms...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
        } else {
          throw error;
        }
      }
    }
    throw new Error("Max retries exceeded");
  }

  async getWhaleInfo(walletAddress: string, outputToken: string): Promise<{
    isWhale: boolean;
    tokens: Array<{
      token_name: string;
      total_price: number;
      token_address: string;
    }>;
  }> {
    // Check cache first
    const cachedData = await this.redisService.get(`whale:${walletAddress}`);
    if (cachedData) {
      return JSON.parse(cachedData);
    }

    const response = await this.fetchWithRetry({
      method: 'POST',
      headers: {
        "Content-Type": "application/json"
      },
      data: JSON.stringify({
        "jsonrpc": "2.0",
        "id": "text",
        "method": "searchAssets",
        "params": {
          "ownerAddress": walletAddress,
          "tokenType": "fungible"
        }
      }),
    });

    const tokens = response.data.result.items
      .filter((token: any) => token.content && token.content.metadata)
      .map((token: any) => {
        const tokenInfo = token.token_info || {};
        const priceInfo = tokenInfo.price_info || {};
        const balance = tokenInfo.balance || 0;
        const decimals = tokenInfo.decimals || 0;
        const pricePerToken = priceInfo.price_per_token || 0;
        const totalPrice = (balance / Math.pow(10, decimals)) * pricePerToken;

        return {
          token_name: token.content.metadata.name || "Unknown",
          token_symbol: token.content.metadata.symbol || "Unknown",
          token_address: token.id,
          total_price: totalPrice,
        };
      })
      .filter((token: any) => token.total_price >= 1000) // Only include tokens worth $1000+
      .sort((a: any, b: any) => b.total_price - a.total_price)
      .slice(0, 3); // Keep top 3 tokens

    const result = {
      isWhale: tokens.some((token: any) => token.total_price > 50000), // Consider whale if holding >$50k in any token
      tokens
    };

    // Cache the result for 1 hour
    await this.redisService.set(`whale:${walletAddress}`, JSON.stringify(result), 3600);

    return result;
  }
} 