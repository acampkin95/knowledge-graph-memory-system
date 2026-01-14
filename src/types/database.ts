import type Database from 'better-sqlite3';

export interface DatabaseConfig {
  path: string;
  mode?: 'write-ahead-log' | 'normal' | 'memory';
  cache?: 'shared' | 'private';
  timeout?: number;
}

export interface Migration {
  version: number;
  description: string;
  up: (db: Database.Database) => Promise<void>;
  down?: (db: Database.Database) => Promise<void>;
}

export interface DatabaseManager {
  connect(config: DatabaseConfig): Promise<void>;
  close(): Promise<void>;
  migrate(migrations: Migration[]): Promise<void>;
  getDatabase(): Database.Database | null;
  beginTransaction(): Database.Transaction;
}
