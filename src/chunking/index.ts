/**
 * Unified Chunking Interface
 * 
 * Provides a single entry point for all chunking strategies:
 * - Markdown documents
 * - Code files (TypeScript, Python, etc.)
 * - Plain prose text
 */

import type { MarkdownChunk } from './markdown-chunker.js';
import type { CodeChunk } from './code-chunker.js';
import { MarkdownChunker } from './markdown-chunker.js';
import { CodeChunker } from './code-chunker.js';

export type { MarkdownChunk, CodeChunk };
export { MarkdownChunker, CodeChunker };

/**
 * Unified chunk interface
 */
export interface Chunk {
  id: string;
  content: string;
  type: string;
  sourceType: 'markdown' | 'code' | 'prose';
  startLine: number;
  endLine: number;
  metadata: Record<string, unknown>;
  tokenCount: number;
}

/**
 * Chunking options
 */
export interface ChunkingOptions {
  maxTokens?: number;
  overlapTokens?: number;
  minChunkChars?: number;
  language?: string;
  documentId?: string;
}

/**
 * Unified Chunker
 */
export class UnifiedChunker {
  private markdownChunker: MarkdownChunker;
  private codeChunker: CodeChunker;
  private defaultOptions: {
    maxTokens: number;
    overlapTokens: number;
    minChunkChars: number;
    language: string;
    documentId?: string;
  };

  constructor(options: ChunkingOptions = {}) {
    this.markdownChunker = new MarkdownChunker({
      maxTokens: options.maxTokens ?? 800,
      overlapTokens: options.overlapTokens ?? 100,
      minChunkChars: options.minChunkChars ?? 50,
    });
    
    this.codeChunker = new CodeChunker({
      maxTokens: options.maxTokens ?? 1000,
      overlapTokens: options.overlapTokens ?? 150,
      minChunkChars: options.minChunkChars ?? 30,
    });
    
    this.defaultOptions = {
      maxTokens: options.maxTokens ?? 800,
      overlapTokens: options.overlapTokens ?? 100,
      minChunkChars: options.minChunkChars ?? 50,
      language: options.language ?? 'typescript',
      documentId: options.documentId,
    };
  }

  /**
   * Chunk content with automatic type detection
   */
  chunk(content: string, sourceType: 'markdown' | 'code' | 'prose', options?: ChunkingOptions): Chunk[] {
    const opts = { ...this.defaultOptions, ...options };
    
    switch (sourceType) {
      case 'markdown':
        return this.chunkMarkdown(content, opts);
      case 'code':
        return this.chunkCode(content, opts.language ?? 'typescript', opts);
      case 'prose':
        return this.chunkProse(content, opts);
      default:
        return this.chunkProse(content, opts);
    }
  }

  private chunkMarkdown(content: string, options: ChunkingOptions): Chunk[] {
    const chunks = this.markdownChunker.chunk(content, options.documentId);
    return chunks.map(c => this.toUnifiedChunk(c, 'markdown'));
  }

  private chunkCode(content: string, language: string, options: ChunkingOptions): Chunk[] {
    const chunks = this.codeChunker.chunk(content, language, options.documentId);
    return chunks.map(c => this.toCodeUnifiedChunk(c));
  }

  private chunkProse(content: string, options: ChunkingOptions): Chunk[] {
    const chunks: Chunk[] = [];
    const sentences = content.split(/(?<=[.!?])\s+/);
    let currentChunk = '';
    let startLine = 1;
    let lineCount = 0;
    
    for (let i = 0; i < sentences.length; i++) {
      const sentence = sentences[i]?.trim() ?? '';
      
      if (currentChunk.length === 0) {
        currentChunk = sentence;
        startLine = i + 1;
        lineCount = 1;
      } else {
        const potential = currentChunk + ' ' + sentence;
        if (this.estimateTokens(potential) > (options.maxTokens ?? 800)) {
          chunks.push(this.createChunk(currentChunk, 'prose', 'prose', startLine, lineCount, {}));
          const overlap = this.getOverlap(currentChunk, options.overlapTokens ?? 100);
          currentChunk = overlap + sentence;
          startLine = i + 1;
          lineCount = 1;
        } else {
          currentChunk = potential;
          lineCount++;
        }
      }
    }
    
    if (currentChunk) {
      chunks.push(this.createChunk(currentChunk, 'prose', 'prose', startLine, lineCount, {}));
    }
    
    return chunks.filter(c => c.content.length >= (options.minChunkChars ?? 50));
  }

  private toUnifiedChunk(chunk: MarkdownChunk, sourceType: 'markdown' | 'code'): Chunk {
    return {
      id: chunk.id,
      content: chunk.content,
      type: chunk.type,
      sourceType,
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      metadata: chunk.metadata,
      tokenCount: chunk.tokenCount,
    };
  }

  private toCodeUnifiedChunk(chunk: CodeChunk): Chunk {
    return {
      id: chunk.id,
      content: chunk.content,
      type: chunk.type,
      sourceType: 'code',
      startLine: chunk.startLine,
      endLine: chunk.endLine,
      metadata: chunk.metadata,
      tokenCount: chunk.tokenCount,
    };
  }

  private createChunk(
    content: string,
    type: string,
    sourceType: 'markdown' | 'code' | 'prose',
    startLine: number,
    endLine: number,
    metadata: Record<string, unknown>
  ): Chunk {
    return {
      id: `chunk-${Date.now()}-${startLine}`,
      content: content.trim(),
      type,
      sourceType,
      startLine,
      endLine,
      metadata,
      tokenCount: this.estimateTokens(content),
    };
  }

  private getOverlap(content: string, maxTokens: number): string {
    const sentences = content.split(/(?<=[.!?])\s+/);
    const overlapSentences: string[] = [];
    let tokenCount = 0;
    
    for (let i = sentences.length - 1; i >= 0; i--) {
      const sentenceTokens = this.estimateTokens(sentences[i] ?? '');
      if (tokenCount + sentenceTokens > maxTokens) {
        break;
      }
      overlapSentences.unshift(sentences[i] ?? '');
      tokenCount += sentenceTokens;
    }
    
    return overlapSentences.join(' ');
  }

  private estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }
}

export function createUnifiedChunker(options?: ChunkingOptions): UnifiedChunker {
  return new UnifiedChunker(options);
}
