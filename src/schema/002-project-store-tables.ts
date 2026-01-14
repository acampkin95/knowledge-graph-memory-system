import type { Migration } from '../types/database.js';

export const projectStoreMigration: Migration = {
  version: 2,
  description: 'Create project store tables (plan_nodes, rules, todos)',
  up: async (db: any) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS plan_nodes (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('goal', 'milestone', 'task')),
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
        priority INTEGER DEFAULT 0 CHECK (priority >= 0 AND priority <= 10),
        parent_id TEXT,
        project_id TEXT NOT NULL,
        dependencies TEXT,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now')),
        completed_at INTEGER,
        FOREIGN KEY (parent_id) REFERENCES plan_nodes(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_plan_nodes_type ON plan_nodes(type);
      CREATE INDEX IF NOT EXISTS idx_plan_nodes_status ON plan_nodes(status);
      CREATE INDEX IF NOT EXISTS idx_plan_nodes_parent ON plan_nodes(parent_id);
      CREATE INDEX IF NOT EXISTS idx_plan_nodes_project ON plan_nodes(project_id);

      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'project' CHECK (scope IN ('global', 'project', 'agent')),
        priority INTEGER DEFAULT 5 CHECK (priority >= 0 AND priority <= 10),
        project_id TEXT,
        agent_id TEXT,
        active INTEGER DEFAULT 1 CHECK (active IN (0, 1)),
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now'))
      );

      CREATE INDEX IF NOT EXISTS idx_rules_category ON rules(category);
      CREATE INDEX IF NOT EXISTS idx_rules_scope ON rules(scope);
      CREATE INDEX IF NOT EXISTS idx_rules_priority ON rules(priority DESC);
      CREATE INDEX IF NOT EXISTS idx_rules_active ON rules(active);
      CREATE INDEX IF NOT EXISTS idx_rules_project ON rules(project_id);

      CREATE TABLE IF NOT EXISTS todos (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
        priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
        parent_id TEXT,
        plan_node_id TEXT,
        agent_id TEXT,
        project_id TEXT NOT NULL,
        created_at INTEGER DEFAULT (strftime('%s', 'now')),
        updated_at INTEGER DEFAULT (strftime('%s', 'now')),
        completed_at INTEGER,
        FOREIGN KEY (parent_id) REFERENCES todos(id) ON DELETE CASCADE,
        FOREIGN KEY (plan_node_id) REFERENCES plan_nodes(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_todos_status ON todos(status);
      CREATE INDEX IF NOT EXISTS idx_todos_priority ON todos(priority);
      CREATE INDEX IF NOT EXISTS idx_todos_parent ON todos(parent_id);
      CREATE INDEX IF NOT EXISTS idx_todos_plan_node ON todos(plan_node_id);
      CREATE INDEX IF NOT EXISTS idx_todos_agent ON todos(agent_id);
      CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id);
    `);
  },
  down: async (db: any) => {
    db.exec(`
      DROP INDEX IF EXISTS idx_todos_project;
      DROP INDEX IF EXISTS idx_todos_agent;
      DROP INDEX IF EXISTS idx_todos_plan_node;
      DROP INDEX IF EXISTS idx_todos_parent;
      DROP INDEX IF EXISTS idx_todos_priority;
      DROP INDEX IF EXISTS idx_todos_status;
      DROP TABLE IF EXISTS todos;

      DROP INDEX IF EXISTS idx_rules_project;
      DROP INDEX IF EXISTS idx_rules_active;
      DROP INDEX IF EXISTS idx_rules_priority;
      DROP INDEX IF EXISTS idx_rules_scope;
      DROP INDEX IF EXISTS idx_rules_category;
      DROP TABLE IF EXISTS rules;

      DROP INDEX IF EXISTS idx_plan_nodes_project;
      DROP INDEX IF EXISTS idx_plan_nodes_parent;
      DROP INDEX IF EXISTS idx_plan_nodes_status;
      DROP INDEX IF EXISTS idx_plan_nodes_type;
      DROP TABLE IF EXISTS plan_nodes;
    `);
  },
};
