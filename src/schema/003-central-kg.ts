import type { Migration } from '../types/database.js';

export const centralKnowledgeGraphMigration: Migration = {
  version: 3,
  description: 'Create central knowledge graph tables (nodes, edges, FTS)',
  up: async (db: any) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS kg_nodes (
        id TEXT PRIMARY KEY,
        namespace TEXT NOT NULL DEFAULT 'general',
        type TEXT NOT NULL,
        content TEXT NOT NULL,
        embedding BLOB,
        metadata TEXT,
        importance REAL DEFAULT 0.5 CHECK (importance >= 0 AND importance <= 1),
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_kg_nodes_namespace ON kg_nodes(namespace);
      CREATE INDEX IF NOT EXISTS idx_kg_nodes_type ON kg_nodes(type);
      CREATE INDEX IF NOT EXISTS idx_kg_nodes_importance ON kg_nodes(importance DESC);

      CREATE TABLE IF NOT EXISTS kg_edges (
        id TEXT PRIMARY KEY,
        source_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        relation_type TEXT NOT NULL,
        weight REAL DEFAULT 1.0 CHECK (weight >= 0 AND weight <= 1),
        metadata TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        FOREIGN KEY (source_id) REFERENCES kg_nodes(id) ON DELETE CASCADE,
        FOREIGN KEY (target_id) REFERENCES kg_nodes(id) ON DELETE CASCADE,
        UNIQUE(source_id, target_id, relation_type)
      );

      CREATE INDEX IF NOT EXISTS idx_kg_edges_source ON kg_edges(source_id);
      CREATE INDEX IF NOT EXISTS idx_kg_edges_target ON kg_edges(target_id);
      CREATE INDEX IF NOT EXISTS idx_kg_edges_relation ON kg_edges(relation_type);

      CREATE VIRTUAL TABLE IF NOT EXISTS kg_nodes_fts USING fts5(
        id UNINDEXED,
        namespace,
        type,
        content,
        content=kg_nodes,
        content_rowid=rowid
      );

      CREATE TRIGGER IF NOT EXISTS kg_nodes_fts_insert AFTER INSERT ON kg_nodes BEGIN
        INSERT INTO kg_nodes_fts(id, namespace, type, content)
        VALUES (new.id, new.namespace, new.type, new.content);
      END;

      CREATE TRIGGER IF NOT EXISTS kg_nodes_fts_delete AFTER DELETE ON kg_nodes BEGIN
        DELETE FROM kg_nodes_fts WHERE id = old.id;
      END;

      CREATE TRIGGER IF NOT EXISTS kg_nodes_fts_update AFTER UPDATE ON kg_nodes BEGIN
        DELETE FROM kg_nodes_fts WHERE id = old.id;
        INSERT INTO kg_nodes_fts(id, namespace, type, content)
        VALUES (new.id, new.namespace, new.type, new.content);
      END;
    `);
  },
  down: async (db: any) => {
    db.exec(`
      DROP TRIGGER IF EXISTS kg_nodes_fts_update;
      DROP TRIGGER IF EXISTS kg_nodes_fts_delete;
      DROP TRIGGER IF EXISTS kg_nodes_fts_insert;
      DROP TABLE IF EXISTS kg_nodes_fts;

      DROP INDEX IF EXISTS idx_kg_edges_relation;
      DROP INDEX IF EXISTS idx_kg_edges_target;
      DROP INDEX IF EXISTS idx_kg_edges_source;
      DROP TABLE IF EXISTS kg_edges;

      DROP INDEX IF EXISTS idx_kg_nodes_importance;
      DROP INDEX IF EXISTS idx_kg_nodes_type;
      DROP INDEX IF EXISTS idx_kg_nodes_namespace;
      DROP TABLE IF EXISTS kg_nodes;
    `);
  },
};
