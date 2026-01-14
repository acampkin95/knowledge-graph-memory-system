/**
 * Embedding Cache Manager
 * 
 * Provides LRU caching for embedding vectors with content-based deduplication.
 * Uses SQLite for persistent storage with indexed lookups.
 */

import Database from 'better-sqlite3';
import { createHash } from 'crypto';
import type { EmbeddingResult } from '../types/embedding.js';

/**
 * Configuration for the embedding cache
 */
export interface EmbeddingCacheConfig {
  /** Maximum number of cached embeddings */
  maxSize?: number;
  
  /** TTL for cache entries in seconds (0 = no expiry) */
  ttl?: number;
  
  /** Minimum access count to keep entry */
  minAccessCount?: number;
  
  /** Whether to track statistics */
  trackStats?: boolean;
}

/**
 * Statistics for the embedding cache
 */
export interface EmbeddingCacheStats {
  /** Total cache lookups */
  totalLookups: number;
  
  /** Cache hits */
  hits: number;
  
  /** Cache misses */
  misses: number;
  
  /** Number of entries inserted */
  insertions: number;
  
  /** Number of entries evicted */
  evictions: number;
  
  /** Current cache size */
  currentSize: number;
  
  /** Cache hit rate as percentage */
  hitRate: number;
}

/**
 * Cached embedding entry
 */
export interface CachedEmbedding {
  /** SHA256 hash of the content */
  contentHash: string;
  
  /** First 100 chars of content for preview */
  contentPreview: string;
  
  /** The embedding vector */
  embedding: Float32Array;
  
  /** Model used to generate */
  model: string;
  
  /** Embedding dimensions */
  dimensions: number;
  
  /** Token count */
  tokenCount: number;
  
  /** When the entry was created */
  createdAt: number;
  
  /** When the entry was last accessed */
  lastAccessedAt: number;
  
  /** Number of times accessed */
  accessCount: number;
}

/**
 * Result of a cache lookup
 */
export interface CacheLookupResult {
  /** Whether the embedding was found in cache */
  hit: boolean;
  
  /** The cached embedding (if hit) */
  embedding?: CachedEmbedding;
  
  /** Time in ms for the lookup */
  lookupTimeMs: number;
}

/**
 * Embedding Cache Manager
 * 
 * Provides:
 * - Content-based deduplication using SHA256 hashes
 * - LRU-style eviction based on access count and recency
 * - Statistics tracking
 * - SQLite-backed persistent storage
 */
export class EmbeddingCacheManager {
  private db: Database.Database;
  private config: Required<EmbeddingCacheConfig>;
  private stats: EmbeddingCacheStats;
  private preparedStatements!: {
    findByHash: Database.Statement;
    insert: Database.Statement;
    updateAccess: Database.Statement;
    getLeastAccessed: Database.Statement;
    getOldest: Database.Statement;
    cleanup: Database.Statement;
    getSize: Database.Statement;
  };

  constructor(db: Database.Database, config: EmbeddingCacheConfig = {}) {
    this.db = db;
    this.config = {
      maxSize: config.maxSize ?? 10000,
      ttl: config.ttl ?? 0,
      minAccessCount: config.minAccessCount ?? 1,
      trackStats: config.trackStats ?? true,
    };
    
    this.stats = {
      totalLookups: 0,
      hits: 0,
      misses: 0,
      insertions: 0,
      evictions: 0,
      currentSize: 0,
      hitRate: 0,
    };

    this.prepareStatements();
    this.initializeStats();
  }

  /**
   * Prepare cached SQL statements for performance
   */
  private prepareStatements(): void {
    this.preparedStatements = {
      findByHash: this.db.prepare(`
        SELECT * FROM embedding_cache WHERE content_hash = ? AND (model = ? OR ? = '')
      `),
      
      insert: this.db.prepare(`
        INSERT INTO embedding_cache 
        (content_hash, content_preview, embedding, model, dimensions, token_count, access_count)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `),
      
      updateAccess: this.db.prepare(`
        UPDATE embedding_cache 
        SET last_accessed_at = strftime('%s', 'now'),
            access_count = access_count + 1
        WHERE content_hash = ?
      `),
      
      getLeastAccessed: this.db.prepare(`
        SELECT content_hash FROM embedding_cache
        ORDER BY access_count ASC, last_accessed_at ASC
        LIMIT ?
      `),
      
      getOldest: this.db.prepare(`
        SELECT content_hash FROM embedding_cache
        WHERE created_at < strftime('%s', 'now') - ?
        ORDER BY created_at ASC
        LIMIT ?
      `),
      
      cleanup: this.db.prepare(`
        DELETE FROM embedding_cache WHERE content_hash = ?
      `),
      
      getSize: this.db.prepare(`
        SELECT COUNT(*) as count FROM embedding_cache
      `),
    };
  }

  /**
   * Initialize cache statistics from database
   */
  private initializeStats(): void {
    const sizeResult = this.preparedStatements.getSize.get() as { count: number };
    this.stats.currentSize = sizeResult.count;
  }

  /**
   * Generate SHA256 hash of content
   */
  private hashContent(content: string): string {
    return createHash('sha256').update(content, 'utf8').digest('hex');
  }

  /**
   * Serialize Float32Array to Blob for storage
   */
  private embeddingToBlob(embedding: Float32Array): Buffer {
    return Buffer.from(embedding.buffer);
  }

  /**
   * Deserialize Blob to Float32Array
   */
  private blobToEmbedding(blob: Buffer, dimensions: number): Float32Array {
    return new Float32Array(blob.buffer, blob.byteOffset, dimensions);
  }

  /**
   * Get or create a cached embedding
   * 
   * @param content - The text content to embed
   * @param model - The model to use
   * @param embedFn - Function to generate embedding if not cached
   * @returns The embedding result (from cache or newly generated)
   */
  async getOrCreate(
    content: string,
    model: string,
    embedFn: () => Promise<EmbeddingResult>
  ): Promise<EmbeddingResult> {
    const contentHash = this.hashContent(content);
    
    // Try to find in cache
    const cached = this.findByHash(contentHash, model);
    
    if (cached) {
      // Update access stats
      this.updateAccess(contentHash);
      this.recordHit();
      
      return {
        embedding: cached.embedding,
        tokens: cached.tokenCount,
        model: cached.model,
        latency: 0,
        provider: 'cache',
      };
    }
    
    // Cache miss - generate embedding
    this.recordMiss();
    const result = await embedFn();
    
    // Store in cache
    await this.insert(contentHash, content, result, model);
    
    return result;
  }

  /**
   * Find an embedding by content hash
   */
  findByHash(contentHash: string, model: string): CachedEmbedding | null {
    const row = this.preparedStatements.findByHash.get(contentHash, model, model) as
      | {
          content_hash: string;
          content_preview: string;
          embedding: Buffer;
          model: string;
          dimensions: number;
          token_count: number;
          created_at: number;
          last_accessed_at: number;
          access_count: number;
        }
      | undefined;

    if (!row) {
      if (this.config.trackStats) {
        this.stats.totalLookups++;
        this.stats.misses++;
        this.stats.hitRate = (this.stats.hits / this.stats.totalLookups) * 100;
      }
      return null;
    }

    if (this.config.trackStats) {
      this.stats.totalLookups++;
      this.stats.hits++;
      this.stats.hitRate = (this.stats.hits / this.stats.totalLookups) * 100;
    }

    return {
      contentHash: row.content_hash,
      contentPreview: row.content_preview,
      embedding: this.blobToEmbedding(row.embedding, row.dimensions),
      model: row.model,
      dimensions: row.dimensions,
      tokenCount: row.token_count,
      createdAt: row.created_at,
      lastAccessedAt: row.last_accessed_at,
      accessCount: row.access_count,
    };
  }

  /**
   * Insert a new embedding into the cache
   */
  async insert(
    contentHash: string,
    content: string,
    result: EmbeddingResult,
    model: string
  ): Promise<void> {
    const preview = content.substring(0, 100);
    const blob = this.embeddingToBlob(result.embedding);
    
    try {
      this.preparedStatements.insert.run(
        contentHash,
        preview,
        blob,
        model,
        result.embedding.length,
        result.tokens
      );
      
      this.stats.insertions++;
      this.stats.currentSize++;
      
      // Check if we need to evict entries
      if (this.stats.currentSize > this.config.maxSize) {
        await this.evictLRU();
      }
    } catch (error: unknown) {
      // Handle unique constraint violation (duplicate insert)
      if (error instanceof Error && error.message.includes('UNIQUE constraint')) {
        // Content already exists, update access time instead
        this.updateAccess(contentHash);
      } else {
        throw error;
      }
    }
  }

  /**
   * Update access time and count for a cache entry
   */
  updateAccess(contentHash: string): void {
    this.preparedStatements.updateAccess.run(contentHash);
  }

  /**
   * Evict least recently used entries when cache is full
   */
  async evictLRU(): Promise<void> {
    const toEvict = Math.floor(this.config.maxSize * 0.1); // Evict 10% when full
    const evicted = this.preparedStatements.getLeastAccessed.all(toEvict) as
      | { content_hash: string }[]
      | undefined;

    if (evicted) {
      for (const row of evicted) {
        this.preparedStatements.cleanup.run(row.content_hash);
        this.stats.evictions++;
        this.stats.currentSize--;
      }
    }
  }

  /**
   * Clean up expired entries
   */
  async cleanupExpired(): Promise<number> {
    if (this.config.ttl <= 0) {
      return 0;
    }

    const toEvict = Math.floor(this.config.maxSize * 0.2); // Clean up to 20% old entries
    const oldEntries = this.preparedStatements.getOldest.all(
      this.config.ttl,
      toEvict
    ) as { content_hash: string }[] | undefined;

    if (oldEntries) {
      for (const row of oldEntries) {
        this.preparedStatements.cleanup.run(row.content_hash);
        this.stats.evictions++;
        this.stats.currentSize--;
      }
    }

    return oldEntries?.length ?? 0;
  }

  /**
   * Record a cache hit
   */
  private recordHit(): void {
    if (!this.config.trackStats) return;
    
    this.stats.totalLookups++;
    this.stats.hits++;
    this.stats.hitRate = (this.stats.hits / this.stats.totalLookups) * 100;
  }

  /**
   * Record a cache miss
   */
  private recordMiss(): void {
    if (!this.config.trackStats) return;
    
    this.stats.totalLookups++;
    this.stats.misses++;
    this.stats.hitRate = (this.stats.hits / this.stats.totalLookups) * 100;
  }

  /**
   * Get current cache statistics
   */
  getStats(): EmbeddingCacheStats {
    // Refresh current size
    const sizeResult = this.preparedStatements.getSize.get() as { count: number };
    this.stats.currentSize = sizeResult.count;
    
    return { ...this.stats };
  }

  /**
   * Clear all cache entries (但不重置统计)
   */
  async clear(): Promise<void> {
    this.db.prepare('DELETE FROM embedding_cache').run();
    this.stats.currentSize = 0;
  }

  /**
   * Reset statistics
   */
  resetStats(): void {
    this.stats = {
      totalLookups: 0,
      hits: 0,
      misses: 0,
      insertions: 0,
      evictions: 0,
      currentSize: this.stats.currentSize,
      hitRate: 0,
    };
  }

  /**
   * Get cache hit rate as percentage
   */
  getHitRate(): number {
    return this.stats.hitRate;
  }

  /**
   * Check if cache is healthy (can perform operations)
   */
  async isHealthy(): Promise<boolean> {
    try {
      this.preparedStatements.getSize.get();
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get cache size
   */
  getSize(): number {
    return this.stats.currentSize;
  }

  /**
   * Get cache capacity
   */
  getCapacity(): number {
    return this.config.maxSize;
  }
}

/**
 * Create an embedding cache manager
 */
export function createEmbeddingCache(
  db: Database.Database,
  config?: EmbeddingCacheConfig
): EmbeddingCacheManager {
  return new EmbeddingCacheManager(db, config);
}
