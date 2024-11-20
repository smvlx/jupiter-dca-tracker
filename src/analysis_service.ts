import { MongoService } from './mongo_service';

interface TimePatterns {
  bestHours: { hour: number; avgROI: number; count: number }[];
  bestDays: { day: number; avgROI: number; count: number }[];
}

interface MarketPatterns {
  optimal: {
    mcapRange: string;
    priceAction: string;
    liquidity: string;
    avgROI: number;
    count: number;
  }[];
}

interface DcaOrder {
  outputMint: string;
  createdAt: number;
  closedAt?: number;
  totalInWithdrawn?: string;
  totalOutWithdrawn?: string;
  performance?: {
    totalROI?: number;
    marketConditions?: {
      mcapAtEntry?: number;
      priceAction24h?: number;
      liquidityAtEntry?: number;
    };
  };
}

export class AnalysisService {
  constructor(private mongoService: MongoService) {}

  private analyzeTimePatterns(dcaOrders: any[]): TimePatterns {
    const hourlyStats = new Array(24).fill(null).map(() => ({ roi: 0, count: 0 }));
    const dailyStats = new Array(7).fill(null).map(() => ({ roi: 0, count: 0 }));

    dcaOrders.forEach(order => {
      const hour = new Date(order.createdAt).getHours();
      const day = new Date(order.createdAt).getDay();
      const roi = order.performance?.totalROI || 0;

      hourlyStats[hour].roi += roi;
      hourlyStats[hour].count++;
      dailyStats[day].roi += roi;
      dailyStats[day].count++;
    });

    const bestHours = hourlyStats
      .map((stat, hour) => ({
        hour,
        avgROI: stat.count > 0 ? stat.roi / stat.count : 0,
        count: stat.count
      }))
      .sort((a, b) => b.avgROI - a.avgROI)
      .slice(0, 5);

    const bestDays = dailyStats
      .map((stat, day) => ({
        day,
        avgROI: stat.count > 0 ? stat.roi / stat.count : 0,
        count: stat.count
      }))
      .sort((a, b) => b.avgROI - a.avgROI);

    return { bestHours, bestDays };
  }

  private analyzeMarketConditions(dcaOrders: any[]): MarketPatterns {
    const conditions = dcaOrders.map(order => ({
      mcapRange: this.getMcapRange(order.performance?.marketConditions?.mcapAtEntry),
      priceAction: this.getPriceActionCategory(order.performance?.marketConditions?.priceAction24h),
      liquidity: this.getLiquidityRange(order.performance?.marketConditions?.liquidityAtEntry),
      roi: order.performance?.totalROI || 0
    }));

    const groupedConditions = conditions.reduce((acc: any, curr) => {
      const key = `${curr.mcapRange}|${curr.priceAction}|${curr.liquidity}`;
      if (!acc[key]) {
        acc[key] = { roi: 0, count: 0 };
      }
      acc[key].roi += curr.roi;
      acc[key].count++;
      return acc;
    }, {});

    const optimal = Object.entries(groupedConditions)
      .map(([key, value]: [string, any]) => {
        const [mcapRange, priceAction, liquidity] = key.split('|');
        return {
          mcapRange,
          priceAction,
          liquidity,
          avgROI: value.count > 0 ? value.roi / value.count : 0,
          count: value.count
        };
      })
      .sort((a, b) => b.avgROI - a.avgROI)
      .slice(0, 5);

    return { optimal };
  }

  private getMcapRange(mcap: number): string {
    if (!mcap) return 'unknown';
    if (mcap < 1000000) return '<1M';
    if (mcap < 5000000) return '1M-5M';
    if (mcap < 10000000) return '5M-10M';
    return '>10M';
  }

  private getPriceActionCategory(priceChange: number): string {
    if (!priceChange) return 'unknown';
    if (priceChange < -20) return 'deep_dump';
    if (priceChange < 0) return 'dump';
    if (priceChange > 20) return 'pump';
    return 'sideways';
  }

  private getLiquidityRange(liquidity: number): string {
    if (!liquidity) return 'unknown';
    if (liquidity < 50000) return '<50K';
    if (liquidity < 100000) return '50K-100K';
    if (liquidity < 500000) return '100K-500K';
    return '>500K';
  }

  async analyzeDcaPerformance(dcaKey: string) {
    const order = await this.mongoService.getDcaOrder(dcaKey);
    if (!order || !order.outputMint || !order.createdAt) return null;

    const timeframe = order.closedAt ? order.closedAt - order.createdAt : 24 * 60 * 60 * 1000;
    
    const metrics = await this.mongoService.getTokenMetricsHistory(
      order.outputMint,
      timeframe
    );

    const performance = {
      entryPrice: metrics?.[0]?.metrics?.price || 0,
      exitPrice: metrics?.[metrics.length - 1]?.metrics?.price || 0,
      totalROI: 0,
      roiPerDay: 0,
      timeOfFirstBuy: order.createdAt,
      buyTiming: {
        hourOfDay: new Date(order.createdAt).getHours(),
        dayOfWeek: new Date(order.createdAt).getDay(),
      },
      marketConditions: {
        priceAction24h: metrics[0]?.metrics?.priceChange24h || 0,
        volumeChange24h: 0, // Calculate from metrics history
        mcapAtEntry: metrics[0]?.metrics?.marketCap || 0,
        liquidityAtEntry: metrics[0]?.metrics?.liquidity || 0
      }
    };

    // Calculate ROI
    if (order.totalOutWithdrawn && order.totalInWithdrawn) {
      const totalIn = Number(order.totalInWithdrawn);
      const totalOut = Number(order.totalOutWithdrawn);
      performance.totalROI = ((totalOut - totalIn) / totalIn) * 100;
      
      const durationInDays = ((order.closedAt ?? Date.now()) - order.createdAt) / (24 * 60 * 60 * 1000);
      performance.roiPerDay = performance.totalROI / durationInDays;
    }

    // Update order with performance metrics
    await this.mongoService.updateDcaPerformance(dcaKey, performance);
    return performance;
  }

  async getTopPerformingStrategies() {
    // Analyze patterns in successful DCAs
    const successfulDcas = await this.mongoService.getDcaOrders({
      status: 'closed',
      'performance.totalROI': { $gt: 0 }
    });

    // Group by time patterns
    const timePatterns = this.analyzeTimePatterns(successfulDcas);
    
    // Group by market conditions
    const marketPatterns = this.analyzeMarketConditions(successfulDcas);

    return {
      bestHours: timePatterns.bestHours,
      bestDays: timePatterns.bestDays,
      optimalConditions: marketPatterns.optimal
    };
  }
} 