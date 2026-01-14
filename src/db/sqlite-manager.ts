import Database from 'better-sqlite3';
import type { DatabaseConfig, DatabaseManager, Migration } from '../types/database.js';

export class SQLiteManager implements DatabaseManager {
  private db: Database.Database | null = null;

  async connect(config: DatabaseConfig): Promise<void> {
    if (this.db) {
      return;
    }

    this.db = new Database(config.path, {
      verbose: process.env['NODE_ENV'] === 'development' ? console.log : undefined,
    });

    const mode = config.mode || 'write-ahead-log';
    
    if (mode === 'write-ahead-log') {
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('synchronous = NORMAL');
      this.db.pragma('cache_size = -64000');
      this.db.pragma('temp_store = MEMORY');
      this.db.pragma('mmap_size = 30000000000');
    }

    this.db.pragma('foreign_keys = ON');

    if (config.timeout) {
      this.db.pragma(`busy_timeout = ${config.timeout}`);
    }
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  async loadExtension(path: string): Promise<void> {
    if (!this.db) {
      throw new Error('Database not connected');
    }
    this.db.loadExtension(path);
  }

  async migrate(migrations: Migration[]): Promise<void> {
    if (!this.db) {
      throw new Error('Database not connected');
    }

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        version INTEGER PRIMARY KEY,
        description TEXT NOT NULL,
        applied_at INTEGER DEFAULT (strftime('%s', 'now'))
      )
    `);

    const appliedVersions = this.db
      .prepare('SELECT version FROM _migrations ORDER BY version')
      .all()
      .map((row: any) => row.version);

    const pendingMigrations = migrations.filter(
      (m) => !appliedVersions.includes(m.version)
    );

    for (const migration of pendingMigrations) {
      const tx = this.db.transaction(() => {
        migration.up(this.db as any);

        this.db!.prepare(`
          INSERT INTO _migrations (version, description) VALUES (?, ?)
        `).run(migration.version, migration.description);
      });

      try {
        tx();
      } catch (error: any) {
        if (error.message && error.message.includes('sqlite-vec')) {
          console.warn(`Skipping migration ${migration.version}: ${error.message}`);
        } else {
          throw error;
        }
      }
    }
  }

  getDatabase(): Database.Database | null {
    return this.db;
  }

  beginTransaction(): Database.Transaction {
    if (!this.db) {
      throw new Error('Database not connected');
    }
    return this.db.transaction(() => {});
  }

  exec(sql: string): void {
    if (!this.db) {
      throw new Error('Database not connected');
    }
    this.db.exec(sql);
  }

  prepare(sql: string): Database.Statement {
    if (!this.db) {
      throw new Error('Database not connected');
    }
    return this.db.prepare(sql);
  }
}

export const sqliteManager = new SQLiteManager();
