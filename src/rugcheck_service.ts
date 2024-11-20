import axios from 'axios';

export interface RugCheckRisk {
  name: string;
  value: string;
  description: string;
  score: number;
  level: 'warn' | 'error' | 'info';
}

export interface RugCheckReport {
  tokenProgram: string;
  tokenType: string;
  risks: RugCheckRisk[];
  score: number;
}

export class RugCheckService {
  private readonly API_URL = 'https://api.rugcheck.xyz/v1/tokens';
  private readonly RATE_LIMIT_DELAY = 1000;

  async getTokenReport(tokenAddress: string): Promise<RugCheckReport | null> {
    try {
      const response = await axios.get(
        `${this.API_URL}/${tokenAddress}/report/summary`
      );
      
      await new Promise(resolve => setTimeout(resolve, this.RATE_LIMIT_DELAY));
      return response.data;
    } catch (error) {
      console.error('Error fetching RugCheck report:', error);
      return null;
    }
  }
} 