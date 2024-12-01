import mongoose from 'mongoose';
import { DcaEvent } from './types';
import { TokenInfo, TokenFullInfo } from './dexscreener_service';

require('dotenv').config();
// Token Metrics Schema
const tokenMetricsSchema = new mongoose.Schema({
  tokenAddress: String,
  timestamp: Number,
  metrics: {
    price: Number,
    priceChange24h: Number,
    marketCap: Number,
    fdv: Number,
    liquidity: Number,
    volume24h: Number,
    pairAddress: String,
    dexId: String,
    priceChange1h: Number,
    priceChange7d: Number,
    txns24h: {
      buys: Number,
      sells: Number
    },
    holders: Number,
    athMarketCap: Number,
    athTimestamp: Number,
    rawData: mongoose.Schema.Types.Mixed
  }
}, { timestamps: true });

// DCA Order Schema
const dcaOrderSchema = new mongoose.Schema({
  signature: String,
  userKey: String,
  dcaKey: String,
  inDeposited: String,
  inputMint: String,
  outputMint: String,
  cycleFrequency: Number,
  inAmountPerCycle: String,
  createdAt: Number,
  closedAt: Number,
  totalInWithdrawn: String,
  totalOutWithdrawn: String,
  unfilledAmount: String,
  userClosed: Boolean,
  inputTokenInfo: {
    symbol: String,
    price: Number,
    usdAmount: Number
  },
  outputTokenInfo: {
    name: String,
    symbol: String,
    price: Number,
    mc: Number,
    fdv: Number,
    liquidity: Number,
    priceChange24h: Number
  },
  status: {
    type: String,
    enum: ['active', 'closed'],
    default: 'active'
  },
  performance: {
    entryPrice: Number,      // First buy price
    exitPrice: Number,       // Last/current price
    totalROI: Number,        // Overall ROI percentage
    roiPerDay: Number,       // Daily ROI
    timeOfFirstBuy: Number,  // When first buy happened
    buyTiming: {
      hourOfDay: Number,     // 0-23 hour when DCA was created
      dayOfWeek: Number,     // 0-6 (Sunday-Saturday)
    },
    marketConditions: {
      priceAction24h: Number,  // Price change 24h before first buy
      volumeChange24h: Number, // Volume change 24h before first buy
      mcapAtEntry: Number,     // Market cap at entry
      liquidityAtEntry: Number // Liquidity at entry
    }
  },
  messageInfo: {
    messageId: Number,
    chatId: Number
  }
}, { timestamps: true });

// Add this schema to mongo_service.ts
const userPreferencesSchema = new mongoose.Schema({
  chatId: Number,
  filters: {
    minAmount: Number,
    maxAmount: Number,
    excludedTokens: [String],
    includedTokens: [String],
    useIncludeList: Boolean
  }
}, { timestamps: true });

const DcaOrder = mongoose.model('DcaOrder', dcaOrderSchema);
const TokenMetrics = mongoose.model('TokenMetrics', tokenMetricsSchema);
const UserPreferences = mongoose.model('UserPreferences', userPreferencesSchema);

// Add default global filters
const DEFAULT_FILTERS = {
  minAmount: 1000,    // $1000 minimum
  maxAmount: 300000,  // $300k maximum
  excludedTokens: [
    'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',  // USDC
    'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',  // USDT
    'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn',  // jitoSOL
    'bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1',   // bSOL
    'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So'    // mSOL
  ],
  includedTokens: [],
  useIncludeList: false
};

// Add this interface to define the filter structure
interface UserFilters {
  minAmount: number;
  maxAmount: number;
  excludedTokens: string[];
  includedTokens: string[];
  useIncludeList: boolean;
}

export class MongoService {
  private retryAttempts = 0;
  private readonly MAX_RETRIES = 5;
  private readonly RETRY_DELAY = 5000;

  constructor() {
    this.connect();
  }

  private async connect() {
    try {
      const mongoUrl = process.env.MONGODB_URL;
      if (!mongoUrl) {
        throw new Error('MONGODB_URL is not set in environment variables');
      }

      await mongoose.connect(mongoUrl, {
        serverSelectionTimeoutMS: 5000,
        retryWrites: true,
        w: 'majority',
        retryReads: true,
      });

      console.log('Connected to MongoDB');
      this.retryAttempts = 0; // Reset retry counter on successful connection
    } catch (error) {
      console.error('MongoDB connection error:', error);
      
      if (this.retryAttempts < this.MAX_RETRIES) {
        this.retryAttempts++;
        console.log(`Retrying connection (${this.retryAttempts}/${this.MAX_RETRIES}) in ${this.RETRY_DELAY}ms...`);
        setTimeout(() => this.connect(), this.RETRY_DELAY);
      } else {
        console.error('Max retry attempts reached. Please check MongoDB configuration.');
      }
    }

    // Handle disconnection
    mongoose.connection.on('disconnected', () => {
      console.log('MongoDB disconnected. Attempting to reconnect...');
      if (this.retryAttempts < this.MAX_RETRIES) {
        this.connect();
      }
    });
  }

  async getDcaOrder(dcaKey: string) {
    try {
      return await DcaOrder.findOne({ dcaKey });
    } catch (error) {
      console.error('Error getting DCA order from MongoDB:', error);
      return null;
    }
  }

  async saveDcaOrder(
    event: DcaEvent, 
    inputTokenInfo: TokenInfo | null, 
    outputTokenInfo: TokenFullInfo | null,
    usdAmount: number,
    messageInfo?: { messageId: number; chatId: number }
  ) {
    try {
      // Save token metrics for both input and output tokens
      if (inputTokenInfo) {
        await this.saveTokenMetrics(event.inputMint.toBase58(), inputTokenInfo);
      }
      if (outputTokenInfo) {
        await this.saveTokenMetrics(event.outputMint.toBase58(), outputTokenInfo);
      }

      // Check if order already exists
      const existingOrder = await this.getDcaOrder(event.dcaKey.toBase58());
      if (existingOrder) {
        console.log(`DCA order already exists: ${event.dcaKey.toBase58()}`);
        return;
      }

      const order = new DcaOrder({
        signature: event.signature,
        userKey: event.userKey.toBase58(),
        dcaKey: event.dcaKey.toBase58(),
        inDeposited: event.inDeposited.toString(),
        inputMint: event.inputMint.toBase58(),
        outputMint: event.outputMint.toBase58(),
        cycleFrequency: event.cycleFrequency,
        inAmountPerCycle: event.inAmountPerCycle.toString(),
        createdAt: event.createdAt,
        inputTokenInfo: inputTokenInfo ? {
          symbol: inputTokenInfo.symbol,
          price: inputTokenInfo.price,
          usdAmount: usdAmount
        } : null,
        outputTokenInfo: outputTokenInfo ? {
          name: outputTokenInfo.name,
          symbol: outputTokenInfo.symbol,
          price: outputTokenInfo.price,
          mc: outputTokenInfo.mc,
          fdv: outputTokenInfo.fdv,
          liquidity: outputTokenInfo.liquidity,
          priceChange24h: outputTokenInfo.priceChange24h
        } : null,
        messageInfo: messageInfo
      });

      await order.save();
      console.log(`DCA order saved to MongoDB: ${event.dcaKey.toBase58()}`);
    } catch (error) {
      console.error('Error saving DCA order:', error);
      throw error;
    }
  }

  async closeDcaOrder(dcaKey: string, closeData: {
    totalInWithdrawn: string;
    totalOutWithdrawn: string;
    unfilledAmount: string;
    userClosed: boolean;
  }) {
    try {
      await DcaOrder.updateOne(
        { dcaKey },
        { 
          status: 'closed',
          closedAt: Date.now(),
          totalInWithdrawn: closeData.totalInWithdrawn,
          totalOutWithdrawn: closeData.totalOutWithdrawn,
          unfilledAmount: closeData.unfilledAmount,
          userClosed: closeData.userClosed
        }
      );
      console.log(`DCA order closed in MongoDB: ${dcaKey}`);
    } catch (error) {
      console.error('Error closing DCA order in MongoDB:', error);
    }
  }

  async getDcaOrderStats() {
    try {
      const stats = await DcaOrder.aggregate([
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalUsdVolume: { $sum: '$inputTokenInfo.usdAmount' }
          }
        }
      ]);
      return stats;
    } catch (error) {
      console.error('Error getting DCA order stats:', error);
      return [];
    }
  }

  async saveTokenMetrics(tokenAddress: string, dexscreenerData: any) {
    try {
      if (!dexscreenerData?.pairs || dexscreenerData.pairs.length === 0) {
        console.log(`No pairs found for token ${tokenAddress}`);
        return;
      }

      // Get the pair with highest liquidity
      const mainPair = dexscreenerData.pairs.reduce((prev: any, current: any) => {
        return (prev.liquidity?.usd || 0) > (current.liquidity?.usd || 0) ? prev : current;
      });

      // Get current market cap
      const currentMarketCap = mainPair.marketCap || 0;

      // Get previous ATH market cap
      const previousMetrics = await TokenMetrics.findOne(
        { tokenAddress },
        { 'metrics.athMarketCap': 1 },
        { sort: { timestamp: -1 } }
      );

      const previousAth = previousMetrics?.metrics?.athMarketCap || 0;
      const isNewAth = currentMarketCap > previousAth;

      const metrics = {
        tokenAddress,
        timestamp: Date.now(),
        metrics: {
          price: parseFloat(mainPair.priceUsd || '0'),
          priceChange24h: mainPair.priceChange?.h24 || 0,
          marketCap: currentMarketCap,
          fdv: mainPair.fdv || 0,
          liquidity: mainPair.liquidity?.usd || 0,
          volume24h: mainPair.volume?.h24 || 0,
          pairAddress: mainPair.pairAddress,
          dexId: mainPair.dexId,
          priceChange1h: mainPair.priceChange?.h1 || 0,
          priceChange7d: mainPair.priceChange?.d7 || 0,
          txns24h: {
            buys: mainPair.txns?.h24?.buys || 0,
            sells: mainPair.txns?.h24?.sells || 0
          },
          holders: mainPair.holders || 0,
          athMarketCap: isNewAth ? currentMarketCap : previousAth,
          athTimestamp: isNewAth ? Date.now() : previousMetrics?.metrics?.athTimestamp,
          rawData: mainPair
        }
      };

      const tokenMetrics = new TokenMetrics(metrics);
      await tokenMetrics.save();
      console.log(`Token metrics saved for ${tokenAddress}${isNewAth ? ' (New ATH!)' : ''}`);
    } catch (error) {
      console.error('Error saving token metrics:', error);
    }
  }

  async getTokenMetricsHistory(tokenAddress: string, timeframe: number = 24 * 60 * 60 * 1000) {
    try {
      return await TokenMetrics.find({
        tokenAddress,
        timestamp: { $gte: Date.now() - timeframe }
      }).sort({ timestamp: 1 });
    } catch (error) {
      console.error('Error getting token metrics history:', error);
      return [];
    }
  }

  async getTokenAthMetrics(tokenAddress: string) {
    try {
      const athMetrics = await TokenMetrics.findOne(
        { tokenAddress },
        { 'metrics.athMarketCap': 1, 'metrics.athTimestamp': 1 },
        { sort: { 'metrics.athMarketCap': -1 } }
      );
      return athMetrics?.metrics || null;
    } catch (error) {
      console.error('Error getting token ATH metrics:', error);
      return null;
    }
  }

  async updateDcaPerformance(dcaKey: string, performance: any) {
    try {
      await DcaOrder.updateOne(
        { dcaKey },
        { $set: { performance } }
      );
      console.log(`Performance metrics updated for DCA: ${dcaKey}`);
    } catch (error) {
      console.error('Error updating DCA performance:', error);
    }
  }

  async getDcaOrders(query: any) {
    try {
      return await DcaOrder.find(query).sort({ createdAt: -1 });
    } catch (error) {
      console.error('Error getting DCA orders:', error);
      return [];
    }
  }

  async getStats() {
    try {
      const [dcaStats, activeUsers] = await Promise.all([
        // Get DCA statistics
        DcaOrder.aggregate([
          {
            $group: {
              _id: '$status',
              count: { $sum: 1 },
              totalUsdVolume: { $sum: '$inputTokenInfo.usdAmount' }
            }
          }
        ]),
        // Get unique users who created DCAs
        DcaOrder.distinct('userKey')
      ]);

      const stats = {
        totalDcas: dcaStats.reduce((acc, stat) => acc + stat.count, 0),
        activeDcas: dcaStats.find(s => s._id === 'active')?.count || 0,
        closedDcas: dcaStats.find(s => s._id === 'closed')?.count || 0,
        totalUsdVolume: dcaStats.reduce((acc, stat) => acc + (stat.totalUsdVolume || 0), 0),
        uniqueUsers: activeUsers.length
      };

      return stats;
    } catch (error) {
      console.error('Error getting stats:', error);
      return null;
    }
  }

  async getUserPreferences(chatId: number) {
    try {
      let prefs = await UserPreferences.findOne({ chatId });
      if (!prefs) {
        // Create preferences with default filters
        prefs = await UserPreferences.create({
          chatId,
          filters: DEFAULT_FILTERS
        });
      }
      return prefs;
    } catch (error) {
      console.error('Error getting user preferences:', error);
      return null;
    }
  }

  async updateUserPreferences(chatId: number, filters: Partial<UserFilters>) {
    try {
      const currentPrefs = await UserPreferences.findOne({ chatId });
      const updatedFilters = {
        ...DEFAULT_FILTERS,
        ...(currentPrefs?.filters || {}),
        ...filters
      };

      await UserPreferences.findOneAndUpdate(
        { chatId },
        { $set: { filters: updatedFilters } },
        { upsert: true }
      );
      return true;
    } catch (error) {
      console.error('Error updating user preferences:', error);
      return false;
    }
  }
} 