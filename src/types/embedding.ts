/**
 * Embedding Types
 * 
 * Defines the interface and types for embedding providers.
 * Supports multiple providers (Ollama, OpenAI, Voyage AI) with a unified API.
 */

/**
 * Configuration for embedding generation
 */
export interface EmbedOptions {
  /** Model to use for embedding (provider-specific) */
  model?: string;
  
  /** Whether to normalize the embedding vector */
  normalize?: boolean;
  
  /** Timeout in milliseconds */
  timeout?: number;
  
  /** Number of retry attempts on failure */
  retries?: number;
  
  /** Custom dimensions (if supported by provider) */
  dimensions?: number;
}

/**
 * Result from embedding generation
 */
export interface EmbeddingResult {
  /** The embedding vector as Float32Array */
  embedding: Float32Array;
  
  /** Number of tokens in the input text */
  tokens: number;
  
  /** Model used to generate the embedding */
  model: string;
  
  /** Latency in milliseconds */
  latency: number;
  
  /** Provider name (e.g., 'ollama', 'openai') */
  provider: string;
}

/**
 * Stats for monitoring provider performance
 */
export interface ProviderStats {
  /** Total number of embedding requests */
  totalRequests: number;
  
  /** Number of successful requests */
  successfulRequests: number;
  
  /** Number of failed requests */
  failedRequests: number;
  
  /** Average latency in milliseconds */
  averageLatency: number;
  
  /** Total tokens processed */
  totalTokens: number;
  
  /** Last successful request timestamp */
  lastSuccess: number | null;
  
  /** Last failure timestamp */
  lastFailure: number | null;
}

/**
 * Health status of a provider
 */
export interface ProviderHealth {
  /** Whether the provider is available */
  isHealthy: boolean;
  
  /** Latency in milliseconds (null if unreachable) */
  latency: number | null;
  
  /** Error message if unhealthy */
  error: string | null;
  
  /** Timestamp of health check */
  checkedAt: number;
}

/**
 * Interface for embedding providers
 * 
 * All providers must implement this interface to be used with the embedding router.
 * This enables a unified API regardless of the underlying provider.
 */
export interface EmbeddingProvider {
  /** Unique identifier for the provider */
  readonly name: string;
  
  /** Default model used by this provider */
  readonly defaultModel: string;
  
  /** Dimensions of embeddings produced by this provider */
  readonly dimensions: number;
  
  /** Maximum tokens supported by this provider */
  readonly maxTokens: number;
  
  /**
   * Generate an embedding for a single text
   * 
   * @param text - The text to embed
   * @param options - Optional configuration
   * @returns Promise resolving to the embedding result
   */
  embed(text: string, options?: EmbedOptions): Promise<EmbeddingResult>;
  
  /**
   * Generate embeddings for multiple texts in batch
   * 
   * @param texts - Array of texts to embed
   * @param options - Optional configuration
   * @returns Promise resolving to array of embedding results
   */
  embedBatch(texts: string[], options?: EmbedOptions): Promise<EmbeddingResult[]>;
  
  /**
   * Check if the provider is available and responsive
   * 
   * @returns Promise resolving to health status
   */
  healthCheck(): Promise<ProviderHealth>;
  
  /**
   * Get performance statistics for this provider
   * 
   * @returns Promise resolving to provider stats
   */
  getStats(): Promise<ProviderStats>;
  
  /**
   * Reset statistics (useful for testing)
   */
  resetStats(): void;
}

/**
 * Configuration for a provider instance
 */
export interface ProviderConfig {
  /** Provider name */
  name: string;
  
  /** API endpoint (for Ollama) */
  baseUrl?: string;
  
  /** API key (for OpenAI) */
  apiKey?: string;
  
  /** Default model */
  model?: string;
  
  /** Request timeout in ms */
  timeout?: number;
  
  /** Max retries */
  maxRetries?: number;
  
  /** Whether to use for embeddings */
  enabled?: boolean;
  
  /** Priority (higher = preferred) */
  priority?: number;
}

/**
 * Router configuration for multiple providers
 */
export interface RouterConfig {
  /** List of provider configurations */
  providers?: ProviderConfig[];
  
  /** Default provider to use */
  defaultProvider?: string;
  
  /** Timeout for router operations */
  timeout?: number;
  
  /** Whether to cache results */
  enableCache?: boolean;
  
  /** Cache TTL in seconds */
  cacheTtl?: number;
}

/**
 * Error types for embedding operations
 */
export class EmbeddingError extends Error {
  constructor(
    message: string,
    public readonly provider: string,
    public readonly code: string,
    public readonly recoverable: boolean = false
  ) {
    super(message);
    this.name = 'EmbeddingError';
  }
}

/**
 * Rate limiting error
 */
export class RateLimitError extends EmbeddingError {
  constructor(provider: string, public readonly retryAfter?: number) {
    super(`Rate limited by ${provider}`, provider, 'RATE_LIMIT', true);
    this.name = 'RateLimitError';
  }
}

/**
 * Model not found error
 */
export class ModelNotFoundError extends EmbeddingError {
  constructor(provider: string, model: string) {
    super(`Model '${model}' not found on ${provider}`, provider, 'MODEL_NOT_FOUND', false);
    this.name = 'ModelNotFoundError';
  }
}

/**
 * Connection error
 */
export class ConnectionError extends EmbeddingError {
  constructor(provider: string, originalError: Error) {
    super(`Failed to connect to ${provider}: ${originalError.message}`, provider, 'CONNECTION_ERROR', true);
    this.name = 'ConnectionError';
  }
}

/**
 * Utility function to validate provider configuration
 */
export function validateProviderConfig(config: ProviderConfig): void {
  if (!config.name) {
    throw new Error('Provider name is required');
  }
  
  if (config.timeout !== undefined && config.timeout < 0) {
    throw new Error('Timeout must be non-negative');
  }
  
  if (config.maxRetries !== undefined && config.maxRetries < 0) {
    throw new Error('Max retries must be non-negative');
  }
  
  if (config.priority !== undefined && config.priority < 0) {
    throw new Error('Priority must be non-negative');
  }
}

/**
 * Default configuration values
 */
export const DEFAULT_EMBED_OPTIONS: Required<EmbedOptions> = {
  model: '',
  normalize: true,
  timeout: 60000,
  retries: 3,
  dimensions: 1536,
};

export const DEFAULT_PROVIDER_CONFIG: Partial<ProviderConfig> = {
  timeout: 60000,
  maxRetries: 3,
  enabled: true,
  priority: 0,
};

export const DEFAULT_ROUTER_CONFIG: Required<RouterConfig> = {
  providers: [],
  defaultProvider: '',
  timeout: 120000,
  enableCache: true,
  cacheTtl: 3600,
};
