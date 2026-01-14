import { RedisClientType } from 'redis';
import type { CachedMemory, MemoryRecallOptions, CacheStats } from '../types/redis.js';

export class RedisCacheManager {
  private client: RedisClientType;
  private namespace: string;
  private stats = {
    hits: 0,
    misses: 0,
    evictions: 0,
  };

  constructor(client: RedisClientType, namespace: string = 'kg:memory') {
    this.client = client;
    this.namespace = namespace;
  }

  private key(id: string): string {
    return `${this.namespace}:${id}`;
  }

  private embeddingKey(agentId: string): string {
    return `${this.namespace}:embeddings:${agentId}`;
  }

  async set(memory: CachedMemory): Promise<void> {
    const key = this.key(memory.id);

    const serialized = JSON.stringify({
      ...memory,
      embedding: Array.from(memory.embedding),
    });

    const multi = this.client.multi();
    multi.set(key, serialized);

    if (memory.ttl > 0) {
      multi.expire(key, memory.ttl);
    }

    for (const agentId of memory.agentIds) {
      const embKey = this.embeddingKey(agentId);
      multi.hSet(embKey, memory.id, Buffer.from(memory.embedding.buffer));
    }

    await multi.exec();
  }

  async get(id: string): Promise<CachedMemory | null> {
    const key = this.key(id);
    const data = await this.client.get(key);

    if (!data) {
      this.stats.misses++;
      return null;
    }

    this.stats.hits++;

    const parsed = JSON.parse(data);
    return {
      ...parsed,
      embedding: new Float32Array(parsed.embedding),
    };
  }

  async getMany(ids: string[]): Promise<Map<string, CachedMemory>> {
    if (ids.length === 0) return new Map();

    const keys = ids.map((id) => this.key(id));
    const results = await this.client.mGet(keys);

    const map = new Map<string, CachedMemory>();

    for (let i = 0; i < results.length; i++) {
      const data = results[i];
      const id = ids[i];
      if (data && id) {
        const parsed = JSON.parse(data);
        map.set(id, {
          ...parsed,
          embedding: new Float32Array(parsed.embedding),
        });
        this.stats.hits++;
      } else {
        this.stats.misses++;
      }
    }

    return map;
  }

  async delete(id: string): Promise<void> {
    const memory = await this.get(id);
    if (!memory) return;

    const multi = this.client.multi();
    multi.del(this.key(id));

    if (memory.agentIds) {
      for (const agentId of memory.agentIds) {
        multi.hDel(this.embeddingKey(agentId), id);
      }
    }

    await multi.exec();
  }

  async updateAccess(id: string): Promise<void> {
    const memory = await this.get(id);
    if (!memory) return;

    memory.lastAccessed = Date.now();
    memory.accessCount++;

    await this.set(memory);
  }

  async decayImportance(decayRate: number = 0.001): Promise<number> {
    const keys = await this.client.keys(`${this.namespace}:*`);
    let decayedCount = 0;

    for (const key of keys) {
      if (!key.includes(':embeddings:')) {
        const memoryId = key.replace(`${this.namespace}:`, '');
        const memory = await this.get(memoryId);
        if (memory) {
          const age = (Date.now() - memory.timestamp) / 1000;
          memory.importance *= Math.exp(-decayRate * age);

          if (memory.importance < 0.01) {
            await this.delete(memory.id);
            this.stats.evictions++;
          } else {
            await this.set(memory);
          }
          decayedCount++;
        }
      }
    }

    return decayedCount;
  }

  async recall(options: MemoryRecallOptions): Promise<CachedMemory[]> {
    const {
      agentId,
      k = 10,
      recencyWeight = 0.3,
      importanceThreshold = 0.1,
      maxAge,
    } = options;

    const pattern = agentId
      ? `${this.namespace}:*`
      : `${this.namespace}:*`;

    const keys = await this.client.keys(pattern);
    const memories: CachedMemory[] = [];

    for (const key of keys) {
      if (!key.includes(':embeddings:')) {
        const memory = await this.get(key.replace(`${this.namespace}:`, ''));
        if (memory) {
          if (agentId && !memory.agentIds.includes(agentId)) continue;
          if (memory.importance < importanceThreshold) continue;
          
          const age = (Date.now() - memory.timestamp) / 1000;
          if (maxAge && age > maxAge) continue;

          const recencyScore = Math.exp(-age / 86400);
          const combinedScore =
            memory.importance * (1 - recencyWeight) + recencyScore * recencyWeight;

          memories.push({
            ...memory,
            importance: combinedScore,
          });
        }
      }
    }

    memories.sort((a, b) => b.importance - a.importance);
    return memories.slice(0, k);
  }

  async getStats(): Promise<CacheStats> {
    const info = await this.client.info('memory');
    const keyCount = await this.client.dbSize();

    const memoryMatch = info.match(/used_memory:(\d+)/);
    const memoryUsage = memoryMatch && memoryMatch[1] ? parseInt(memoryMatch[1], 10) : 0;

    const totalRequests = this.stats.hits + this.stats.misses;
    const hitRate = totalRequests > 0 ? this.stats.hits / totalRequests : 0;
    const missRate = totalRequests > 0 ? this.stats.misses / totalRequests : 0;

    return {
      hitRate,
      missRate,
      totalHits: this.stats.hits,
      totalMisses: this.stats.misses,
      evictionCount: this.stats.evictions,
      memoryUsage,
      keyCount,
    };
  }

  async clear(): Promise<void> {
    const keys = await this.client.keys(`${this.namespace}:*`);
    if (keys.length > 0) {
      await this.client.del(keys);
    }
    this.stats = { hits: 0, misses: 0, evictions: 0 };
  }
}
