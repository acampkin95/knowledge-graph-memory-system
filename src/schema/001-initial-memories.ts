import type { Migration } from '../types/database.js';

export const initialMemoriesMigration: Migration = {
  version: 1,
  description: 'Create initial memories table for hybrid storage',
  up: async (db: any) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        embedding BLOB NOT NULL,
        timestamp INTEGER NOT NULL,
        importance REAL DEFAULT 0.5 CHECK (importance >= 0 AND importance <= 1),
        access_count INTEGER DEFAULT 0,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_memories_importance ON memories(importance DESC);
      CREATE INDEX IF NOT EXISTS idx_memories_timestamp ON memories(timestamp DESC);
      CREATE INDEX IF NOT EXISTS idx_memories_access_count ON memories(access_count DESC);
    `);
  },
  down: async (db: any) => {
    db.exec(`
      DROP INDEX IF EXISTS idx_memories_access_count;
      DROP INDEX IF EXISTS idx_memories_timestamp;
      DROP INDEX IF EXISTS idx_memories_importance;
      DROP TABLE IF EXISTS memories;
    `);
  },
};
