/**
 * Query Type System
 * 
 * Defines TypeScript interfaces for the query DSL used to search
 * the knowledge graph and memory store.
 */

// ============================================================================
// Core Query Types
// ============================================================================

/**
 * Supported operators for value comparisons
 */
export type ComparisonOperator =
  | 'eq'      // Equal
  | 'ne'      // Not equal
  | 'gt'      // Greater than
  | 'gte'     // Greater than or equal
  | 'lt'      // Less than
  | 'lte'     // Less than or equal
  | 'contains' // String contains
  | 'startsWith' // String starts with
  | 'endsWith' // String ends with
  | 'in'      // Value in array
  | 'nin'     // Value not in array
  | 'regex'   // Regex match
  | 'exists'  // Property exists
  | 'near'    // Vector similarity (nearest neighbors)
  | 'far';    // Vector dissimilarity

/**
 * Logical operators for combining conditions
 */
export type LogicalOperator = 'and' | 'or' | 'not';

/**
 * Direction for ordering results
 */
export type OrderDirection = 'asc' | 'desc';

/**
 * Supported distance metrics for vector search
 */
export type DistanceMetric = 'cosine' | 'euclidean' | 'dot';

/**
 * Node types in the knowledge graph
 */
export type NodeType = 
  | 'concept'
  | 'entity'
  | 'relation'
  | 'memory'
  | 'rule'
  | 'todo'
  | 'plan_node'
  | 'custom';

/**
 * Query optimization hints
 */
export interface QueryHints {
  /** Prefer index usage over scan */
  useIndex?: boolean;
  
  /** Maximum rows to scan */
  scanLimit?: number;
  
  /** Enable early termination */
  earlyTerminate?: boolean;
  
  /** Parallel query execution */
  parallel?: boolean;
}

// ============================================================================
// Condition Types
// ============================================================================

/**
 * Single property condition
 */
export interface PropertyCondition {
  /** Property path (supports dot notation for nested) */
  property: string;
  
  /** Comparison operator */
  operator: ComparisonOperator;
  
  /** Value to compare against */
  value: unknown;
  
  /** Optional: Negate this condition */
  negate?: boolean;
}

/**
 * Vector similarity condition
 */
export interface VectorCondition {
  /** Property path to embedding vector */
  property: string;
  
  /** Query embedding vector */
  embedding: number[];
  
  /** Maximum distance threshold */
  threshold?: number;
  
  /** Maximum number of results */
  limit?: number;
  
  /** Distance metric to use */
  metric?: DistanceMetric;
}

/**
 * Recency condition for time-based queries
 */
export interface RecencyCondition {
  /** Property containing timestamp */
  property: string;
  
  /** Maximum age in seconds, or absolute timestamp */
  maxAge: number;
  
  /** Include only items within range */
  withinRange?: boolean;
}

/**
 * Composite condition combining multiple conditions
 */
export interface CompositeCondition {
  /** Logical operator */
  operator: LogicalOperator;
  
  /** Nested conditions */
  conditions: (PropertyCondition | VectorCondition | RecencyCondition | CompositeCondition)[];
}

/**
 * Unified condition type
 */
export type QueryCondition = PropertyCondition | VectorCondition | RecencyCondition | CompositeCondition;

// ============================================================================
// Pattern Types
// ============================================================================

/**
 * Node pattern for matching nodes
 */
export interface NodePattern {
  /** Variable name for this node (optional, for referencing) */
  var?: string;
  
  /** Node type filter */
  type?: NodeType | NodeType[];
  
  /** Namespace filter */
  namespace?: string;
  
  /** Property conditions */
  where?: QueryCondition;
  
  /** Properties to return */
  select?: string[];
  
  /** Limit results */
  limit?: number;
  
  /** Skip results */
  offset?: number;
  
  /** Sort results */
  orderBy?: {
    property: string;
    direction: OrderDirection;
  }[];
}

/**
 * Edge pattern for matching relationships
 */
export interface EdgePattern {
  /** Variable name for this edge (optional) */
  var?: string;
  
  /** Source node pattern */
  from: NodePattern;
  
  /** Target node pattern */
  to: NodePattern;
  
  /** Edge type filter */
  relationType?: string | string[];
  
  /** Edge property conditions */
  where?: QueryCondition;
  
  /** Minimum weight threshold */
  minWeight?: number;
  
  /** Maximum weight threshold */
  maxWeight?: number;
  
  /** Path length constraints */
  minLength?: number;
  
  /** Path length constraints */
  maxLength?: number;
}

/**
 * Path traversal pattern
 */
export interface PathPattern {
  /** Starting node */
  start: NodePattern;
  
  /** Edge pattern (can be recursive) */
  edge: EdgePattern;
  
  /** Ending node */
  end: NodePattern;
  
  /** Whether to collect all paths */
  collectPaths?: boolean;
  
  /** Maximum path depth */
  maxDepth?: number;
}

// ============================================================================
// Full Query Types
// ============================================================================

/**
 * Node query - search for nodes matching a pattern
 */
export interface NodeQuery {
  /** Query type */
  type: 'node';
  
  /** Node pattern */
  pattern: NodePattern;
  
  /** Include connected edges */
  includeEdges?: boolean;
  
  /** Include edge weights */
  includeWeights?: boolean;
  
  /** Optimization hints */
  hints?: QueryHints;
}

/**
 * Edge query - search for edges matching a pattern
 */
export interface EdgeQuery {
  /** Query type */
  type: 'edge';
  
  /** Edge pattern */
  pattern: EdgePattern;
  
  /** Include source/target nodes */
  includeNodes?: boolean;
  
  /** Optimization hints */
  hints?: QueryHints;
}

/**
 * Path query - find paths between nodes
 */
export interface PathQuery {
  /** Query type */
  type: 'path';
  
  /** Path pattern */
  pattern: PathPattern;
  
  /** Maximum paths to return */
  limit?: number;
  
  /** Sort paths by */
  sortBy?: 'length' | 'weight' | 'distance';
  
  /** Optimization hints */
  hints?: QueryHints;
}

/**
 * Hybrid query - combines multiple query types
 */
export interface HybridQuery {
  /** Vector search component */
  semantic?: {
    embedding: number[];
    threshold?: number;
    limit?: number;
  };
  
  /** Full-text search component */
  fullText?: {
    query: string;
    fields?: string[];
    limit?: number;
  };
  
  /** Property filter component */
  filter?: QueryCondition;
  
  /** Node type restriction */
  nodeType?: NodeType | NodeType[];
  
  /** Combine results using fusion */
  fusion?: 'rrf' | 'linear' | 'weighted';
  
  /** Fusion weights */
  weights?: {
    semantic: number;
    fullText: number;
    filter: number;
  };
  
  /** Maximum total results */
  limit?: number;
  
  /** Optimization hints */
  hints?: QueryHints;
}

/**
 * Unified query type
 */
export type Query = NodeQuery | EdgeQuery | PathQuery | HybridQuery;

// ============================================================================
// Result Types
// ============================================================================

/**
 * Single node result
 */
export interface NodeResult {
  id: string;
  type: string;
  namespace: string;
  content: string;
  importance: number;
  metadata: Record<string, unknown>;
  embedding?: number[];
  edges?: EdgeResult[];
}

/**
 * Single edge result
 */
export interface EdgeResult {
  id: string;
  sourceId: string;
  targetId: string;
  relationType: string;
  weight: number;
  metadata: Record<string, unknown>;
  source?: NodeResult;
  target?: NodeResult;
}

/**
 * Path result
 */
export interface PathResult {
  nodes: NodeResult[];
  edges: EdgeResult[];
  totalWeight: number;
  length: number;
}

/**
 * Query result wrapper
 */
export interface QueryResult<T = NodeResult | EdgeResult | PathResult> {
  /** Query results */
  data: T[];
  
  /** Total count matching query */
  totalCount: number;
  
  /** Query execution time in ms */
  executionTime: number;
  
  /** Whether more results available */
  hasMore: boolean;
  
  /** Query that produced these results */
  query: Query;
}

/**
 * Stats about a query execution
 */
export interface QueryStats {
  /** Total execution time */
  executionTime: number;
  
  /** Rows examined */
  rowsExamined: number;
  
  /** Index hits */
  indexHits: number;
  
  /** Cache hits */
  cacheHits: number;
  
  /** Query plan used */
  queryPlan?: string;
}

// ============================================================================
// Query Builder Types (Fluent API)
// ============================================================================

/**
 * Sort specification for query builder
 */
export interface SortSpec {
  property: string;
  direction: OrderDirection;
  nulls?: 'first' | 'last';
}

/**
 * Pagination specification
 */
export interface PaginationSpec {
  offset?: number;
  limit?: number;
}

/**
 * Query builder context
 */
export interface QueryContext {
  query: Query;
  params: Record<string, unknown>;
  sorts: SortSpec[];
  pagination: PaginationSpec;
}
