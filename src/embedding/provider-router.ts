import crypto from 'crypto';
import type {
  EmbeddingProvider,
  EmbeddingResult,
  EmbedOptions,
  RouterConfig,
  ProviderConfig,
  ProviderHealth,
  ProviderStats,
} from '../types/embedding.js';
import { createOllamaProvider } from './ollama-provider.js';
import { createOpenAIProvider } from './openai-provider.js';
import { DEFAULT_ROUTER_CONFIG } from '../types/embedding.js';

/**
 * Embedding Router
 * 
 * Manages multiple embedding providers with:
 * - Automatic fallback on failure
 * - Health-based provider selection
 * - Request deduplication via content hash
 * - Performance tracking
 * 
 * @example
 * ```typescript
 * const router = new EmbeddingRouter({
 *   providers: [
 *     { name: 'ollama', priority: 10 },
 *     { name: 'openai', priority: 5 },
 *   ],
 * });
 * 
 * const result = await router.embed('Hello world');
 * ```
 */
export class EmbeddingRouter {
  private providers: Map<string, EmbeddingProvider> = new Map();
  private config: Required<RouterConfig>;
  private cache: Map<string, CacheEntry> = new Map();
  private pending: Map<string, Promise<EmbeddingResult>> = new Map();

  constructor(config: RouterConfig = {}) {
    // Merge config with defaults
    const mergedConfig: RouterConfig = {
      providers: config.providers || [],
      defaultProvider: config.defaultProvider,
      timeout: config.timeout ?? DEFAULT_ROUTER_CONFIG.timeout,
      enableCache: config.enableCache ?? DEFAULT_ROUTER_CONFIG.enableCache,
      cacheTtl: config.cacheTtl ?? DEFAULT_ROUTER_CONFIG.cacheTtl,
    };

    this.config = mergedConfig as Required<RouterConfig>;
    this.initializeProviders();
  }

  /**
   * Initialize providers from configuration
   */
  private initializeProviders(): void {
    for (const providerConfig of this.config.providers) {
      if (!providerConfig.enabled) continue;

      try {
        const provider = this.createProvider(providerConfig);
        
        if (provider) {
          this.providers.set(providerConfig.name, provider);
        }
      } catch (error) {
        console.warn(`Failed to initialize provider '${providerConfig.name}':`, error);
      }
    }
  }

  /**
   * Create a provider from configuration
   */
  private createProvider(config: ProviderConfig): EmbeddingProvider | null {
    switch (config.name.toLowerCase()) {
      case 'ollama':
        return createOllamaProvider({
          baseUrl: config.baseUrl,
          model: config.model,
          timeout: config.timeout,
          retries: config.maxRetries,
        });

      case 'openai':
        if (!config.apiKey) {
          console.warn('OpenAI API key not configured, skipping');
          return null;
        }
        return createOpenAIProvider({
          apiKey: config.apiKey,
          model: config.model,
          timeout: config.timeout,
          retries: config.maxRetries,
        });

      default:
        console.warn(`Unknown provider: ${config.name}`);
        return null;
    }
  }

  /**
   * Generate embedding for a single text
   */
  async embed(text: string, options?: EmbedOptions): Promise<EmbeddingResult> {
    // Check cache if enabled
    if (this.config.enableCache) {
      const cacheKey = this.getCacheKey(text, options);
      const cached = this.cache.get(cacheKey);
      
      if (cached && this.isCacheValid(cached)) {
        return cached.result;
      }
    }

    // Check for pending request (deduplication)
    if (this.config.enableCache) {
      const dedupKey = this.getCacheKey(text, options);
      const pending = this.pending.get(dedupKey);
      
      if (pending) {
        return pending;
      }
    }

    // Get healthy providers sorted by priority
    const providers = await this.getHealthyProviders();
    
    if (providers.length === 0) {
      throw new Error('No healthy embedding providers available');
    }

    // Try providers in order
    const provider = providers[0];

    if (!provider) {
      throw new Error('No provider available');
    }

    try {
      const result = await provider.embed(text, options);

      // Cache the result
      if (this.config.enableCache) {
        const cacheKey = this.getCacheKey(text, options);
        this.cache.set(cacheKey, {
          result,
          timestamp: Date.now(),
          ttl: this.config.cacheTtl,
        });
      }

      return result;
    } catch (error) {
      // Try next provider
      const remaining = providers.slice(1);
      
      if (remaining.length === 0) {
        throw error;
      }

      return this.embedWithFallback(text, remaining, options);
    }
  }

  /**
   * Embed using a specific provider
   */
  async embedWithProvider(
    text: string,
    providerName: string,
    options?: EmbedOptions
  ): Promise<EmbeddingResult> {
    const provider = this.providers.get(providerName);
    
    if (!provider) {
      throw new Error(`Provider '${providerName}' not found`);
    }

    return provider.embed(text, options);
  }

  /**
   * Embed multiple texts in batch
   */
  async embedBatch(texts: string[], options?: EmbedOptions): Promise<EmbeddingResult[]> {
    const results = await Promise.all(
      texts.map(text => this.embed(text, options))
    );
    return results;
  }

  /**
   * Get all registered providers
   */
  getProviders(): EmbeddingProvider[] {
    return Array.from(this.providers.values());
  }

  /**
   * Get a specific provider by name
   */
  getProvider(name: string): EmbeddingProvider | undefined {
    return this.providers.get(name);
  }

  /**
   * Check health of all providers
   */
  async healthCheck(): Promise<Map<string, ProviderHealth>> {
    const results = new Map<string, ProviderHealth>();

    await Promise.all(
      Array.from(this.providers.entries()).map(async ([name, provider]) => {
        results.set(name, await provider.healthCheck());
      })
    );

    return results;
  }

  /**
   * Get aggregate statistics across all providers
   */
  async getStats(): Promise<{
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    averageLatency: number;
    providers: Map<string, ProviderStats>;
  }> {
    const providerStats = new Map<string, ProviderStats>();
    let totalRequests = 0;
    let successfulRequests = 0;
    let failedRequests = 0;
    let totalLatency = 0;

    for (const [name, provider] of this.providers) {
      const stats = await provider.getStats();
      providerStats.set(name, stats);

      totalRequests += stats.totalRequests;
      successfulRequests += stats.successfulRequests;
      failedRequests += stats.failedRequests;
      totalLatency += stats.averageLatency * stats.successfulRequests;
    }

    const averageLatency = successfulRequests > 0 
      ? totalLatency / successfulRequests 
      : 0;

    return {
      totalRequests,
      successfulRequests,
      failedRequests,
      averageLatency,
      providers: providerStats,
    };
  }

  /**
   * Add a provider dynamically
   */
  addProvider(config: ProviderConfig): void {
    const provider = this.createProvider(config);
    
    if (provider) {
      this.providers.set(config.name, provider);
    }
  }

  /**
   * Remove a provider
   */
  removeProvider(name: string): boolean {
    return this.providers.delete(name);
  }

  /**
   * Clear the cache
   */
  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Clean up expired cache entries
   */
  cleanupCache(): void {
    const now = Date.now();
    
    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.timestamp > entry.ttl * 1000) {
        this.cache.delete(key);
      }
    }
  }

  /**
   * Get healthy providers sorted by priority
   */
  private async getHealthyProviders(): Promise<EmbeddingProvider[]> {
    const providers: { provider: EmbeddingProvider; priority: number }[] = [];

    for (const [name, provider] of this.providers) {
      // Skip disabled providers
      const config = this.config.providers.find(p => p.name === name);
      if (config && !config.enabled) continue;

      const health = await provider.healthCheck();
      
      if (health.isHealthy) {
        const priority = config?.priority || 0;
        providers.push({ provider, priority });
      }
    }

    // Sort by priority (higher first)
    providers.sort((a, b) => b.priority - a.priority);

    return providers.map(p => p.provider);
  }

  /**
   * Generate cache key from text and options
   */
  private getCacheKey(text: string, options?: EmbedOptions): string {
    const data = JSON.stringify({ text, options });
    return crypto.createHash('sha256').update(data).digest('hex');
  }

  /**
   * Check if cache entry is still valid
   */
  private isCacheValid(entry: CacheEntry): boolean {
    return Date.now() - entry.timestamp < entry.ttl * 1000;
  }

  private async embedWithFallback(
    text: string,
    providers: EmbeddingProvider[],
    options?: EmbedOptions
  ): Promise<EmbeddingResult> {
    if (providers.length === 0) {
      throw new Error('All providers failed');
    }

    // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
    const current = providers[0]!;
    const remaining = providers.slice(1);

    try {
      return await current.embed(text, options);
    } catch (error) {
      if (remaining.length === 0) {
        throw error;
      }
      return this.embedWithFallback(text, remaining, options);
    }
  }
}

/**
 * Cache entry type
 */
interface CacheEntry {
  result: EmbeddingResult;
  timestamp: number;
  ttl: number;
}

/**
 * Create a default router with common providers
 */
export function createDefaultRouter(options?: {
  /** Ollama server URL */
  ollamaBaseUrl?: string;
  /** OpenAI API key */
  openaiApiKey?: string;
  /** Default model */
  defaultModel?: string;
  /** Cache TTL in seconds */
  cacheTtl?: number;
}): EmbeddingRouter {
  const providers: ProviderConfig[] = [];

  // Add Ollama if configured
  if (options?.ollamaBaseUrl || process.env['OLLAMA_BASE_URL']) {
    providers.push({
      name: 'ollama',
      baseUrl: options?.ollamaBaseUrl || process.env['OLLAMA_BASE_URL'],
      model: options?.defaultModel,
      priority: 10,
      enabled: true,
    });
  }

  // Add OpenAI if configured
  if (options?.openaiApiKey || process.env['OPENAI_API_KEY']) {
    providers.push({
      name: 'openai',
      apiKey: options?.openaiApiKey || process.env['OPENAI_API_KEY'],
      model: options?.defaultModel,
      priority: 5,
      enabled: true,
    });
  }

  return new EmbeddingRouter({
    providers,
    cacheTtl: options?.cacheTtl || 3600,
    enableCache: true,
  });
}
