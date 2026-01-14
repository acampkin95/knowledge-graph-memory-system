/**
 * Node Pattern Compiler
 * 
 * Compiles NodePattern DSL to optimized SQL queries with proper
 * parameterization to prevent SQL injection.
 */

import type { NodePattern, CompositeCondition, QueryCondition } from './types.js';
import { whereCompiler } from './where-compiler.js';

export interface CompiledNodeQuery {
  sql: string;
  params: unknown[];
}

export class NodePatternCompiler {
  private readonly nodeTable = 'nodes';
  private readonly propsTable = 'node_properties';

  compile(pattern: NodePattern): CompiledNodeQuery {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (pattern.var) {
      clauses.push(`${this.escapeAlias(pattern.var)}.id = ${this.escapeAlias(pattern.var)}.id`);
    }

    if (pattern.type) {
      const types = Array.isArray(pattern.type) ? pattern.type : [pattern.type];
      if (types.length > 0) {
        const placeholders = types.map(() => '?').join(', ');
        clauses.push(`type IN (${placeholders})`);
        params.push(...types);
      }
    }

    if (pattern.namespace) {
      clauses.push(`namespace = ?`);
      params.push(pattern.namespace);
    }

    if (pattern.where) {
      const whereResult = this.compileWhereClause(pattern.where, pattern.var);
      if (whereResult.sql) {
        clauses.push(whereResult.sql);
        params.push(...whereResult.params);
      }
    }

    const selectClause = this.buildSelectClause(pattern);
    const fromClause = this.buildFromClause(pattern);
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const orderClause = this.buildOrderClause(pattern);
    const limitClause = this.buildLimitClause(pattern);

    const sql = `${selectClause} ${fromClause} ${whereClause} ${orderClause} ${limitClause}`.trim();
    return { sql, params };
  }

  private buildSelectClause(pattern: NodePattern): string {
    const varName = pattern.var || 'n';
    const escapedVar = this.escapeAlias(varName);

    if (pattern.select && pattern.select.length > 0) {
      return `SELECT DISTINCT ${escapedVar}.id, ${escapedVar}.type, ${escapedVar}.namespace, ${escapedVar}.created_at, ${escapedVar}.updated_at`;
    }

    return `SELECT ${escapedVar}.id, ${escapedVar}.type, ${escapedVar}.namespace, ${escapedVar}.created_at, ${escapedVar}.updated_at`;
  }

  private buildFromClause(pattern: NodePattern): string {
    const varName = pattern.var || 'n';
    const escapedVar = this.escapeAlias(varName);

    if (pattern.select && pattern.select.length > 0) {
      return `FROM ${this.nodeTable} AS ${escapedVar} LEFT JOIN ${this.propsTable} AS p_${varName} ON ${escapedVar}.id = p_${varName}.node_id`;
    }

    return `FROM ${this.nodeTable} AS ${escapedVar}`;
  }

  private buildOrderClause(pattern: NodePattern): string {
    if (!pattern.orderBy || pattern.orderBy.length === 0) {
      return '';
    }

    const varName = pattern.var || 'n';
    const escapedVar = this.escapeAlias(varName);

    const orderParts = pattern.orderBy.map(order => {
      const column = this.escapeColumn(order.property);
      return `${escapedVar}.${column} ${order.direction.toUpperCase()}`;
    });

    return `ORDER BY ${orderParts.join(', ')}`;
  }

  private buildLimitClause(pattern: NodePattern): string {
    const parts: string[] = [];

    if (pattern.limit !== undefined) {
      parts.push(`LIMIT ${pattern.limit}`);
    }

    if (pattern.offset !== undefined) {
      parts.push(`OFFSET ${pattern.offset}`);
    }

    return parts.join(' ');
  }

  private compileWhereClause(condition: QueryCondition, varName?: string): { sql: string; params: unknown[] } {
    if ('operator' in condition && 'conditions' in condition) {
      return this.compileCompositeCondition(condition as CompositeCondition, varName);
    }
    return whereCompiler.compile(condition, varName);
  }

  private compileCompositeCondition(cond: CompositeCondition, varName?: string): { sql: string; params: unknown[] } {
    const innerClauses: string[] = [];
    const allParams: unknown[] = [];

    for (const subCondition of cond.conditions) {
      const result = this.compileWhereClause(subCondition, varName);
      if (result.sql) {
        innerClauses.push(`(${result.sql})`);
        allParams.push(...result.params);
      }
    }

    if (innerClauses.length === 0) {
      return { sql: '', params: [] };
    }

    const operator = cond.operator.toUpperCase();
    const sql = innerClauses.join(` ${operator} `);
    return { sql, params: allParams };
  }

  private escapeAlias(alias: string): string {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(alias)) {
      throw new Error(`Invalid alias: ${alias}`);
    }
    return `"${alias}"`;
  }

  private escapeColumn(column: string): string {
    if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(column)) {
      throw new Error(`Invalid column: ${column}`);
    }
    return `"${column}"`;
  }
}

export function createNodePatternCompiler(): NodePatternCompiler {
  return new NodePatternCompiler();
}
