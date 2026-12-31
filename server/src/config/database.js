import mongoose from 'mongoose';

mongoose.set('bufferCommands', false);

export async function connectDatabase(uri) {
  if (!uri) {
    throw new Error('MONGODB_URI is not configured');
  }

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
  });
  console.log('MongoDB connected');
}
