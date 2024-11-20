import axios from 'axios';

export interface TokenInfo {
  name: string;
  symbol: string;
  price: number;
  mc: number;
  fdv: number;
}

export interface TokenFullInfo extends TokenInfo {
  priceChange24h: number;
  liquidity: number;
  volume24h: number;
  website?: string;
  twitter?: string;
  telegram?: string;
}

export class DexscreenerService {
  private readonly API_URL = 'https://api.dexscreener.com/latest/dex';
  private readonly RATE_LIMIT_DELAY = 1000; // 1 second delay between requests

  async getTokenInfo(address: string): Promise<{ basic: TokenInfo; full: TokenFullInfo } | null> {
    try {
      const response = await axios.get(`${this.API_URL}/tokens/${address}`);
      
      if (!response.data?.pairs || response.data.pairs.length === 0) {
        console.log(`No pairs found for token ${address}`);
        return null;
      }

      // Get the pair with highest liquidity
      const pairs = response.data.pairs;
      const mainPair = pairs.reduce((prev: any, current: any) => {
        return (prev.liquidity?.usd || 0) > (current.liquidity?.usd || 0) ? prev : current;
      });

      // Basic token info
      const basic: TokenInfo = {
        name: mainPair.baseToken.name,
        symbol: mainPair.baseToken.symbol,
        price: parseFloat(mainPair.priceUsd || '0'),
        mc: mainPair.marketCap || 0,
        fdv: mainPair.fdv || 0
      };

      // Full token info
      const full: TokenFullInfo = {
        ...basic,
        priceChange24h: mainPair.priceChange?.h24 || 0,
        liquidity: mainPair.liquidity?.usd || 0,
        volume24h: mainPair.volume?.h24 || 0,
      };

      // Add social links if available
      if (mainPair.info) {
        if (mainPair.info.websites?.[0]) {
          full.website = mainPair.info.websites[0];
        }
        if (mainPair.info.socials) {
          for (const social of mainPair.info.socials) {
            if (social.platform === 'twitter') {
              full.twitter = `https://twitter.com/${social.handle}`;
            } else if (social.platform === 'telegram') {
              full.telegram = `https://t.me/${social.handle}`;
            }
          }
        }
      }

      await new Promise(resolve => setTimeout(resolve, this.RATE_LIMIT_DELAY));
      return { basic, full };

    } catch (error) {
      console.error('Error fetching token info from Dexscreener:', error);
      return null;
    }
  }
} 