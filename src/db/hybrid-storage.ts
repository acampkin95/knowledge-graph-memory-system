import type { RedisCacheManager } from './redis-cache.js';
import type { SQLiteManager } from './sqlite-manager.js';
import type { CachedMemory } from '../types/redis.js';

export interface HybridStorageConfig {
  redisNamespace?: string;
  cacheWarmingThreshold?: number;
  promotionImportanceThreshold?: number;
}

export class HybridStorage {
  private redis: RedisCacheManager;
  private sqlite: SQLiteManager;
  private config: HybridStorageConfig;

  constructor(
    redis: RedisCacheManager,
    sqlite: SQLiteManager,
    config: HybridStorageConfig = {}
  ) {
    this.redis = redis;
    this.sqlite = sqlite;
    this.config = {
      cacheWarmingThreshold: config.cacheWarmingThreshold || 5,
      promotionImportanceThreshold: config.promotionImportanceThreshold || 0.7,
      ...config,
    };
  }

  async getMemory(id: string): Promise<CachedMemory | null> {
    let memory = await this.redis.get(id);

    if (memory) {
      await this.redis.updateAccess(id);
      return memory;
    }

    const db = this.sqlite.getDatabase();
    if (!db) return null;

    const row = db
      .prepare(
        `SELECT id, content, embedding, timestamp, importance, access_count
         FROM memories WHERE id = ?`
      )
      .get(id) as any;

    if (!row) return null;

    memory = {
      id: row.id,
      content: row.content,
      embedding: new Float32Array(row.embedding),
      timestamp: row.timestamp,
      agentIds: [],
      ttl: 86400,
      importance: row.importance,
      accessCount: row.access_count,
      lastAccessed: Date.now(),
    };

    if (row.access_count >= this.config.cacheWarmingThreshold!) {
      await this.redis.set(memory);
    }

    return memory;
  }

  async setMemory(memory: CachedMemory, persistent: boolean = true): Promise<void> {
    await this.redis.set(memory);

    if (persistent) {
      const db = this.sqlite.getDatabase();
      if (!db) throw new Error('SQLite not connected');

      db.prepare(
        `INSERT OR REPLACE INTO memories 
         (id, content, embedding, timestamp, importance, access_count)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(
        memory.id,
        memory.content,
        Buffer.from(memory.embedding.buffer),
        memory.timestamp,
        memory.importance,
        memory.accessCount
      );
    }
  }

  async deleteMemory(id: string): Promise<void> {
    await this.redis.delete(id);

    const db = this.sqlite.getDatabase();
    if (db) {
      db.prepare('DELETE FROM memories WHERE id = ?').run(id);
    }
  }

  async promoteToHotCache(ids: string[]): Promise<number> {
    const db = this.sqlite.getDatabase();
    if (!db) return 0;

    let promoted = 0;

    for (const id of ids) {
      const row = db
        .prepare(
          `SELECT id, content, embedding, timestamp, importance, access_count
           FROM memories WHERE id = ?`
        )
        .get(id) as any;

      if (row) {
        const memory: CachedMemory = {
          id: row.id,
          content: row.content,
          embedding: new Float32Array(row.embedding),
          timestamp: row.timestamp,
          agentIds: [],
          ttl: 86400,
          importance: row.importance,
          accessCount: row.access_count,
          lastAccessed: Date.now(),
        };

        await this.redis.set(memory);
        promoted++;
      }
    }

    return promoted;
  }

  async getStorageStats(): Promise<{
    redis: any;
    sqlite: { totalMemories: number; avgImportance: number };
  }> {
    const redisStats = await this.redis.getStats();

    const db = this.sqlite.getDatabase();
    const sqliteStats = db
      ? db
          .prepare(
            `SELECT COUNT(*) as count, AVG(importance) as avg_importance
             FROM memories`
          )
          .get() as any
      : { count: 0, avg_importance: 0 };

    return {
      redis: redisStats,
      sqlite: {
        totalMemories: sqliteStats.count,
        avgImportance: sqliteStats.avg_importance || 0,
      },
    };
  }

  async warmCache(limit: number = 100): Promise<number> {
    const db = this.sqlite.getDatabase();
    if (!db) return 0;

    const rows = db
      .prepare(
        `SELECT id, content, embedding, timestamp, importance, access_count
         FROM memories 
         WHERE importance >= ? 
         ORDER BY importance DESC, access_count DESC 
         LIMIT ?`
      )
      .all(this.config.promotionImportanceThreshold, limit) as any[];

    for (const row of rows) {
      const memory: CachedMemory = {
        id: row.id,
        content: row.content,
        embedding: new Float32Array(row.embedding),
        timestamp: row.timestamp,
        agentIds: [],
        ttl: 86400,
        importance: row.importance,
        accessCount: row.access_count,
        lastAccessed: Date.now(),
      };

      await this.redis.set(memory);
    }

    return rows.length;
  }
}
