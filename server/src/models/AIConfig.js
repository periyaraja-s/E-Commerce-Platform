import mongoose from 'mongoose';

const promptsSchema = new mongoose.Schema(
  {
    general: { type: String, default: '' },
    orders: { type: String, default: '' },
    products: { type: String, default: '' },
    customers: { type: String, default: '' },
    dashboard: { type: String, default: '' },
  },
  { _id: false }
);

const aiConfigSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: 'default' },
    isEnabled: { type: Boolean, default: true },
    provider: {
      type: String,
      enum: ['gemini', 'openai'],
      default: 'gemini',
    },
    geminiModel: { type: String, default: 'gemini-helium', trim: true },
    geminiThinkingLevel: {
      type: String,
      enum: ['minimal', 'low', 'medium', 'high'],
      default: 'low',
    },
    openaiModel: { type: String, default: 'gpt-4o-mini', trim: true },
    openaiTemperature: { type: Number, min: 0, max: 2, default: 0.3 },
    lowStockThreshold: { type: Number, min: 1, max: 500, default: 10 },
    prompts: { type: promptsSchema, default: () => ({}) },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true }
);

export default mongoose.model('AIConfig', aiConfigSchema);
