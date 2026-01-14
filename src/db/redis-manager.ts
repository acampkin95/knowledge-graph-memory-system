import { createClient, RedisClientType } from 'redis';
import type { RedisConfig, RedisConnectionManager } from '../types/redis.js';

/**
 * Redis Connection Manager for hybrid memory system.
 * Supports Unix socket connections for <100μs latency on local deployments.
 * 
 * Performance targets:
 * - Unix socket: <100μs per operation
 * - TCP localhost: <1ms per operation
 * - Remote (Tailscale): <5ms per operation
 */
export class RedisManager implements RedisConnectionManager {
  private client: RedisClientType | null = null;
  private connectionPromise: Promise<void> | null = null;

  /**
   * Connect to Redis with automatic retry strategy.
   * Prefers Unix socket over TCP for local deployments.
   */
  async connect(config: RedisConfig): Promise<void> {
    if (this.connectionPromise) {
      return this.connectionPromise;
    }

    this.connectionPromise = (async () => {
      const clientConfig: any = {
        socket: config.socket || {
          host: config.host || '127.0.0.1',
          port: config.port || 6379,
        },
      };

      // Retry strategy: exponential backoff up to 2s
      if (config.retryStrategy) {
        clientConfig.socket.reconnectStrategy = config.retryStrategy;
      } else {
        clientConfig.socket.reconnectStrategy = (retries: number) => {
          if (retries > 10) {
            return new Error('Redis connection failed after 10 retries');
          }
          return Math.min(retries * 50, 2000);
        };
      }

      this.client = createClient(clientConfig);

      // Error handling
      this.client.on('error', (err) => {
        console.error('[RedisManager] Connection error:', err);
      });

      this.client.on('connect', () => {
        console.log('[RedisManager] Connected to Redis');
      });

      this.client.on('ready', () => {
        console.log('[RedisManager] Redis client ready');
      });

      this.client.on('reconnecting', () => {
        console.log('[RedisManager] Reconnecting to Redis...');
      });

      await this.client.connect();

      // Configure memory policy if specified
      if (config.maxMemory) {
        await this.client.configSet('maxmemory', config.maxMemory);
      }
      if (config.maxMemoryPolicy) {
        await this.client.configSet('maxmemory-policy', config.maxMemoryPolicy);
      }
    })();

    return this.connectionPromise;
  }

  /**
   * Gracefully disconnect from Redis
   */
  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.quit();
      this.client = null;
      this.connectionPromise = null;
    }
  }

  /**
   * Get Redis client instance (null if not connected)
   */
  getClient(): RedisClientType | null {
    return this.client;
  }

  /**
   * Check if connected to Redis
   */
  isConnected(): boolean {
    return this.client !== null && this.client.isReady;
  }

  /**
   * Ping Redis to verify connection
   */
  async ping(): Promise<'PONG'> {
    if (!this.client) {
      throw new Error('Redis client not connected');
    }
    const result = await this.client.ping();
    return result as 'PONG';
  }

  /**
   * Get Redis info for monitoring
   */
  async getInfo(): Promise<string> {
    if (!this.client) {
      throw new Error('Redis client not connected');
    }
    return await this.client.info();
  }

  /**
   * Flush all data (use with caution!)
   */
  async flushAll(): Promise<void> {
    if (!this.client) {
      throw new Error('Redis client not connected');
    }
    await this.client.flushAll();
  }
}

/**
 * Singleton instance for application-wide Redis connection
 */
export const redisManager = new RedisManager();
