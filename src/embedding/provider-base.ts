import type {
  EmbeddingProvider,
  EmbeddingResult,
  EmbedOptions,
  ProviderHealth,
  ProviderStats,
} from '../types/embedding.js';

/**
 * Base provider class with common functionality
 */
export abstract class BaseEmbeddingProvider implements EmbeddingProvider {
  abstract readonly name: string;
  abstract readonly defaultModel: string;
  abstract readonly dimensions: number;
  abstract readonly maxTokens: number;

  protected stats: ProviderStats = {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    averageLatency: 0,
    totalTokens: 0,
    lastSuccess: null,
    lastFailure: null,
  };

  async embed(text: string, options?: EmbedOptions): Promise<EmbeddingResult> {
    const startTime = Date.now();

    try {
      this.stats.totalRequests++;
      const result = await this.embedInternal(text, options ?? {});
      const latency = Date.now() - startTime;
      
      this.stats.successfulRequests++;
      this.stats.totalTokens += result.tokens;
      this.stats.lastSuccess = Date.now();
      
      const total = this.stats.successfulRequests;
      if (total === 1) {
        this.stats.averageLatency = latency;
      } else {
        this.stats.averageLatency = (this.stats.averageLatency * (total - 1) + latency) / total;
      }

      return result;
    } catch (error) {
      this.stats.failedRequests++;
      this.stats.lastFailure = Date.now();
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  async embedBatch(texts: string[], options?: EmbedOptions): Promise<EmbeddingResult[]> {
    const results: EmbeddingResult[] = [];
    const batchSize = 10;
    
    for (let i = 0; i < texts.length; i += batchSize) {
      const batch = texts.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(text => this.embed(text, options))
      );
      results.push(...batchResults);
    }

    return results;
  }

  async healthCheck(): Promise<ProviderHealth> {
    const startTime = Date.now();
    
    try {
      await this.healthCheckInternal();
      return {
        isHealthy: true,
        latency: Date.now() - startTime,
        error: null,
        checkedAt: Date.now(),
      };
    } catch (error) {
      return {
        isHealthy: false,
        latency: null,
        error: error instanceof Error ? error.message : 'Unknown error',
        checkedAt: Date.now(),
      };
    }
  }

  async getStats(): Promise<ProviderStats> {
    return { ...this.stats };
  }

  resetStats(): void {
    this.stats = {
      totalRequests: 0,
      successfulRequests: 0,
      failedRequests: 0,
      averageLatency: 0,
      totalTokens: 0,
      lastSuccess: null,
      lastFailure: null,
    };
  }

  protected abstract embedInternal(
    text: string,
    options: EmbedOptions
  ): Promise<EmbeddingResult>;

  protected abstract healthCheckInternal(): Promise<void>;

  protected sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * Normalize vector to unit length
 */
export function normalizeVector(vector: Float32Array): Float32Array {
  let sumSq = 0;
  const len = vector.length;
  
  for (let i = 0; i < len; i++) {
    const val = vector[i] ?? 0;
    sumSq += val * val;
  }
  
  const magnitude = Math.sqrt(sumSq);
  
  if (magnitude === 0 || magnitude === 1) {
    return vector;
  }

  const normalized = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const val = vector[i] ?? 0;
    normalized[i] = val / magnitude;
  }
  
  return normalized;
}
