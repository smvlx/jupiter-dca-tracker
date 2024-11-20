import axios from 'axios';
import { RedisService } from './redis_service';
import { TokenInfo, TokenFullInfo, DcaEvent } from './types';
import mongoose from 'mongoose';

// MongoDB Schema
const dcaOrderSchema = new mongoose.Schema({
  signature: String,
  userKey: String,
  dcaKey: String,
  inDeposited: String, // Using String for BigInt
  inputMint: String,
  outputMint: String,
  cycleFrequency: Number,
  inAmountPerCycle: String, // Using String for BigInt
  createdAt: Number,
  closedAt: Number,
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

// MongoDB Service
export class MongoService {
  constructor() {
    this.connect();
  }

  private async connect() {
    try {
      await mongoose.connect(process.env.MONGODB_URL || '');
      console.log('Connected to MongoDB');
    } catch (error) {
      console.error('MongoDB connection error:', error);
    }
  }

  async saveDcaOrder(
    event: DcaEvent, 
    inputTokenInfo: TokenInfo | null, 
    outputTokenInfo: TokenFullInfo | null,
    usdAmount: number
  ) {
    try {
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
      console.log(`DCA order saved to MongoDB: ${event.signature}`);
    } catch (error) {
      console.error('Error saving DCA order to MongoDB:', error);
    }
  }

  async closeDcaOrder(dcaKey: string) {
    try {
      await DcaOrder.updateOne(
        { dcaKey },
        { 
          status: 'closed',
          closedAt: Date.now()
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

// Re-export other services
export { DexscreenerService } from './dexscreener_service';
export { HeliusService } from './helius_service';
export { RugCheckService } from './rugcheck_service'; 