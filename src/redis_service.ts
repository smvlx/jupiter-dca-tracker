import Redis from 'ioredis';

export class RedisService {
  private client: Redis;

  constructor() {
    this.client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379');
    
    this.client.on('error', (err: Error) => console.log('Redis Client Error', err));
    this.client.on('connect', () => console.log('Connected to Redis'));
  }

  async incrementTokenCount(outputToken: string): Promise<number> {
    const count = await this.client.incr(`token:${outputToken}`);
    return count;
  }

  async getTokenCount(outputToken: string): Promise<number> {
    const count = await this.client.get(`token:${outputToken}`);
    return count ? parseInt(count) : 0;
  }
} 