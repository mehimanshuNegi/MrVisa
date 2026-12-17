import mongoose from 'mongoose';
import { env } from './environment.js';
import { logger } from '../utils/logger.js';

let isConnected = false;
let listenersAttached = false;

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;

  mongoose.connection.on('error', (err) => {
    logger.error('MongoDB runtime connection error:', { error: err.message });
    isConnected = false;
  });

  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected. Attempting reconnection...');
    isConnected = false;
  });

  mongoose.connection.on('reconnected', () => {
    logger.info('MongoDB reconnected successfully.');
    isConnected = true;
  });
}

export async function connectDatabase() {
  if (isConnected) {
    return mongoose.connection;
  }

  const options = {
    maxPoolSize: 10,
    minPoolSize: 1,
    maxIdleTimeMS: 30000,
    waitQueueTimeoutMS: 5000,
    connectTimeoutMS: 10000,
    serverSelectionTimeoutMS: 12000,
    socketTimeoutMS: 30000,
    // Never auto-create or alter indexes on the shared MongoDB Atlas cluster during startup
    autoIndex: false
  };

  attachConnectionListeners();

  try {
    const conn = await mongoose.connect(env.MONGODB_URI, options);
    isConnected = true;
    logger.info(`MongoDB Connected successfully to host: ${conn.connection.host}, database: ${conn.connection.name}`);

    return conn;
  } catch (error) {
    logger.error('Initial MongoDB connection failure:', { error: error.message });
    if (env.NODE_ENV === 'production') {
      throw error;
    }
    logger.warn('Running in development mode without active MongoDB Atlas connection. Background reconnection scheduled.');
    const retryInterval = setInterval(async () => {
      try {
        await mongoose.connect(env.MONGODB_URI, options);
        isConnected = true;
        logger.info('MongoDB connected successfully via background retry.');
        clearInterval(retryInterval);
      } catch {
        // keep retrying silently in background
      }
    }, 10000);
    retryInterval.unref();
    return null;
  }
}

export async function disconnectDatabase() {
  if (!isConnected) return;
  try {
    await mongoose.connection.close();
    isConnected = false;
    logger.info('MongoDB connection closed gracefully.');
  } catch (error) {
    logger.error('Error closing MongoDB connection:', { error: error.message });
  }
}

export function isDatabaseConnected() {
  return mongoose.connection.readyState === 1;
}

export default connectDatabase;
