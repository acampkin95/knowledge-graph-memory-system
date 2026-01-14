import { Ollama } from 'ollama';
import { BaseEmbeddingProvider, normalizeVector } from './provider-base.js';
import type { EmbeddingResult, EmbedOptions } from '../types/embedding.js';

/**
 * Ollama Embedding Provider
 */
export class OllamaEmbeddingProvider extends BaseEmbeddingProvider {
  readonly name = 'ollama';
  readonly defaultModel = 'nomic-embed-text';
  readonly dimensions = 768;
  readonly maxTokens = 8192;

  private client: Ollama;

  constructor(options: {
    baseUrl?: string;
    timeout?: number;
    retries?: number;
  } = {}) {
    super();
    const host = options.baseUrl;
    this.client = new Ollama({ host: host as string | undefined });
  }

  protected async embedInternal(
    text: string,
    options: EmbedOptions
  ): Promise<EmbeddingResult> {
    const startTime = Date.now();
    const model = options.model || this.defaultModel;

    const maxChars = this.maxTokens * 4;
    const truncatedText = text.length > maxChars ? text.substring(0, maxChars) : text;

    const response = await this.client.embeddings({
      model,
      prompt: truncatedText,
      options: {
        num_predict: 0,
      },
    });

    const embedding = new Float32Array(response.embedding);
    const normalizedEmbedding = options.normalize !== false ? normalizeVector(embedding) : embedding;

    return {
      embedding: normalizedEmbedding,
      tokens: Math.ceil(truncatedText.length / 4),
      model,
      latency: Date.now() - startTime,
      provider: this.name,
    };
  }

  protected async healthCheckInternal(): Promise<void> {
    await this.client.list();
  }

  async listModels(): Promise<string[]> {
    const response = await this.client.list();
    return response.models.map(m => m.name);
  }

  async pullModel(model: string = this.defaultModel): Promise<void> {
    await this.client.pull({ model });
  }

  async isModelLoaded(model: string = this.defaultModel): Promise<boolean> {
    const models = await this.listModels();
    return models.includes(model);
  }
}

export function createOllamaProvider(options?: {
  baseUrl?: string;
  model?: string;
  timeout?: number;
  retries?: number;
}): OllamaEmbeddingProvider {
  return new OllamaEmbeddingProvider(options);
}
