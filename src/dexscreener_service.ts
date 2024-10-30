import axios from 'axios';

export interface TokenInfo {
  symbol: string;
  name: string;
  mc: number;
  fdv: number;
  price: number;
}

export interface TokenFullInfo {
  symbol: string;
  name: string;
  mc: number;
  fdv: number;
  price: number;
  liquidity: number;
  volume24h: number;
  priceChange24h: number;
  decimals: number;
  holder: number;
  supply: number;
  twitter?: string;
  telegram?: string;
  website?: string;
}

export class DexscreenerService {
  private readonly axiosInstance;

  constructor() {
    this.axiosInstance = axios.create({
      baseURL: 'https://api.dexscreener.com/latest/dex',
      timeout: 5000
    });
  }

  async getTokenInfo(address: string): Promise<{ basic: TokenInfo, full: TokenFullInfo } | null> {
    try {
      const response = await this.axiosInstance.get(`/tokens/${address}`);

      if (response.data.pairs && response.data.pairs.length > 0) {
        // Get the pair with highest liquidity
        const pair = response.data.pairs.sort((a: any, b: any) => 
          (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0)
        )[0];

        return {
          basic: {
            symbol: pair.baseToken.symbol || 'Unknown',
            name: pair.baseToken.name || 'Unknown Token',
            mc: parseFloat(pair.marketCap || '0'),
            fdv: parseFloat(pair.fdv || '0'),
            price: parseFloat(pair.priceUsd || '0')
          },
          full: {
            symbol: pair.baseToken.symbol || 'Unknown',
            name: pair.baseToken.name || 'Unknown Token',
            mc: parseFloat(pair.marketCap || '0'),
            fdv: parseFloat(pair.fdv || '0'),
            price: parseFloat(pair.priceUsd || '0'),
            liquidity: pair.liquidity?.usd || 0,
            volume24h: parseFloat(pair.volume?.h24 || '0'),
            priceChange24h: parseFloat(pair.priceChange?.h24 || '0'),
            decimals: parseInt(pair.baseToken.decimals || '0'),
            holder: 0,
            supply: parseFloat(pair.baseToken.address || '0'),
            twitter: pair.baseToken?.twitter,
            telegram: pair.baseToken?.telegram,
            website: pair.baseToken?.website
          }
        };
      }
      return null;
    } catch (error: any) {
      console.error('Error fetching token info:', error.message);
      return null;
    }
  }
} 