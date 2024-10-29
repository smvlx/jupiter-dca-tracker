import axios from 'axios';

require('dotenv').config();
export interface TokenInfo {
  symbol: string;
  name: string;
  mc: number;
  price: number;
}

export interface TokenFullInfo {
  symbol: string;
  name: string;
  mc: number;
  price: number;
  decimals: number;
  liquidity: number;
  volume24h: number;
  priceChange24h: number;
  holder: number;
  supply: number;
  website?: string;
  twitter?: string;
  discord?: string;
}

export class BirdeyeService {
  private readonly API_KEY: string;
  private readonly axiosInstance;

  constructor() {
    this.API_KEY = process.env.BIRDEYE_API_KEY || '';
    this.axiosInstance = axios.create({
      baseURL: 'https://public-api.birdeye.so',
      headers: {
        'accept': 'application/json',
        'X-API-KEY': this.API_KEY,
        'x-chain': 'solana'  // Required header for Birdeye API
      },
      timeout: 5000
    });
  }

  async getTokenInfo(address: string): Promise<{ basic: TokenInfo, full: TokenFullInfo } | null> {
    try {
      const response = await this.axiosInstance.get(`/defi/token_overview?address=${address}`);

      if (response.data.success) {
        const { data } = response.data;
        return {
          basic: {
            symbol: data.symbol || 'Unknown',
            name: data.name || 'Unknown Token',
            mc: data.mc || 0,
            price: data.price || 0
          },
          full: {
            symbol: data.symbol || 'Unknown',
            name: data.name || 'Unknown Token',
            mc: data.mc || 0,
            price: data.price || 0,
            decimals: data.decimals || 0,
            liquidity: data.liquidity || 0,
            volume24h: data.v24h || 0,
            priceChange24h: data.priceChange24hPercent || 0,
            holder: data.holder || 0,
            supply: data.supply || 0,
            website: data.extensions?.website,
            twitter: data.extensions?.twitter,
            discord: data.extensions?.discord
          }
        };
      }
      return null;
    } catch (error: any) {
      if (error.response?.status === 401) {
        console.error('Invalid Birdeye API key. Please check your API key configuration.');
      } else if (error.response?.status === 429) {
        console.error('Rate limit exceeded for Birdeye API.');
      } else {
        console.error('Error fetching token info:', error.message);
      }
      return null;
    }
  }
} 