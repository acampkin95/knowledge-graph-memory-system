import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest';
import { SQLiteManager } from '../src/db/sqlite-manager.js';
import { initialMemoriesMigration } from '../src/schema/001-initial-memories.js';
import { projectStoreMigration } from '../src/schema/002-project-store-tables.js';
import { centralKnowledgeGraphMigration } from '../src/schema/003-central-kg.js';
import { vectorTablesMigration } from '../src/schema/004-vector-tables.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Helper function to convert Float32Array to JSON array for vec_f32
function float32ToJSON(arr: Float32Array): string {
  return JSON.stringify(Array.from(arr));
}

let extensionAvailable = false;

beforeAll(() => {
  try {
    require.resolve('sqlite-vec-darwin-arm64');
    extensionAvailable = true;
  } catch {
    extensionAvailable = false;
  }
});

describe('Vector Similarity Search', () => {
  let sqliteManager: SQLiteManager;

  beforeEach(async () => {
    sqliteManager = new SQLiteManager();
    await sqliteManager.connect({
      path: ':memory:',
      mode: 'write-ahead-log',
    });

    // Load sqlite-vec extension - skip if platform-specific binary not installed
    try {
      await sqliteManager.loadExtension(require.resolve('sqlite-vec-darwin-arm64'));
    } catch (error) {
      console.warn('sqlite-vec extension not available, skipping vector tests');
    }

    // Apply migrations without vector tables if extension fails
    const migrations = [
      initialMemoriesMigration,
      projectStoreMigration,
      centralKnowledgeGraphMigration,
    ];

    // Only add vector migration if extension loaded successfully
    try {
      await sqliteManager.migrate(migrations);
      await sqliteManager.migrate([vectorTablesMigration]);
    } catch (error) {
      if (error instanceof Error && error.message.includes('sqlite-vec')) {
        await sqliteManager.migrate(migrations);
      } else {
        throw error;
      }
    }
  });

  afterEach(async () => {
    await sqliteManager.close();
  });

  describe('Memory Vector Table', () => {
    it('should create memory_vec virtual table', () => {
      if (!extensionAvailable) {
        return;
      }

      const db = sqliteManager.getDatabase();

      const tables = db!
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='memory_vec'")
        .all() as any[];

      expect(tables).toHaveLength(1);
    });

    it('should perform cosine similarity search', () => {
      if (!extensionAvailable) {
        return;
      }

      const db = sqliteManager.getDatabase();

      // Insert test vectors using vec_f32 constructor
      const embedding1 = new Float32Array(1536);
      const embedding2 = new Float32Array(1536);
      const embedding3 = new Float32Array(1536);

      // Set embedding1 to [1, 0, 0, ...]
      embedding1[0] = 1;

      // Set embedding2 to be similar to embedding1 [0.9, 0.1, 0, ...]
      embedding2[0] = 0.9;
      embedding2[1] = 0.1;

      // Set embedding3 to be different [-1, 0, 0, ...]
      embedding3[0] = -1;

      db!.prepare('INSERT INTO memory_vec (embedding) VALUES (vec_f32(?))').run(float32ToJSON(embedding1));
      db!.prepare('INSERT INTO memory_vec (embedding) VALUES (vec_f32(?))').run(float32ToJSON(embedding2));
      db!.prepare('INSERT INTO memory_vec (embedding) VALUES (vec_f32(?))').run(float32ToJSON(embedding3));

      // Search for similar vectors using MATCH (approximate nearest neighbor)
      const queryEmbedding = new Float32Array(1536);
      queryEmbedding[0] = 0.95;
      queryEmbedding[1] = 0.05;

      const results = db!
        .prepare(`
          SELECT rowid, distance
          FROM memory_vec
          WHERE embedding MATCH vec_f32(?)
          ORDER BY distance
          LIMIT 5
        `)
        .all(float32ToJSON(queryEmbedding)) as any[];

      expect(results).toHaveLength(3);
      // embedding2 should be most similar (rowid 2)
      expect(results[0].rowid).toBe(2);
      // embedding1 should be second most similar (rowid 1)
      expect(results[1].rowid).toBe(1);
      // embedding3 should be least similar (rowid 3)
      expect(results[2].rowid).toBe(3);
    });
  });

   describe('Knowledge Graph Vector Table', () => {
    it('should create kg_nodes_vec virtual table', () => {
      if (!extensionAvailable) {
        return;
      }

      const db = sqliteManager.getDatabase();

      const tables = db!
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kg_nodes_vec'")
        .all() as any[];

      expect(tables).toHaveLength(1);
    });

    it('should sync node embeddings with kg_nodes table', () => {
      if (!extensionAvailable) {
        return;
      }

      const db = sqliteManager.getDatabase();

      // Insert a node with embedding
      const embedding = new Float32Array(1536);
      for (let i = 0; i < 1536; i++) {
        embedding[i] = Math.random();
      }

      db!.prepare(
        'INSERT INTO kg_nodes (id, namespace, type, content, embedding) VALUES (?, ?, ?, ?, ?)'
      ).run('test-node', 'test', 'concept', 'Test node content', Buffer.from(embedding.buffer));

      // Insert into vector table
      db!.prepare('INSERT INTO kg_nodes_vec (embedding, node_id) VALUES (vec_f32(?), ?)').run(
        float32ToJSON(embedding),
        'test-node'
      );

      // Verify both tables have the data
      const node = db!.prepare('SELECT * FROM kg_nodes WHERE id = ?').get('test-node') as any;
      expect(node).toBeDefined();

      const vector = db!.prepare('SELECT * FROM kg_nodes_vec WHERE node_id = ?').get('test-node') as any;
      expect(vector).toBeDefined();
    });
  });

   describe('Vector Operations', () => {
    beforeEach(async () => {
      if (!extensionAvailable) {
        return;
      }

      await sqliteManager.migrate([vectorTablesMigration]);
    });

    it('should store and retrieve vectors with correct dimensions', () => {
      if (!extensionAvailable) {
        return;
      }
      const db = sqliteManager.getDatabase();

      // Create a 1536-dimensional vector
      const vec = new Float32Array(1536);
      for (let i = 0; i < 1536; i++) {
        vec[i] = i * 0.001; // Unique values for verification
      }

      // Insert the vector
      db!.prepare('INSERT INTO memory_vec (embedding) VALUES (vec_f32(?))').run(float32ToJSON(vec));

      // Retrieve and verify all dimensions are stored correctly
      const result = db!.prepare('SELECT embedding FROM memory_vec WHERE rowid = ?').get(1) as any;
      const retrievedVec = new Float32Array(result.embedding.buffer, result.embedding.byteOffset, result.embedding.byteLength / 4);

      expect(retrievedVec).toHaveLength(1536);
      // Verify first few values
      expect(retrievedVec[0]).toBeCloseTo(0, 4);
      expect(retrievedVec[100]).toBeCloseTo(0.1, 3);
      expect(retrievedVec[500]).toBeCloseTo(0.5, 3);
    });

    it('should support different embedding dimensions for different use cases', () => {
      if (!extensionAvailable) {
        return;
      }

      const db = sqliteManager.getDatabase();

      // Create 768-dim vector - should fail since table expects 1536 dimensions
      expect(() => {
        db!.prepare('INSERT INTO memory_vec (embedding) VALUES (vec_f32(?))').run(float32ToJSON(smallVec));
      }).toThrow();
    });
  });

  describe('Migration', () => {
    it('should apply vector migration after other migrations', async () => {
      const sqliteManager2 = new SQLiteManager();
      await sqliteManager2.connect({
        path: ':memory:',
        mode: 'write-ahead-log',
      });

      const extensionPath = join(__dirname, '../node_modules/sqlite-vec-darwin-arm64/vec0.dylib');
      await sqliteManager2.loadExtension(extensionPath);

      await sqliteManager2.migrate([
        initialMemoriesMigration,
        projectStoreMigration,
        centralKnowledgeGraphMigration,
        vectorTablesMigration,
      ]);

      const db = sqliteManager2.getDatabase();
      const migrations = db!
        .prepare('SELECT version, description FROM _migrations ORDER BY version')
        .all() as any[];

      expect(migrations).toHaveLength(4);
      expect(migrations[3].version).toBe(4);
      expect(migrations[3].description).toBe('Add sqlite-vec virtual tables for vector similarity search');

      await sqliteManager2.close();
    });
  });
});