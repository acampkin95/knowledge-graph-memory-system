import type { Migration } from '../types/database.js';

export const vectorTablesMigration: Migration = {
  version: 4,
  description: 'Add sqlite-vec virtual tables for vector similarity search',
  up: async (db: any) => {
    try {
      const extensionPath = require.resolve('sqlite-vec-darwin-arm64/vec0.dylib');
      db.loadExtension(extensionPath);
    } catch (error: any) => {
      const isAlreadyLoaded = error.message?.includes('already exists') ?? false;
      if (isAlreadyLoaded) {
        console.info('sqlite-vec extension already loaded');
      } else {
        console.warn('Failed to load sqlite-vec extension:', error);
        throw new Error('sqlite-vec extension is required for vector search. Install platform-specific binary: npm install sqlite-vec-darwin-arm64');
      }
    }

    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS memory_vec USING vec0(
        embedding FLOAT[1536],
        rowid INTEGER PRIMARY KEY
      );

      CREATE VIRTUAL TABLE IF NOT EXISTS kg_nodes_vec USING vec0(
        embedding FLOAT[1536],
        node_id TEXT NOT NULL
      );
    `);
  },
  down: async (db: any) => {
    db.exec(`
      DROP TABLE IF EXISTS kg_nodes_vec;
      DROP TABLE IF EXISTS memory_vec;
    `);
  },
};
