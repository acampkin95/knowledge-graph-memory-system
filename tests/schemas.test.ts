import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SQLiteManager } from '../src/db/sqlite-manager.js';
import { initialMemoriesMigration } from '../src/schema/001-initial-memories.js';
import { projectStoreMigration } from '../src/schema/002-project-store-tables.js';
import { centralKnowledgeGraphMigration } from '../src/schema/003-central-kg.js';
import { vectorTablesMigration } from '../src/schema/004-vector-tables.js';
import { embeddingCacheMigration } from '../src/schema/005-embedding-cache.js';

describe('Database Schemas', () => {
  let sqliteManager: SQLiteManager;

  beforeEach(async () => {
    sqliteManager = new SQLiteManager();
    await sqliteManager.connect({
      path: ':memory:',
      mode: 'write-ahead-log',
    });
  });

  afterEach(async () => {
    await sqliteManager.close();
  });

  describe('Migration System', () => {
    it('should apply migrations in order', async () => {
      await sqliteManager.migrate([
        initialMemoriesMigration,
        projectStoreMigration,
        centralKnowledgeGraphMigration,
        vectorTablesMigration,
        embeddingCacheMigration,
      ]);

      const db = sqliteManager.getDatabase();
      expect(db).toBeDefined();

      const migrations = db!
        .prepare('SELECT version, description FROM _migrations ORDER BY version')
        .all() as any[];

      expect(migrations).toHaveLength(5);
      expect(migrations[0].version).toBe(1);
      expect(migrations[1].version).toBe(2);
      expect(migrations[2].version).toBe(3);
      expect(migrations[3].version).toBe(4);
      expect(migrations[4].version).toBe(5);
    });

    it('should not reapply already applied migrations', async () => {
      await sqliteManager.migrate([initialMemoriesMigration]);
      await sqliteManager.migrate([
        initialMemoriesMigration,
        projectStoreMigration,
      ]);

      const db = sqliteManager.getDatabase();
      const migrations = db!
        .prepare('SELECT COUNT(*) as count FROM _migrations')
        .get() as any;

      expect(migrations.count).toBe(2);
    });
  });

  describe('Memories Table', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([initialMemoriesMigration]);
    });

    it('should enforce importance constraints', () => {
      const db = sqliteManager.getDatabase();

      expect(() => {
        db!.prepare(
          'INSERT INTO memories (id, content, embedding, timestamp, importance) VALUES (?, ?, ?, ?, ?)'
        ).run('test-1', 'content', Buffer.from([0, 1, 2]), Date.now(), 1.5);
      }).toThrow();

      expect(() => {
        db!.prepare(
          'INSERT INTO memories (id, content, embedding, timestamp, importance) VALUES (?, ?, ?, ?, ?)'
        ).run('test-2', 'content', Buffer.from([0, 1, 2]), Date.now(), -0.1);
      }).toThrow();
    });

    it('should create proper indexes', () => {
      const db = sqliteManager.getDatabase();

      const indexes = db!
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='memories'")
        .all() as any[];

      const indexNames = indexes.map((idx) => idx.name);
      expect(indexNames).toContain('idx_memories_importance');
      expect(indexNames).toContain('idx_memories_timestamp');
      expect(indexNames).toContain('idx_memories_access_count');
    });
  });

  describe('Plan Nodes Table', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([projectStoreMigration]);
    });

    it('should enforce type constraints', () => {
      const db = sqliteManager.getDatabase();

      expect(() => {
        db!.prepare(
          'INSERT INTO plan_nodes (id, type, title, project_id) VALUES (?, ?, ?, ?)'
        ).run('test-1', 'invalid_type', 'Test', 'proj-1');
      }).toThrow();
    });

    it('should enforce status constraints', () => {
      const db = sqliteManager.getDatabase();

      expect(() => {
        db!.prepare(
          'INSERT INTO plan_nodes (id, type, title, status, project_id) VALUES (?, ?, ?, ?, ?)'
        ).run('test-1', 'task', 'Test', 'invalid_status', 'proj-1');
      }).toThrow();
    });

    it('should cascade delete children when parent deleted', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO plan_nodes (id, type, title, project_id) VALUES (?, ?, ?, ?)'
      ).run('parent-1', 'goal', 'Parent', 'proj-1');

      db!.prepare(
        'INSERT INTO plan_nodes (id, type, title, parent_id, project_id) VALUES (?, ?, ?, ?, ?)'
      ).run('child-1', 'task', 'Child', 'parent-1', 'proj-1');

      db!.prepare('DELETE FROM plan_nodes WHERE id = ?').run('parent-1');

      const remaining = db!
        .prepare('SELECT COUNT(*) as count FROM plan_nodes WHERE id = ?')
        .get('child-1') as any;

      expect(remaining.count).toBe(0);
    });
  });

  describe('Rules Table', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([projectStoreMigration]);
    });

    it('should enforce scope constraints', () => {
      const db = sqliteManager.getDatabase();

      expect(() => {
        db!.prepare(
          'INSERT INTO rules (id, category, title, content, scope) VALUES (?, ?, ?, ?, ?)'
        ).run('test-1', 'test', 'Test', 'Content', 'invalid_scope');
      }).toThrow();
    });

    it('should enforce priority constraints', () => {
      const db = sqliteManager.getDatabase();

      expect(() => {
        db!.prepare(
          'INSERT INTO rules (id, category, title, content, priority) VALUES (?, ?, ?, ?, ?)'
        ).run('test-1', 'test', 'Test', 'Content', 11);
      }).toThrow();
    });
  });

  describe('Todos Table', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([projectStoreMigration]);
    });

    it('should allow hierarchical structure', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO todos (id, content, project_id) VALUES (?, ?, ?)'
      ).run('parent-1', 'Parent Todo', 'proj-1');

      db!.prepare(
        'INSERT INTO todos (id, content, parent_id, project_id) VALUES (?, ?, ?, ?)'
      ).run('child-1', 'Child Todo', 'parent-1', 'proj-1');

      const child = db!
        .prepare('SELECT parent_id FROM todos WHERE id = ?')
        .get('child-1') as any;

      expect(child.parent_id).toBe('parent-1');
    });

    it('should set plan_node_id to null when plan_node deleted', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO plan_nodes (id, type, title, project_id) VALUES (?, ?, ?, ?)'
      ).run('plan-1', 'task', 'Plan', 'proj-1');

      db!.prepare(
        'INSERT INTO todos (id, content, plan_node_id, project_id) VALUES (?, ?, ?, ?)'
      ).run('todo-1', 'Todo', 'plan-1', 'proj-1');

      db!.prepare('DELETE FROM plan_nodes WHERE id = ?').run('plan-1');

      const todo = db!
        .prepare('SELECT plan_node_id FROM todos WHERE id = ?')
        .get('todo-1') as any;

      expect(todo.plan_node_id).toBeNull();
    });
  });

  describe('Knowledge Graph', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([centralKnowledgeGraphMigration]);
    });

    it('should create nodes and edges', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-1', 'general', 'concept', 'Node 1');

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-2', 'general', 'concept', 'Node 2');

      db!.prepare(
        'INSERT INTO kg_edges (id, source_id, target_id, relation_type) VALUES (?, ?, ?, ?)'
      ).run('edge-1', 'node-1', 'node-2', 'relates_to');

      const edge = db!
        .prepare('SELECT * FROM kg_edges WHERE id = ?')
        .get('edge-1') as any;

      expect(edge.source_id).toBe('node-1');
      expect(edge.target_id).toBe('node-2');
      expect(edge.relation_type).toBe('relates_to');
    });

    it('should prevent duplicate edges', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-1', 'general', 'concept', 'Node 1');

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-2', 'general', 'concept', 'Node 2');

      db!.prepare(
        'INSERT INTO kg_edges (id, source_id, target_id, relation_type) VALUES (?, ?, ?, ?)'
      ).run('edge-1', 'node-1', 'node-2', 'relates_to');

      expect(() => {
        db!.prepare(
          'INSERT INTO kg_edges (id, source_id, target_id, relation_type) VALUES (?, ?, ?, ?)'
        ).run('edge-2', 'node-1', 'node-2', 'relates_to');
      }).toThrow();
    });

    it('should sync FTS table via triggers', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-1', 'general', 'concept', 'searchable content');

      const ftsResults = db!
        .prepare("SELECT id FROM kg_nodes_fts WHERE content MATCH 'searchable'")
        .all() as any[];

      expect(ftsResults).toHaveLength(1);
      expect(ftsResults[0].id).toBe('node-1');
    });

    it('should cascade delete edges when nodes deleted', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-1', 'general', 'concept', 'Node 1');

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content) VALUES (?, ?, ?, ?)'
      ).run('node-2', 'general', 'concept', 'Node 2');

      db!.prepare(
        'INSERT INTO kg_edges (id, source_id, target_id, relation_type) VALUES (?, ?, ?, ?)'
      ).run('edge-1', 'node-1', 'node-2', 'relates_to');

      db!.prepare('DELETE FROM kg_nodes WHERE id = ?').run('node-1');

      const remaining = db!
        .prepare('SELECT COUNT(*) as count FROM kg_edges WHERE id = ?')
        .get('edge-1') as any;

      expect(remaining.count).toBe(0);
    });
  });

  describe('Embedding Cache', () => {
    beforeEach(async () => {
      await sqliteManager.migrate([embeddingCacheMigration]);
    });

    it('should create embedding cache tables', () => {
      const db = sqliteManager.getDatabase();

      const tables = db!
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'embedding_%'")
        .all() as any[];

      expect(tables).toHaveLength(2);
      const tableNames = tables.map(t => t.name);
      expect(tableNames).toContain('embedding_cache');
      expect(tableNames).toContain('embedding_stats');
    });

    it('should create proper indexes on embedding_cache', () => {
      const db = sqliteManager.getDatabase();

      const indexes = db!
        .prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='embedding_cache'")
        .all() as any[];

      const indexNames = indexes.map((idx) => idx.name);
      expect(indexNames).toContain('idx_embedding_cache_accessed');
      expect(indexNames).toContain('idx_embedding_cache_count');
      expect(indexNames).toContain('idx_embedding_cache_created');
    });

    it('should enforce unique content_hash constraint', () => {
      const db = sqliteManager.getDatabase();

      db!.prepare(
        'INSERT INTO embedding_cache (content_hash, content_preview, embedding, model, dimensions) VALUES (?, ?, ?, ?, ?)'
      ).run('hash1', 'preview', Buffer.alloc(1536), 'model', 1536);

      expect(() => {
        db!.prepare(
          'INSERT INTO embedding_cache (content_hash, content_preview, embedding, model, dimensions) VALUES (?, ?, ?, ?, ?)'
        ).run('hash1', 'preview', Buffer.alloc(1536), 'model', 1536);
      }).toThrow();
    });
  });
});
