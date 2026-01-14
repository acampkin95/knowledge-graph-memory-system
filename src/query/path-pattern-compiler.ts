import type { PathPattern, NodePattern, EdgePattern } from './types.js';
import { whereCompiler } from './where-compiler.js';

export interface CompiledPathQuery {
  sql: string;
  params: unknown[];
}

export class PathPatternCompiler {
  private readonly edgesTable = 'edges';
  private readonly nodesTable = 'nodes';

  constructor() {
  }

  compile(pattern: PathPattern): CompiledPathQuery {
    const startVar = pattern.start.var || 'start';
    const endVar = pattern.end.var || 'end';
    const edgeVar = 'e';
    const depthVar = 'depth';

    const startConditions = this.compileNodePattern(pattern.start, startVar);
    const endConditions = this.compileNodePattern(pattern.end, endVar);
    const edgeConditions = this.compileEdgePattern(pattern.edge, edgeVar);

    const collectClause = pattern.collectPaths
      ? `, GROUP_CONCAT(json_object('from', ${startVar}.id, 'to', ${endVar}.id, 'type', ${edgeVar}.relation_type, 'weight', ${edgeVar}.weight)) AS path_edges`
      : '';

    const maxDepth = pattern.maxDepth ?? 10;

    let sql = `
WITH RECURSIVE
  path_cte(id, ${startVar}_id, ${endVar}_id, ${depthVar}) AS (
  SELECT
    ${edgeVar}.id,
    ${edgeVar}.from_id,
    ${edgeVar}.to_id,
    1 AS ${depthVar}
  FROM ${this.edgesTable} ${edgeVar}
  INNER JOIN ${this.nodesTable} ${startVar} ON ${edgeVar}.from_id = ${startVar}.id
  INNER JOIN ${this.nodesTable} ${endVar} ON ${edgeVar}.to_id = ${endVar}.id
  WHERE ${startConditions.sql}
    AND ${edgeConditions.sql}
    AND ${endConditions.sql}

  UNION ALL

  SELECT
    ${edgeVar}.id,
    ${edgeVar}.from_id,
    ${edgeVar}.to_id,
    path_cte.${depthVar} + 1
  FROM ${this.edgesTable} ${edgeVar}
  INNER JOIN ${this.nodesTable} ${startVar} ON ${edgeVar}.from_id = ${startVar}.id
  INNER JOIN ${this.nodesTable} ${endVar} ON ${edgeVar}.to_id = ${endVar}.id
  INNER JOIN path_cte ON ${endVar}.id = path_cte.${endVar}_id
  WHERE path_cte.${depthVar} < ${maxDepth}
    AND ${edgeConditions.sql}
    AND ${endConditions.sql}
    AND ${edgeVar}.id NOT IN (SELECT id FROM path_cte)
)
SELECT DISTINCT
  path_cte.${startVar}_id AS from_id,
  path_cte.${endVar}_id AS to_id,
  path_cte.${depthVar} AS path_length,
  ${startVar}.type AS from_type,
  ${startVar}.namespace AS from_namespace,
  ${endVar}.type AS to_type,
  ${endVar}.namespace AS to_namespace${collectClause}
FROM path_cte
INNER JOIN ${this.nodesTable} ${startVar} ON path_cte.${startVar}_id = ${startVar}.id
INNER JOIN ${this.nodesTable} ${endVar} ON path_cte.${endVar}_id = ${endVar}.id
ORDER BY path_cte.${depthVar} ASC
`.trim();

    const params = [
      ...startConditions.params,
      ...edgeConditions.params,
      ...endConditions.params,
      ...startConditions.params,
      ...edgeConditions.params,
      ...endConditions.params
    ];

    return { sql, params };
  }

  private compileNodePattern(pattern: Partial<NodePattern>, varName: string): { sql: string; params: unknown[] } {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (pattern.type) {
      const types = Array.isArray(pattern.type) ? pattern.type : [pattern.type];
      if (types.length > 0) {
        const placeholders = types.map(() => '?').join(', ');
        clauses.push(`${varName}.type IN (${placeholders})`);
        params.push(...types);
      }
    }

    if (pattern.namespace) {
      clauses.push(`${varName}.namespace = ?`);
      params.push(pattern.namespace);
    }

    if (pattern.where) {
      const whereResult = whereCompiler.compile(pattern.where, varName);
      if (whereResult.sql) {
        clauses.push(whereResult.sql);
        params.push(...whereResult.params);
      }
    }

    return {
      sql: clauses.length > 0 ? clauses.join(' AND ') : '1=1',
      params
    };
  }

  private compileEdgePattern(pattern: Partial<EdgePattern>, varName: string): { sql: string; params: unknown[] } {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (pattern.relationType) {
      const types = Array.isArray(pattern.relationType) ? pattern.relationType : [pattern.relationType];
      if (types.length > 0) {
        const placeholders = types.map(() => '?').join(', ');
        clauses.push(`${varName}.relation_type IN (${placeholders})`);
        params.push(...types);
      }
    }

    if (pattern.minWeight !== undefined) {
      clauses.push(`${varName}.weight >= ?`);
      params.push(pattern.minWeight);
    }

    if (pattern.maxWeight !== undefined) {
      clauses.push(`${varName}.weight <= ?`);
      params.push(pattern.maxWeight);
    }

    if (pattern.minLength !== undefined) {
      clauses.push(`${varName}.length >= ?`);
      params.push(pattern.minLength);
    }

    if (pattern.maxLength !== undefined) {
      clauses.push(`${varName}.length <= ?`);
      params.push(pattern.maxLength);
    }

    return {
      sql: clauses.length > 0 ? clauses.join(' AND ') : '1=1',
      params
    };
  }

  compileBoundedTraversal(
    startNodeId: string,
    edgeTypes?: string[],
    maxDepth: number = 5,
    direction: 'outgoing' | 'incoming' | 'both' = 'outgoing'
  ): CompiledPathQuery {
    const startVar = 'n';
    const edgeVar = 'e';
    const targetVar = 't';

    const directionClause = this.getDirectionClause(direction, edgeVar, targetVar);
    const edgeFilter = edgeTypes && edgeTypes.length > 0
      ? `AND ${edgeVar}.relation_type IN (${edgeTypes.map(() => '?').join(', ')})`
      : '';

    const sql = `
WITH RECURSIVE
  traversal(id, node_id, depth) AS (
    SELECT ${edgeVar}.id, ${targetVar}.id, 1
    FROM ${this.edgesTable} ${edgeVar}
    INNER JOIN ${this.nodesTable} ${targetVar} ON ${directionClause}
    WHERE ${startVar}.id = ?
      AND ${edgeVar}.from_id = ${startVar}.id
      ${edgeFilter}

    UNION ALL

    SELECT ${edgeVar}.id, ${targetVar}.id, traversal.depth + 1
    FROM ${this.edgesTable} ${edgeVar}
    INNER JOIN ${this.nodesTable} ${targetVar} ON ${directionClause}
    INNER JOIN traversal ON ${edgeVar}.from_id = traversal.node_id
    WHERE traversal.depth < ${maxDepth}
      ${edgeFilter}
      AND ${edgeVar}.id NOT IN (SELECT id FROM traversal)
  )
SELECT DISTINCT
  traversal.node_id,
  traversal.depth,
  n.type,
  n.namespace
FROM traversal
INNER JOIN ${this.nodesTable} n ON traversal.node_id = n.id
ORDER BY traversal.depth ASC, n.id ASC
`.trim();

    const params = [startNodeId, ...(edgeTypes || [])];

    return { sql, params };
  }

  private getDirectionClause(
    direction: 'outgoing' | 'incoming' | 'both',
    edgeVar: string,
    toVar: string
  ): string {
    switch (direction) {
      case 'outgoing':
        return `${edgeVar}.to_id = ${toVar}.id`;
      case 'incoming':
        return `${edgeVar}.from_id = ${toVar}.id`;
      case 'both':
        return `(${edgeVar}.to_id = ${toVar}.id OR ${edgeVar}.from_id = ${toVar}.id)`;
      default:
        return `${edgeVar}.to_id = ${toVar}.id`;
    }
  }
}

export function createPathPatternCompiler(): PathPatternCompiler {
  return new PathPatternCompiler();
}
