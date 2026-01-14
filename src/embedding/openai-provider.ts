import OpenAI from 'openai';
import { BaseEmbeddingProvider, normalizeVector } from './provider-base.js';
import type { EmbeddingResult, EmbedOptions } from '../types/embedding.js';

/**
 * OpenAI Embedding Provider
 */
export class OpenAIEmbeddingProvider extends BaseEmbeddingProvider {
  readonly name = 'openai';
  readonly defaultModel = 'text-embedding-3-small';
  readonly dimensions = 1536;
  readonly maxTokens = 8191;

  private client: OpenAI;
  private apiKey: string;

  constructor(options: {
    apiKey?: string;
    model?: string;
    timeout?: number;
    retries?: number;
    organization?: string;
  } = {}) {
    super();

    this.apiKey = options.apiKey || process.env['OPENAI_API_KEY'] || '';
    
    if (!this.apiKey) {
      throw new Error('OpenAI API key is required');
    }

    this.client = new OpenAI({
      apiKey: this.apiKey,
      organization: options.organization,
    });
  }

  protected async embedInternal(
    text: string,
    options: EmbedOptions
  ): Promise<EmbeddingResult> {
    const startTime = Date.now();
    const model = options.model || this.defaultModel;

    const truncatedText = this.truncateText(text, this.maxTokens);

    const response = await this.client.embeddings.create({
      model,
      input: truncatedText,
      encoding_format: 'float',
      dimensions: options.dimensions || this.dimensions,
    });

    const embeddingData = response.data[0];
    if (!embeddingData) {
      throw new Error('No embedding returned');
    }

    const embedding = new Float32Array(embeddingData.embedding);
    const normalizedEmbedding = options.normalize !== false ? normalizeVector(embedding) : embedding;

    return {
      embedding: normalizedEmbedding,
      tokens: response.usage?.total_tokens || Math.ceil(truncatedText.length / 4),
      model,
      latency: Date.now() - startTime,
      provider: this.name,
    };
  }

  protected async healthCheckInternal(): Promise<void> {
    await this.client.models.list();
  }

  getCostPerMillionTokens(): number {
    const costs: Record<string, number> = {
      'text-embedding-3-small': 0.02,
      'text-embedding-3-large': 0.13,
      'text-embedding-ada-002': 0.10,
    };
    return costs[this.defaultModel] || 0.10;
  }

  private truncateText(text: string, maxTokens: number): string {
    const maxChars = maxTokens * 4;
    if (text.length <= maxChars) {
      return text;
    }
    return text.substring(0, maxChars - 3) + '...';
  }
}

export function createOpenAIProvider(options?: {
  apiKey?: string;
  model?: string;
  timeout?: number;
  retries?: number;
  organization?: string;
}): OpenAIEmbeddingProvider {
  return new OpenAIEmbeddingProvider(options);
}
