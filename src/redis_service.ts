import Redis from 'ioredis';

export class RedisService {
  private client: Redis;

  constructor() {
    const redisUrl = process.env.REDIS_URL;
    const redisPassword = process.env.REDIS_PASSWORD;

    if (!redisUrl || !redisPassword) {
      throw new Error('Redis URL and password must be provided');
    }

    this.client = new Redis({
      host: redisUrl.split(':')[0],
      port: parseInt(redisUrl.split(':')[1]),
      password: redisPassword,
      retryStrategy: (times: number) => {
        const delay = Math.min(times * 50, 2000);
        return delay;
      }
    });
    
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