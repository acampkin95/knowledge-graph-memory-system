/**
 * Query Builder
 * 
 * Fluent API for building type-safe queries against the knowledge graph.
 */

import type {
  NodePattern,
  EdgePattern,
  PathPattern,
  NodeQuery,
  EdgeQuery,
  PathQuery,
  HybridQuery,
  QueryCondition,
  PropertyCondition,
  VectorCondition,
  CompositeCondition,
  NodeType,
  OrderDirection,
} from './types.js';

/**
 * Builder for node pattern queries
 */
export class NodeQueryBuilder {
  private pattern: NodePattern = {
    type: undefined,
    namespace: undefined,
    where: undefined,
    select: undefined,
    limit: undefined,
    offset: undefined,
    orderBy: undefined,
  };

  var(name: string): this {
    this.pattern.var = name;
    return this;
  }

  type(...types: NodeType[]): this {
    this.pattern.type = types.length === 1 ? types[0] : types;
    return this;
  }

  namespace(ns: string): this {
    this.pattern.namespace = ns;
    return this;
  }

  where(property: string, value: unknown): PropertyConditionBuilder {
    const condition: PropertyCondition = {
      property,
      operator: 'eq',
      value,
    };
    return new PropertyConditionBuilder(this, condition);
  }

  whereContains(property: string, value: string): this {
    return this.addCondition({
      property,
      operator: 'contains',
      value,
    });
  }

  whereGt(property: string, value: number): this {
    return this.addCondition({
      property,
      operator: 'gt',
      value,
    });
  }

  whereIn(property: string, values: unknown[]): this {
    return this.addCondition({
      property,
      operator: 'in',
      value: values,
    });
  }

  near(embedding: number[], threshold?: number, limit?: number): this {
    return this.addCondition({
      property: 'embedding',
      operator: 'near',
      embedding,
      threshold,
      limit,
    } as VectorCondition);
  }

  whereExists(property: string): this {
    return this.addCondition({
      property,
      operator: 'exists',
      value: true,
    });
  }

  select(...properties: string[]): this {
    this.pattern.select = properties;
    return this;
  }

  limit(n: number): this {
    this.pattern.limit = n;
    return this;
  }

  offset(n: number): this {
    this.pattern.offset = n;
    return this;
  }

  orderBy(property: string, direction: OrderDirection = 'desc'): this {
    this.pattern.orderBy = [{ property, direction }];
    return this;
  }

  public addCondition(condition: QueryCondition): this {
    if (!this.pattern.where) {
      this.pattern.where = condition;
    } else if (this.isComposite(this.pattern.where)) {
      this.pattern.where.conditions.push(condition);
    } else {
      this.pattern.where = {
        operator: 'and',
        conditions: [this.pattern.where, condition],
      };
    }
    return this;
  }

  private isComposite(c: QueryCondition): c is CompositeCondition {
    return 'operator' in c && 'conditions' in c && (c.operator === 'and' || c.operator === 'or' || c.operator === 'not');
  }

  build(): NodeQuery {
    return {
      type: 'node',
      pattern: { ...this.pattern },
    };
  }
}

/**
 * Builder for composite property conditions
 */
export class PropertyConditionBuilder {
  constructor(
    private parent: NodeQueryBuilder,
    private condition: PropertyCondition
  ) {}

  not(): this {
    this.condition.negate = true;
    this.parent.addCondition(this.condition);
    return this;
  }

  end(): NodeQueryBuilder {
    this.parent.addCondition(this.condition);
    return this.parent;
  }
}

/**
 * Builder for edge pattern queries
 */
export class EdgeQueryBuilder {
  private pattern: EdgePattern = {
    from: { type: undefined },
    to: { type: undefined },
    relationType: undefined,
    where: undefined,
    minWeight: undefined,
    maxWeight: undefined,
    minLength: undefined,
    maxLength: undefined,
  };

  from(pattern: Partial<NodePattern>): this {
    this.pattern.from = { ...this.pattern.from, ...pattern };
    return this;
  }

  to(pattern: Partial<NodePattern>): this {
    this.pattern.to = { ...this.pattern.to, ...pattern };
    return this;
  }

  relation(type: string | string[]): this {
    this.pattern.relationType = type;
    return this;
  }

  minWeight(w: number): this {
    this.pattern.minWeight = w;
    return this;
  }

  maxWeight(w: number): this {
    this.pattern.maxWeight = w;
    return this;
  }

  build(): EdgeQuery {
    return {
      type: 'edge',
      pattern: { ...this.pattern },
    };
  }
}

/**
 * Builder for path pattern queries
 */
export class PathQueryBuilder {
  private pattern: PathPattern = {
    start: { type: undefined },
    end: { type: undefined },
    edge: {
      from: { type: undefined },
      to: { type: undefined },
    },
    collectPaths: undefined,
    maxDepth: undefined,
  };

  start(pattern: Partial<NodePattern>): this {
    this.pattern.start = { ...this.pattern.start, ...pattern };
    return this;
  }

  end(pattern: Partial<NodePattern>): this {
    this.pattern.end = { ...this.pattern.end, ...pattern };
    return this;
  }

  through(pattern: Partial<EdgePattern>): this {
    this.pattern.edge = { ...this.pattern.edge, ...pattern };
    return this;
  }

  maxDepth(n: number): this {
    this.pattern.maxDepth = n;
    return this;
  }

  collectPaths(collect: boolean = true): this {
    this.pattern.collectPaths = collect;
    return this;
  }

  build(): PathQuery {
    return {
      type: 'path',
      pattern: { ...this.pattern },
    };
  }
}

/**
 * Builder for hybrid queries combining vector + full-text + filter
 */
export class HybridQueryBuilder {
  private query: HybridQuery = {
    semantic: undefined,
    fullText: undefined,
    filter: undefined,
    nodeType: undefined,
    fusion: 'rrf',
    weights: {
      semantic: 0.5,
      fullText: 0.3,
      filter: 0.2,
    },
    limit: undefined,
  };

  semantic(embedding: number[], threshold?: number, limit?: number): this {
    this.query.semantic = { embedding, threshold, limit };
    return this;
  }

  fullText(q: string, fields?: string[], limit?: number): this {
    this.query.fullText = { query: q, fields, limit };
    return this;
  }

  filter(condition: QueryCondition): this {
    this.query.filter = condition;
    return this;
  }

  nodeType(...types: NodeType[]): this {
    this.query.nodeType = types.length === 1 ? types[0] : types;
    return this;
  }

  fusion(method: 'rrf' | 'linear' | 'weighted'): this {
    this.query.fusion = method;
    return this;
  }

  weights(semantic: number, fullText: number, filter: number): this {
    this.query.weights = { semantic, fullText, filter };
    return this;
  }

  limit(n: number): this {
    this.query.limit = n;
    return this;
  }

  build(): HybridQuery {
    return { ...this.query };
  }
}

/**
 * Main query builder factory
 */
export class QueryBuilder {
  nodes(): NodeQueryBuilder {
    return new NodeQueryBuilder();
  }

  edges(): EdgeQueryBuilder {
    return new EdgeQueryBuilder();
  }

  paths(): PathQueryBuilder {
    return new PathQueryBuilder();
  }

  hybrid(): HybridQueryBuilder {
    return new HybridQueryBuilder();
  }

  static node(): NodeQuery {
    return new NodeQueryBuilder().build();
  }

  static edge(): EdgeQuery {
    return new EdgeQueryBuilder().build();
  }

  static path(): PathQuery {
    return new PathQueryBuilder().build();
  }

  static hybrid(): HybridQuery {
    return new HybridQueryBuilder().build();
  }
}

export function createQueryBuilder(): QueryBuilder {
  return new QueryBuilder();
}
