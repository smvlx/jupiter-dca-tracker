import mongoose from 'mongoose';
import { DcaEvent } from './types';
import { TokenInfo, TokenFullInfo } from './dexscreener_service';

require('dotenv').config();
// MongoDB Schema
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
  }
}, { timestamps: true });

const DcaOrder = mongoose.model('DcaOrder', dcaOrderSchema);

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
    usdAmount: number
  ) {
    try {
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
        } : null
      });

      await order.save();
      console.log(`DCA order saved to MongoDB: ${event.dcaKey.toBase58()}`);
    } catch (error) {
      console.error('Error saving DCA order to MongoDB:', error);
      throw error; // Propagate error for handling in webhook server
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
} 