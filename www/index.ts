/**
 * Embedding module - providers, caching, and pipeline
 * @module embedding
 */

import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  EmbeddingProvider,
  EmbeddingCache,
  CacheStats,
  EmbeddingProviderConfig,
} from '../types/embedding.js';
import { createEmbeddingProvider } from './base.js';
import { logger } from '../utils/logger.js';

export { BaseEmbeddingProvider, createEmbeddingProvider } from './base.js';
export { OllamaEmbeddingProvider } from './ollama.js';
export { OpenAIEmbeddingProvider } from './openai.js';

// =============================================================================
// LRU CACHE (L1 - In-Memory)
// =============================================================================

interface CacheEntry {
  embedding: Float32Array;
  accessTime: number;
}

export class LRUCache {
  private cache = new Map<string, CacheEntry>();
  private maxSize: number;
  private hits = 0;
  private misses = 0;

  constructor(maxSizeBytes: number, avgEmbeddingSize = 3072) {
    // Estimate max entries based on average embedding size (768 dims * 4 bytes)
    this.maxSize = Math.floor(maxSizeBytes / avgEmbeddingSize);
  }

  get(key: string): Float32Array | null {
    const entry = this.cache.get(key);
    if (!entry) {
      this.misses++;
      return null;
    }
    
    // Update access time (LRU behavior)
    entry.accessTime = Date.now();
    this.hits++;
    return entry.embedding;
  }

  set(key: string, embedding: Float32Array): void {
    // Evict if at capacity
    if (this.cache.size >= this.maxSize) {
      this.evictOldest();
    }
    
    this.cache.set(key, {
      embedding,
      accessTime: Date.now(),
    });
  }

  has(key: string): boolean {
    return this.cache.has(key);
  }

  clear(): void {
    this.cache.clear();
    this.hits = 0;
    this.misses = 0;
  }

  stats(): { size: number; hits: number; misses: number; hitRate: number } {
    const total = this.hits + this.misses;
    return {
      size: this.cache.size,
      hits: this.hits,
      misses: this.misses,
      hitRate: total > 0 ? this.hits / total : 0,
    };
  }

  private evictOldest(): void {
    let oldestKey: string | null = null;
    let oldestTime = Infinity;

    for (const [key, entry] of this.cache) {
      if (entry.accessTime < oldestTime) {
        oldestTime = entry.accessTime;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      this.cache.delete(oldestKey);
    }
  }
}

// =============================================================================
// SQLITE CACHE (L2 - Persistent)
// =============================================================================

export class SQLiteEmbeddingCache implements EmbeddingCache {
  private db: Database.Database;
  private l1: LRUCache;
  private log = logger.child({ module: 'embedding-cache' });

  constructor(db: Database.Database, l1SizeMB = 100) {
    this.db = db;
    this.l1 = new LRUCache(l1SizeMB * 1024 * 1024);
  }

  async get(contentHash: string, model: string): Promise<Float32Array | null> {
    const key = `${contentHash}:${model}`;

    // Check L1 first
    const l1Result = this.l1.get(key);
    if (l1Result) {
      return l1Result;
    }

    // Check L2 (SQLite)
    try {
      const row = this.db.prepare(`
        SELECT embedding, dimensions FROM embedding_cache 
        WHERE content_hash = ? AND model = ?
      `).get(contentHash, model) as { embedding: Buffer; dimensions: number } | undefined;

      if (row) {
        // Update access tracking
        this.db.prepare(`
          UPDATE embedding_cache 
          SET access_count = access_count + 1, last_access = CURRENT_TIMESTAMP
          WHERE content_hash = ? AND model = ?
        `).run(contentHash, model);

        const embedding = new Float32Array(row.embedding.buffer, row.embedding.byteOffset, row.dimensions);
        
        // Promote to L1
        this.l1.set(key, embedding);
        
        return embedding;
      }
    } catch (err) {
      this.log.error({ err, contentHash }, 'Failed to get from L2 cache');
    }

    return null;
  }

  async set(contentHash: string, model: string, embedding: Float32Array): Promise<void> {
    const key = `${contentHash}:${model}`;

    // Set in L1
    this.l1.set(key, embedding);

    // Set in L2
    try {
      const buffer = Buffer.from(embedding.buffer);
      this.db.prepare(`
        INSERT OR REPLACE INTO embedding_cache 
        (content_hash, model, embedding, dimensions, created_at, access_count, last_access)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, 1, CURRENT_TIMESTAMP)
      `).run(contentHash, model, buffer, embedding.length);
    } catch (err) {
      this.log.error({ err, contentHash }, 'Failed to set in L2 cache');
    }
  }

  async has(contentHash: string, model: string): Promise<boolean> {
    const key = `${contentHash}:${model}`;
    
    if (this.l1.has(key)) return true;

    const row = this.db.prepare(`
      SELECT 1 FROM embedding_cache WHERE content_hash = ? AND model = ?
    `).get(contentHash, model);

    return !!row;
  }

  stats(): CacheStats {
    const l1Stats = this.l1.stats();
    
    const l2Row = this.db.prepare(`
      SELECT COUNT(*) as count, SUM(access_count) as total_access FROM embedding_cache
    `).get() as { count: number; total_access: number };

    return {
      l1_size: l1Stats.size,
      l1_hits: l1Stats.hits,
      l1_misses: l1Stats.misses,
      l2_size: l2Row?.count ?? 0,
      l2_hits: 0, // Would need separate tracking
      l2_misses: 0,
      hit_rate: l1Stats.hitRate,
    };
  }

  async clear(): Promise<void> {
    this.l1.clear();
    this.db.prepare('DELETE FROM embedding_cache').run();
  }

  async evict(maxAgeDays = 30): Promise<number> {
    const result = this.db.prepare(`
      DELETE FROM embedding_cache 
      WHERE last_access < datetime('now', '-' || ? || ' days')
    `).run(maxAgeDays);

    this.log.info({ evicted: result.changes, maxAgeDays }, 'Evicted old cache entries');
    return result.changes;
  }
}

// =============================================================================
// EMBEDDING PIPELINE
// =============================================================================

export interface EmbeddingPipelineConfig {
  provider: EmbeddingProviderConfig;
  fallbackProvider?: EmbeddingProviderConfig;
  db: Database.Database;
  cacheL1SizeMB?: number;
}

export class EmbeddingPipeline {
  private provider: EmbeddingProvider;
  private fallbackProvider?: EmbeddingProvider;
  private cache: SQLiteEmbeddingCache;
  private log = logger.child({ module: 'embedding-pipeline' });

  private constructor(
    provider: EmbeddingProvider,
    cache: SQLiteEmbeddingCache,
    fallbackProvider?: EmbeddingProvider
  ) {
    this.provider = provider;
    this.fallbackProvider = fallbackProvider;
    this.cache = cache;
  }

  static async create(config: EmbeddingPipelineConfig): Promise<EmbeddingPipeline> {
    const provider = await createEmbeddingProvider(config.provider);
    const fallback = config.fallbackProvider
      ? await createEmbeddingProvider(config.fallbackProvider)
      : undefined;
    const cache = new SQLiteEmbeddingCache(config.db, config.cacheL1SizeMB);

    return new EmbeddingPipeline(provider, cache, fallback);
  }

  async embed(text: string): Promise<{ embedding: Float32Array; cached: boolean; model: string }> {
    const hash = this.hashContent(text);
    const model = this.provider.model;

    // Check cache
    const cached = await this.cache.get(hash, model);
    if (cached) {
      return { embedding: cached, cached: true, model };
    }

    // Generate embedding
    try {
      const embedding = await this.provider.embed(text);
      await this.cache.set(hash, model, embedding);
      return { embedding, cached: false, model };
    } catch (err) {
      // Try fallback
      if (this.fallbackProvider) {
        this.log.warn({ err }, 'Primary provider failed, trying fallback');
        const embedding = await this.fallbackProvider.embed(text);
        await this.cache.set(hash, this.fallbackProvider.model, embedding);
        return { embedding, cached: false, model: this.fallbackProvider.model };
      }
      throw err;
    }
  }

  async embedBatch(texts: string[]): Promise<{ embeddings: Float32Array[]; cached: number; model: string }> {
    const results: Float32Array[] = new Array(texts.length);
    const uncachedIndices: number[] = [];
    const uncachedTexts: string[] = [];
    let cachedCount = 0;
    const model = this.provider.model;

    // Check cache for each text
    for (let i = 0; i < texts.length; i++) {
      const hash = this.hashContent(texts[i]);
      const cached = await this.cache.get(hash, model);
      
      if (cached) {
        results[i] = cached;
        cachedCount++;
      } else {
        uncachedIndices.push(i);
        uncachedTexts.push(texts[i]);
      }
    }

    // Generate embeddings for uncached texts
    if (uncachedTexts.length > 0) {
      try {
        const newEmbeddings = await this.provider.embedBatch(uncachedTexts);
        
        for (let i = 0; i < uncachedIndices.length; i++) {
          const originalIndex = uncachedIndices[i];
          results[originalIndex] = newEmbeddings[i];
          
          // Cache the new embedding
          const hash = this.hashContent(texts[originalIndex]);
          await this.cache.set(hash, model, newEmbeddings[i]);
        }
      } catch (err) {
        if (this.fallbackProvider) {
          this.log.warn({ err }, 'Primary batch failed, trying fallback');
          const newEmbeddings = await this.fallbackProvider.embedBatch(uncachedTexts);
          
          for (let i = 0; i < uncachedIndices.length; i++) {
            results[uncachedIndices[i]] = newEmbeddings[i];
          }
        } else {
          throw err;
        }
      }
    }

    return { embeddings: results, cached: cachedCount, model };
  }

  get dimensions(): number {
    return this.provider.dimensions;
  }

  cacheStats(): CacheStats {
    return this.cache.stats();
  }

  async healthCheck(): Promise<boolean> {
    return this.provider.healthCheck();
  }

  private hashContent(text: string): string {
    return createHash('sha256').update(text).digest('hex').slice(0, 32);
  }
}
