import type { RedisClientType } from 'redis';

export interface RedisConfig {
  // Unix socket for <100μs latency (preferred)
  socket?: {
    path: string;
  };
  // TCP connection fallback
  host?: string;
  port?: number;
  // Connection options
  maxRetriesPerRequest?: number;
  retryStrategy?: (times: number) => number | null;
  // Memory limits
  maxMemory?: string; // e.g., "32gb"
  maxMemoryPolicy?: 'allkeys-lru' | 'volatile-lru' | 'allkeys-lfu' | 'volatile-lfu';
}

export interface CachedMemory {
  id: string;
  content: string;
  embedding: Float32Array;
  timestamp: number;
  agentIds: string[];
  ttl: number; // seconds
  importance: number; // 0-1, decays over time
  accessCount: number;
  lastAccessed: number;
}

export interface RedisConnectionManager {
  connect(config: RedisConfig): Promise<void>;
  disconnect(): Promise<void>;
  getClient(): RedisClientType | null;
  isConnected(): boolean;
  ping(): Promise<'PONG'>;
}

export interface CacheStats {
  hitRate: number;
  missRate: number;
  totalHits: number;
  totalMisses: number;
  evictionCount: number;
  memoryUsage: number; // bytes
  keyCount: number;
}

export interface MemoryRecallOptions {
  agentId?: string;
  k?: number; // top-k results
  recencyWeight?: number; // 0-1, how much to weight recent memories
  importanceThreshold?: number; // filter by importance
  maxAge?: number; // max age in seconds
}
