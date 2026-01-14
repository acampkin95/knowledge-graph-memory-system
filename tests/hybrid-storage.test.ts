import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { RedisManager } from '../src/db/redis-manager.js';
import { SQLiteManager } from '../src/db/sqlite-manager.js';
import { RedisCacheManager } from '../src/db/redis-cache.js';
import { HybridStorage } from '../src/db/hybrid-storage.js';
import { initialMemoriesMigration } from '../src/schema/001-initial-memories.js';
import type { CachedMemory } from '../src/types/redis.js';

describe('HybridStorage', () => {
  let redisManager: RedisManager;
  let sqliteManager: SQLiteManager;
  let cacheManager: RedisCacheManager;
  let hybridStorage: HybridStorage;

  beforeEach(async () => {
    redisManager = new RedisManager();
    await redisManager.connect({
      host: '127.0.0.1',
      port: 6379,
    });

    sqliteManager = new SQLiteManager();
    await sqliteManager.connect({
      path: ':memory:',
      mode: 'write-ahead-log',
    });

    await sqliteManager.migrate([initialMemoriesMigration]);

    const redisClient = redisManager.getClient();
    if (!redisClient) throw new Error('Redis not connected');

    cacheManager = new RedisCacheManager(redisClient, 'test:kg:memory');
    hybridStorage = new HybridStorage(cacheManager, sqliteManager);
  });

  afterEach(async () => {
    await cacheManager.clear();
    await redisManager.disconnect();
    await sqliteManager.close();
  });

  describe('Memory Storage', () => {
    it('should store and retrieve memory from cache', async () => {
      const memory: CachedMemory = {
        id: 'test-1',
        content: 'Test memory content',
        embedding: new Float32Array([0.1, 0.2, 0.3]),
        timestamp: Date.now(),
        agentIds: ['agent-1'],
        ttl: 3600,
        importance: 0.8,
        accessCount: 0,
        lastAccessed: Date.now(),
      };

      await hybridStorage.setMemory(memory, true);

      const retrieved = await hybridStorage.getMemory('test-1');
      expect(retrieved).toBeDefined();
      expect(retrieved?.content).toBe('Test memory content');
      expect(retrieved?.importance).toBe(0.8);
    });

    it('should fall back to SQLite when not in cache', async () => {
      const memory: CachedMemory = {
        id: 'test-2',
        content: 'Persistent memory',
        embedding: new Float32Array([0.4, 0.5, 0.6]),
        timestamp: Date.now(),
        agentIds: [],
        ttl: 3600,
        importance: 0.6,
        accessCount: 0,
        lastAccessed: Date.now(),
      };

      await hybridStorage.setMemory(memory, true);
      await cacheManager.delete('test-2');

      const retrieved = await hybridStorage.getMemory('test-2');
      expect(retrieved).toBeDefined();
      expect(retrieved?.content).toBe('Persistent memory');
    });

    it('should warm cache from SQLite', async () => {
      const memories: CachedMemory[] = [];
      for (let i = 0; i < 10; i++) {
        memories.push({
          id: `test-warm-${i}`,
          content: `Memory ${i}`,
          embedding: new Float32Array([i * 0.1, i * 0.2, i * 0.3]),
          timestamp: Date.now(),
          agentIds: [],
          ttl: 3600,
          importance: 0.5 + i * 0.05,
          accessCount: 0,
          lastAccessed: Date.now(),
        });
      }

      for (const memory of memories) {
        await hybridStorage.setMemory(memory, true);
        await cacheManager.delete(memory.id);
      }

      const warmedCount = await hybridStorage.warmCache(5);
      expect(warmedCount).toBe(5);
    });
  });

  describe('Cache Statistics', () => {
    it('should track hit/miss rates', async () => {
      const memory: CachedMemory = {
        id: 'test-stats',
        content: 'Stats test',
        embedding: new Float32Array([0.1, 0.2, 0.3]),
        timestamp: Date.now(),
        agentIds: [],
        ttl: 3600,
        importance: 0.7,
        accessCount: 0,
        lastAccessed: Date.now(),
      };

      await hybridStorage.setMemory(memory, true);
      await hybridStorage.getMemory('test-stats');
      await hybridStorage.getMemory('test-stats');

      const stats = await cacheManager.getStats();
      expect(stats.totalHits).toBeGreaterThan(0);
    });
  });
});
