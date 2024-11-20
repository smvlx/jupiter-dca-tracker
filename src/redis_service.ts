import Redis from 'ioredis';
import { TokenInfo, TokenFullInfo } from './dexscreener_service';
import { StoredDcaInfo } from './types';

require('dotenv').config();
export class RedisService {
  private client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      password: process.env.REDIS_PASSWORD
    });
    
    this.client.on('error', err => console.log('Redis Client Error', err));
    this.client.on('connect', () => console.log('Connected to Redis'));

    // Initialize excluded tokens if not exists
    this.initializeExcludedTokens();
  }

  private async initializeExcludedTokens() {
    const exists = await this.client.exists('excluded_tokens');
    if (!exists) {
      const defaultExcluded = [
        'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',
        'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1',
        'jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v',
        'HUBsveNpjo5pWqNkH57QzxjQASdTVXcSK7bVKTSZtcSX',
        'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So'
      ];
      await this.client.sadd('excluded_tokens', defaultExcluded);
    }
  }

  async addExcludedToken(token: string): Promise<boolean> {
    const result = await this.client.sadd('excluded_tokens', token);
    return result === 1;
  }

  async removeExcludedToken(token: string): Promise<boolean> {
    const result = await this.client.srem('excluded_tokens', token);
    return result === 1;
  }

  async getExcludedTokens(): Promise<string[]> {
    return await this.client.smembers('excluded_tokens');
  }

  async isTokenExcluded(token: string): Promise<boolean> {
    const result = await this.client.sismember('excluded_tokens', token);
    return result === 1;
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

  async get(key: string): Promise<string | null> {
    return await this.client.get(key);
  }

  async set(key: string, value: string, expirationSeconds?: number): Promise<'OK'> {
    if (expirationSeconds) {
      return await this.client.set(key, value, 'EX', expirationSeconds);
    }
    return await this.client.set(key, value);
  }

  async addTelegramUser(chatId: number): Promise<void> {
    await this.client.sadd('telegram:subscribers', chatId.toString());
  }

  async removeTelegramUser(chatId: number): Promise<void> {
    await this.client.srem('telegram:subscribers', chatId.toString());
  }

  async getAllTelegramUsers(): Promise<number[]> {
    const users = await this.client.smembers('telegram:subscribers');
    return users.map(id => parseInt(id));
  }

  async isTelegramUserSubscribed(chatId: number): Promise<number> {
    return await this.client.sismember('telegram:subscribers', chatId.toString());
  }

  async storeDcaInfo(dcaKey: string, info: StoredDcaInfo): Promise<void> {
    await this.client.set(`dca:${dcaKey}`, JSON.stringify(info), 'EX', 30 * 24 * 60 * 60); // 30 days expiry
  }

  async getDcaInfo(dcaKey: string): Promise<StoredDcaInfo | null> {
    const data = await this.client.get(`dca:${dcaKey}`);
    return data ? JSON.parse(data) : null;
  }

  async removeDcaInfo(dcaKey: string): Promise<void> {
    await this.client.del(`dca:${dcaKey}`);
  }
}