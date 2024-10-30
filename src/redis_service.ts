import Redis from 'ioredis';
import { TokenInfo, TokenFullInfo } from './dexscreener_service';

require('dotenv').config();
export class RedisService {
  private client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      password: process.env.REDIS_PASSWORD
    });
    
    this.client.on('error', err => console.log('Redis Client Error', err));
    this.client.on('connect', () => console.log('Connected to Redis'));
  }

  async incrementTokenCount(outputToken: string): Promise<number> {
    const count = await this.client.incr(`token:${outputToken}:count`);
    return count;
  }

  async getTokenCount(outputToken: string): Promise<number> {
    const count = await this.client.get(`token:${outputToken}:count`);
    return count ? parseInt(count) : 0;
  }

  async checkAndSetProcessed(signature: string): Promise<boolean> {
    const key = `processed:${signature}`;
    const result = await this.client.set(key, '1', 'EX', 300, 'NX');
    return result === 'OK';
  }

  async getTokenInfo(address: string): Promise<TokenInfo | null> {
    const key = `token:${address}:info`;
    const cached = await this.client.get(key);
    if (cached) {
      return JSON.parse(cached);
    }
    return null;
  }

  async getTokenFullInfo(address: string): Promise<TokenFullInfo | null> {
    const key = `token:${address}:full_info`;
    const cached = await this.client.get(key);
    if (cached) {
      return JSON.parse(cached);
    }
    return null;
  }

  async setTokenInfo(address: string, info: TokenInfo, fullInfo: TokenFullInfo): Promise<void> {
    const basicKey = `token:${address}:info`;
    const fullKey = `token:${address}:full_info`;
    
    // Store both basic and full info
    await Promise.all([
      this.client.set(basicKey, JSON.stringify(info), 'EX', 3600),
      this.client.set(fullKey, JSON.stringify(fullInfo), 'EX', 3600)
    ]);

    // Store historical data
    const timestamp = Date.now();
    const historicalKey = `token:${address}:history:${timestamp}`;
    await this.client.set(historicalKey, JSON.stringify({
      price: fullInfo.price,
      mc: fullInfo.mc,
      liquidity: fullInfo.liquidity,
      volume24h: fullInfo.volume24h,
      timestamp
    }), 'EX', 86400 * 7); // Keep history for 7 days
  }
} 