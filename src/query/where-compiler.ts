/**
 * Where Clause Compiler
 * 
 * Compiles QueryCondition objects to SQL WHERE clauses with proper
 * parameterization for security and performance.
 */

import type { QueryCondition, PropertyCondition, VectorCondition, RecencyCondition, CompositeCondition } from './types.js';

export interface CompiledWhere {
  sql: string;
  params: unknown[];
}

export class WhereClauseCompiler {

  compile(condition: QueryCondition, varName?: string): CompiledWhere {
    if (this.isComposite(condition)) {
      return this.compileComposite(condition, varName);
    }

    if ('embedding' in condition) {
      return this.compileVectorCondition(condition, varName);
    }

    if ('maxAge' in condition) {
      return this.compileRecencyCondition(condition, varName);
    }

    return this.compilePropertyCondition(condition, varName);
  }

  private isComposite(c: QueryCondition): c is CompositeCondition {
    return 'operator' in c && 'conditions' in c;
  }

  private compilePropertyCondition(cond: PropertyCondition, varName?: string): CompiledWhere {
    const table = varName ? `p_${varName}` : 'node_properties';
    const column = this.escapeColumn(cond.property);
    const tableColumn = `${table}.${column}`;
    const negate = cond.negate ? 'NOT ' : '';

    switch (cond.operator) {
      case 'eq':
        return { sql: `${negate}${tableColumn} = ?`, params: [cond.value] };

      case 'ne':
        return { sql: `${negate}${tableColumn} != ?`, params: [cond.value] };

      case 'gt':
        return { sql: `${negate}${tableColumn} > ?`, params: [cond.value] };

      case 'gte':
        return { sql: `${negate}${tableColumn} >= ?`, params: [cond.value] };

      case 'lt':
        return { sql: `${negate}${tableColumn} < ?`, params: [cond.value] };

      case 'lte':
        return { sql: `${negate}${tableColumn} <= ?`, params: [cond.value] };

      case 'contains':
        return { sql: `${negate}${tableColumn} LIKE ?`, params: [`%${cond.value}%`] };

      case 'startsWith':
        return { sql: `${negate}${tableColumn} LIKE ?`, params: [`${cond.value}%`] };

      case 'endsWith':
        return { sql: `${negate}${tableColumn} LIKE ?`, params: [`%${cond.value}`] };

      case 'in': {
        if (!Array.isArray(cond.value) || cond.value.length === 0) {
          return { sql: 'FALSE', params: [] };
        }
        const inPlaceholders = cond.value.map(() => '?').join(', ');
        return { sql: `${negate}${tableColumn} IN (${inPlaceholders})`, params: cond.value };
      }

      case 'nin': {
        if (!Array.isArray(cond.value) || cond.value.length === 0) {
          return { sql: 'TRUE', params: [] };
        }
        const ninPlaceholders = cond.value.map(() => '?').join(', ');
        return { sql: `${negate}${tableColumn} NOT IN (${ninPlaceholders})`, params: cond.value };
      }

      case 'regex':
        return { sql: `${negate}${tableColumn} REGEXP ?`, params: [cond.value] };

      case 'exists': {
        const existsSql = column === '*' ? `EXISTS (SELECT 1 FROM ${table})` : `${tableColumn} IS NOT NULL`;
        return { sql: cond.value ? existsSql : `NOT ${existsSql}`, params: [] };
      }

      default:
        throw new Error(`Unknown operator: ${(cond as PropertyCondition).operator}`);
    }
  }

  private compileVectorCondition(cond: VectorCondition, varName?: string): CompiledWhere {
    const table = varName ? `p_${varName}` : 'node_properties';
    const embeddingColumn = `${table}.embedding`;

    if (cond.metric === 'euclidean') {
      if (cond.threshold !== undefined) {
        return {
          sql: `${embeddingColumn} IS NOT NULL AND vector_distance_euclidean(${embeddingColumn}, ?) <= ? ORDER BY vector_distance_euclidean(${embeddingColumn}, ?) ASC LIMIT ?`,
          params: [cond.embedding, cond.threshold, cond.embedding, cond.limit ?? 10]
        };
      }
      return {
        sql: `${embeddingColumn} IS NOT NULL ORDER BY vector_distance_euclidean(${embeddingColumn}, ?) ASC LIMIT ?`,
        params: [cond.embedding, cond.limit ?? 10]
      };
    }

    if (cond.threshold !== undefined) {
      return {
        sql: `${embeddingColumn} IS NOT NULL AND vector_distance_cosine(${embeddingColumn}, ?) <= ? ORDER BY vector_distance_cosine(${embeddingColumn}, ?) ASC LIMIT ?`,
        params: [cond.embedding, cond.threshold, cond.embedding, cond.limit ?? 10]
      };
    }

    return {
      sql: `${embeddingColumn} IS NOT NULL ORDER BY vector_distance_cosine(${embeddingColumn}, ?) ASC LIMIT ?`,
      params: [cond.embedding, cond.limit ?? 10]
    };
  }

  private compileRecencyCondition(cond: RecencyCondition, varName?: string): CompiledWhere {
    const table = varName ? `p_${varName}` : 'node_properties';
    const column = this.escapeColumn(cond.property);
    const tableColumn = `${table}.${column}`;

    if (cond.withinRange) {
      return {
        sql: `${tableColumn} >= datetime('now', '-${cond.maxAge} seconds') AND ${tableColumn} <= datetime('now')`,
        params: []
      };
    }

    return {
      sql: `${tableColumn} >= datetime('now', '-${cond.maxAge} seconds')`,
      params: []
    };
  }

  private compileComposite(cond: CompositeCondition, varName?: string): CompiledWhere {
    if (cond.operator === 'not' && cond.conditions.length === 1) {
      const inner = this.compile(cond.conditions[0]!, varName);
      return { sql: `NOT (${inner.sql})`, params: inner.params };
    }

    const operator = cond.operator.toUpperCase();
    const clauses: string[] = [];
    const allParams: unknown[] = [];

    for (const subCondition of cond.conditions) {
      if (subCondition !== undefined) {
        const result = this.compile(subCondition, varName);
        if (result.sql) {
          clauses.push(`(${result.sql})`);
          allParams.push(...result.params);
        }
      }
    }

    if (clauses.length === 0) {
      return { sql: cond.operator === 'not' ? 'TRUE' : 'FALSE', params: [] };
    }

    return {
      sql: clauses.join(` ${operator} `),
      params: allParams
    };
  }

  private escapeColumn(column: string): string {
    if (column === '*') return '*';

    if (!/^[a-zA-Z_][a-zA-Z0-9_.]*$/.test(column)) {
      throw new Error(`Invalid column name: ${column}`);
    }

    if (column.includes('.')) {
      const parts = column.split('.');
      return parts.map(p => `"${p}"`).join('.');
    }

    return `"${column}"`;
  }
}

export const whereCompiler = new WhereClauseCompiler();

export function createWhereClauseCompiler(): WhereClauseCompiler {
  return new WhereClauseCompiler();
}
