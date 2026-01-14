import type { Migration } from '../types/database.js';

export const embeddingCacheMigration: Migration = {
  version: 5,
  description: 'Create embedding cache table for deduplication',
  up: async (db: any) => {
    db.exec(`
      -- Embedding cache table for deduplication
      CREATE TABLE IF NOT EXISTS embedding_cache (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        content_hash TEXT NOT NULL UNIQUE,
        content_preview TEXT NOT NULL,
        embedding BLOB NOT NULL,
        model TEXT NOT NULL,
        dimensions INTEGER NOT NULL,
        token_count INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        last_accessed_at INTEGER DEFAULT (strftime('%s', 'now')),
        access_count INTEGER DEFAULT 1,
        
        -- Index for fast lookups by hash
        CONSTRAINT content_hash_unique UNIQUE (content_hash)
      );

      -- Index for finding old entries for cleanup
      CREATE INDEX IF NOT EXISTS idx_embedding_cache_accessed 
        ON embedding_cache(last_accessed_at);

      -- Index for finding popular entries
      CREATE INDEX IF NOT EXISTS idx_embedding_cache_count 
        ON embedding_cache(access_count DESC);

      -- Index for cleanup by creation time
      CREATE INDEX IF NOT EXISTS idx_embedding_cache_created 
        ON embedding_cache(created_at);

      -- Statistics table for embedding operations
      CREATE TABLE IF NOT EXISTS embedding_stats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL UNIQUE,
        total_requests INTEGER DEFAULT 0,
        cache_hits INTEGER DEFAULT 0,
        cache_misses INTEGER DEFAULT 0,
        total_tokens INTEGER DEFAULT 0,
        total_cost REAL DEFAULT 0,
        avg_latency_ms REAL DEFAULT 0,
        provider TEXT DEFAULT 'unknown',
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );

      -- Index for daily stats lookup
      CREATE INDEX IF NOT EXISTS idx_embedding_stats_date 
        ON embedding_stats(date);
    `);
  },
  down: async (db: any) => {
    db.exec(`
      DROP INDEX IF EXISTS idx_embedding_stats_date;
      DROP TABLE IF EXISTS embedding_stats;

      DROP INDEX IF EXISTS idx_embedding_cache_created;
      DROP INDEX IF EXISTS idx_embedding_cache_count;
      DROP INDEX IF EXISTS idx_embedding_cache_accessed;
      DROP TABLE IF EXISTS embedding_cache;
    `);
  },
};
