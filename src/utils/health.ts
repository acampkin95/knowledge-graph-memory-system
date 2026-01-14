import type { RedisManager } from '../db/redis-manager.js';
import type { SQLiteManager } from '../db/sqlite-manager.js';

export interface HealthStatus {
  redis: {
    connected: boolean;
    latency?: number;
    memoryUsage?: number;
    error?: string;
  };
  sqlite: {
    connected: boolean;
    integrityCheck?: boolean;
    walSize?: number;
    error?: string;
  };
  overall: 'healthy' | 'degraded' | 'unhealthy';
}

export class HealthChecker {
  constructor(
    private redis: RedisManager,
    private sqlite: SQLiteManager
  ) {}

  async checkHealth(): Promise<HealthStatus> {
    const redisHealth = await this.checkRedis();
    const sqliteHealth = await this.checkSQLite();

    let overall: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';

    if (!redisHealth.connected || !sqliteHealth.connected) {
      overall = 'unhealthy';
    } else if (redisHealth.error || sqliteHealth.error) {
      overall = 'degraded';
    }

    return {
      redis: redisHealth,
      sqlite: sqliteHealth,
      overall,
    };
  }

  private async checkRedis(): Promise<HealthStatus['redis']> {
    try {
      if (!this.redis.isConnected()) {
        return { connected: false, error: 'Not connected' };
      }

      const start = Date.now();
      await this.redis.ping();
      const latency = Date.now() - start;

      const client = this.redis.getClient();
      if (client) {
        const info = await client.info('memory');
        const memoryMatch = info.match(/used_memory:(\d+)/);
        const memoryUsage = memoryMatch && memoryMatch[1] ? parseInt(memoryMatch[1], 10) : undefined;

        return {
          connected: true,
          latency,
          memoryUsage,
        };
      }

      return { connected: true, latency };
    } catch (error) {
      return {
        connected: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  private async checkSQLite(): Promise<HealthStatus['sqlite']> {
    try {
      const db = this.sqlite.getDatabase();
      
      if (!db) {
        return { connected: false, error: 'Not connected' };
      }

      const integrityResult = db.pragma('integrity_check', { simple: true });
      const integrityCheck = integrityResult === 'ok';

      return {
        connected: true,
        integrityCheck,
      };
    } catch (error) {
      return {
        connected: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async optimizeSQLite(): Promise<void> {
    const db = this.sqlite.getDatabase();
    if (!db) throw new Error('SQLite not connected');

    db.pragma('optimize');
    db.pragma('wal_checkpoint(TRUNCATE)');
  }
}
