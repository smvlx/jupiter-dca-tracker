import { DexscreenerService, TokenFullInfo } from './dexscreener_service';
import { HeliusService } from './helius_service';
import { RugCheckService, RugCheckReport } from './rugcheck_service';

interface DCAMetrics {
  tokenMetrics: {
    price: number;
    priceChange24h: number;
    liquidity: number;
    volume24h: number;
    volumeToLiquidity: number;    // Higher ratio might indicate manipulation
    mcToLiquidity: number;        // Market Cap to Liquidity ratio
  };
  walletMetrics: {
    isWhale: boolean;
    portfolioStrength: number;    // 0-100 score based on wallet holdings
    whaleActivity: {
      totalWhales: number;
      whaleAccumulation: boolean;
    };
  };
  dcaPatterns: {
    pattern: 'accumulation' | 'distribution' | 'fomo';
    riskScore: number;           // 0-100, higher = riskier
    confidence: number;          // 0-100
    averageBuySize: number;
    buyFrequency: number;
    totalDCACount: number;
  };
  rugcheckMetrics: {
    overallScore: number;
    risks: any[];
    riskLevel: 'low' | 'medium' | 'high';
  };
}

interface DCARiskAssessment {
  overallRisk: number;           // 0-100
  riskFactors: {
    liquidityRisk: number;
    whaleRisk: number;
    priceActionRisk: number;
    dcaPatternRisk: number;
  };
  warnings: string[];
}

export class DCAAnalyzer {
  constructor(
    private dexscreener: DexscreenerService,
    private helius: HeliusService,
    private rugcheck: RugCheckService
  ) {}

  private calculateLiquidityRisk(tokenInfo: TokenFullInfo): number {
    const volumeToLiquidity = tokenInfo.volume24h / tokenInfo.liquidity;
    const mcToLiquidity = tokenInfo.mc / tokenInfo.liquidity;
    
    let risk = 0;
    // Higher volume than liquidity might indicate manipulation
    if (volumeToLiquidity > 1) risk += 30;
    // Very high MC compared to liquidity is risky
    if (mcToLiquidity > 10) risk += 30;
    // Low liquidity is risky
    if (tokenInfo.liquidity < 100000) risk += 40;
    
    return Math.min(risk, 100);
  }

  private async analyzeDCAPattern(
    dcaEvents: Array<{ timestamp: number; amount: number }>,
    tokenInfo: TokenFullInfo
  ): Promise<DCARiskAssessment> {
    const timeWindows = this.groupDCAsByTimeWindow(dcaEvents);
    const recentWindow = timeWindows[timeWindows.length - 1];
    
    const warnings: string[] = [];
    let patternRisk = 0;

    // Check for FOMO pattern
    if (recentWindow.count > timeWindows[timeWindows.length - 2].count * 2) {
      patternRisk += 40;
      warnings.push("Sudden increase in DCA activity detected");
    }

    // Price action correlation
    if (tokenInfo.priceChange24h > 30 && recentWindow.count > 5) {
      patternRisk += 30;
      warnings.push("High DCA activity during significant price increase");
    }

    return {
      overallRisk: patternRisk,
      riskFactors: {
        liquidityRisk: this.calculateLiquidityRisk(tokenInfo),
        whaleRisk: 0, // To be implemented
        priceActionRisk: Math.max(0, tokenInfo.priceChange24h),
        dcaPatternRisk: patternRisk
      },
      warnings
    };
  }

  private groupDCAsByTimeWindow(dcaEvents: Array<{ timestamp: number; amount: number }>) {
    // Group DCAs into 24-hour windows
    const windows: Array<{ timestamp: number; count: number; totalAmount: number }> = [];
    // Implementation here
    return windows;
  }

  private async analyzeRugCheckReport(report: RugCheckReport): Promise<{
    riskLevel: 'low' | 'medium' | 'high';
    adjustedRisk: number;
  }> {
    if (!report) return { riskLevel: 'high', adjustedRisk: 100 };

    // Analyze risk levels
    const riskLevel = report.score <= 30 ? 'low' 
                   : report.score <= 70 ? 'medium' 
                   : 'high';

    // Adjust risk based on specific risk factors
    let adjustedRisk = report.score;
    const criticalRisks = report.risks.filter(risk => 
      risk.level === 'error' || risk.score > 80
    );

    if (criticalRisks.length > 0) {
      adjustedRisk = Math.max(adjustedRisk, 90);
    }

    return { riskLevel, adjustedRisk };
  }

  private calculateCombinedRisk(
    dcaRisk: DCARiskAssessment,
    rugcheckRisk: number
  ): number {
    // Weight the risks (adjust weights as needed)
    const weights = {
      dca: 0.4,
      rugcheck: 0.6
    };

    return (dcaRisk.overallRisk * weights.dca) + 
           (rugcheckRisk * weights.rugcheck);
  }

  async analyzeToken(
    tokenAddress: string,
    dcaEvents: Array<{ timestamp: number; amount: number; walletAddress: string }>
  ): Promise<DCAMetrics | null> {
    try {
      const [tokenInfo, rugcheckReport] = await Promise.all([
        this.dexscreener.getTokenInfo(tokenAddress),
        this.rugcheck.getTokenReport(tokenAddress)
      ]);

      if (!tokenInfo) return null;

      const rugcheckAnalysis = await this.analyzeRugCheckReport(rugcheckReport);

      // Analyze whale activity
      const uniqueWallets = [...new Set(dcaEvents.map(e => e.walletAddress))];
      const whaleData = await Promise.all(
        uniqueWallets.map(wallet => 
          this.helius.getWhaleInfo(wallet, tokenAddress)
        )
      );

      const whaleCount = whaleData.filter(data => data.isWhale).length;

      return {
        tokenMetrics: {
          price: tokenInfo.full.price,
          priceChange24h: tokenInfo.full.priceChange24h,
          liquidity: tokenInfo.full.liquidity,
          volume24h: tokenInfo.full.volume24h,
          volumeToLiquidity: tokenInfo.full.volume24h / tokenInfo.full.liquidity,
          mcToLiquidity: tokenInfo.full.mc / tokenInfo.full.liquidity
        },
        walletMetrics: {
          isWhale: whaleCount > 0,
          portfolioStrength: this.calculatePortfolioStrength(whaleData),
          whaleActivity: {
            totalWhales: whaleCount,
            whaleAccumulation: this.isWhaleAccumulating(dcaEvents, whaleData)
          }
        },
        dcaPatterns: {
          pattern: this.determineDCAPattern(dcaEvents, tokenInfo.full),
          riskScore: 0, // To be calculated
          confidence: 0, // To be calculated
          averageBuySize: this.calculateAverageBuySize(dcaEvents),
          buyFrequency: this.calculateBuyFrequency(dcaEvents),
          totalDCACount: dcaEvents.length
        },
        rugcheckMetrics: {
          overallScore: rugcheckReport?.score || 100,
          risks: rugcheckReport?.risks || [],
          riskLevel: rugcheckAnalysis.riskLevel
        }
      };
    } catch (error) {
      console.error('Error in DCA analysis:', error);
      return null;
    }
  }

  private calculatePortfolioStrength(whaleData: any[]): number {
    // Implementation here
    return 0;
  }

  private isWhaleAccumulating(dcaEvents: any[], whaleData: any[]): boolean {
    // Implementation here
    return false;
  }

  private determineDCAPattern(
    dcaEvents: any[], 
    tokenInfo: TokenFullInfo
  ): 'accumulation' | 'distribution' | 'fomo' {
    // Implementation here
    return 'accumulation';
  }

  private calculateAverageBuySize(dcaEvents: any[]): number {
    // Implementation here
    return 0;
  }

  private calculateBuyFrequency(dcaEvents: any[]): number {
    // Implementation here
    return 0;
  }
} 