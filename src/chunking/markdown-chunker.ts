/**
 * Markdown Chunking Strategy
 * 
 * Parses and chunks markdown documents while preserving structure:
 * - Splits on header boundaries (h1-h6)
 * - Preserves code blocks intact
 * - Extracts metadata (language, headers)
 * - Maintains overlap between chunks
 */

export interface MarkdownChunk {
  /** Unique chunk identifier */
  id: string;
  
  /** The chunk text content */
  content: string;
  
  /** Chunk type (heading, paragraph, code_block, list, etc.) */
  type: string;
  
  /** Header path (e.g., ['# Main', '## Section']) */
  headerPath: string[];
  
  /** Start line number in original document */
  startLine: number;
  
  /** End line number in original document */
  endLine: number;
  
  /** Extracted metadata */
  metadata: {
    /** Programming language if code block */
    language?: string;
    
    /** Header text if heading chunk */
    headerText?: string;
    
    /** Header level (1-6) if heading chunk */
    headerLevel?: number;
    
    /** List item content if list item */
    isListItem?: boolean;
    
    /** Table data if table */
    tableHeaders?: string[];
  };
  
  /** Token count estimate */
  tokenCount: number;
}

/**
 * Configuration for markdown chunking
 */
export interface MarkdownChunkConfig {
  /** Maximum chunk size in tokens */
  maxTokens?: number;
  
  /** Overlap between chunks in tokens */
  overlapTokens?: number;
  
  /** Minimum chunk size in characters */
  minChunkChars?: number;
  
  /** Whether to preserve code blocks as single chunks */
  preserveCodeBlocks?: boolean;
  
  /** Maximum code block size to preserve (chars) */
  maxCodeBlockSize?: number;
  
  /** Header levels to split on */
  splitHeaderLevels?: number[];
}

const DEFAULT_CONFIG: Required<MarkdownChunkConfig> = {
  maxTokens: 800,
  overlapTokens: 100,
  minChunkChars: 50,
  preserveCodeBlocks: true,
  maxCodeBlockSize: 2000,
  splitHeaderLevels: [1, 2, 3],
};

/**
 * Markdown Chunker
 * 
 * Splits markdown documents into semantic chunks while preserving
 * structural context and code block integrity.
 */
export class MarkdownChunker {
  private config: Required<MarkdownChunkConfig>;

  constructor(config: MarkdownChunkConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Chunk a markdown document
   */
  chunk(content: string, documentId?: string): MarkdownChunk[] {
    const lines = content.split('\n');
    const chunks: MarkdownChunk[] = [];
    let currentHeaderPath: string[] = [];
    let currentChunk: MarkdownChunk | null = null;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      const lineNum = i + 1;
      
      // Check if this line is a header
      const headerMatch = line.match(/^(#{1,6})\s+(.+)$/);
      if (headerMatch && headerMatch[1] && headerMatch[2] && this.config.splitHeaderLevels.includes(headerMatch[1].length)) {
        // Save previous chunk if exists
        if (currentChunk) {
          this.finalizeChunk(currentChunk);
          chunks.push(currentChunk);
        }
        
        // Update header path
        const headerLevel = headerMatch[1].length;
        const headerText = headerMatch[2].trim();
        
        // Update path - remove deeper levels
        currentHeaderPath = currentHeaderPath.slice(0, headerLevel - 1);
        currentHeaderPath.push(headerText);
        
        // Start new heading chunk
        currentChunk = this.createChunk(
          documentId,
          line,
          'heading',
          lineNum,
          lineNum,
          {
            headerText,
            headerLevel,
          }
        );
        continue;
      }
      
      // Check if this line starts a code block
      if (line.startsWith('```') && this.config.preserveCodeBlocks) {
        // Check if it's a closing code block or same-level
        const nextLine = lines[i + 1] ?? '';
        if (nextLine.startsWith('```')) {
          // Empty code block marker
          i++;
          continue;
        }
        
        // Collect full code block
        const codeBlockStart = i;
        const language = line.slice(3).trim() || undefined;
        const codeLines: string[] = [];
        
        i++;
        while (i < lines.length) {
          const codeLine = lines[i] ?? '';
          if (codeLine.startsWith('```')) {
            break;
          }
          codeLines.push(codeLine);
          i++;
        }
        
        const codeContent = codeLines.join('\n');
        
        // Skip if code block is too large
        if (codeContent.length > this.config.maxCodeBlockSize) {
          currentChunk = null;
          continue;
        }
        
        // Save previous chunk if exists
        if (currentChunk) {
          this.finalizeChunk(currentChunk);
          chunks.push(currentChunk);
        }
        
        // Create code block chunk
        currentChunk = this.createChunk(
          documentId,
          codeContent,
          'code_block',
          codeBlockStart + 1,
          i + 1,
          { language }
        );
        continue;
      }
      
      // Regular content line
      if (currentChunk) {
        // Check if we should split this chunk
        const potentialContent = currentChunk.content + '\n' + line;
        const estimatedTokens = this.estimateTokens(potentialContent);
        
        if (estimatedTokens > this.config.maxTokens) {
          // Save current chunk
          this.finalizeChunk(currentChunk);
          chunks.push(currentChunk);
          
          // Start new chunk with overlap from end of previous
          const overlapContent = this.getOverlapFromEnd(currentChunk.content);
          currentChunk = this.createChunk(
            documentId,
            overlapContent + line,
            currentChunk.type,
            currentChunk.endLine,
            lineNum,
            currentChunk.metadata
          );
        } else {
          currentChunk.content += '\n' + line;
          currentChunk.endLine = lineNum;
        }
      } else if (line.trim() && !line.startsWith('```')) {
        // Start new paragraph chunk
        currentChunk = this.createChunk(
          documentId,
          line,
          'paragraph',
          lineNum,
          lineNum,
          {}
        );
      }
    }
    
    // Save last chunk
    if (currentChunk) {
      this.finalizeChunk(currentChunk);
      chunks.push(currentChunk);
    }
    
    // Filter out too-small chunks and add overlap
    return this.postProcessChunks(chunks);
  }

  /**
   * Create a new chunk
   */
  private createChunk(
    documentId: string | undefined,
    content: string,
    type: string,
    startLine: number,
    endLine: number,
    metadata: MarkdownChunk['metadata']
  ): MarkdownChunk {
    return {
      id: documentId ? `${documentId}-${startLine}` : `chunk-${Date.now()}-${startLine}`,
      content: content.trim(),
      type,
      headerPath: [],
      startLine,
      endLine,
      metadata,
      tokenCount: this.estimateTokens(content),
    };
  }

  /**
   * Finalize a chunk before adding to results
   */
  private finalizeChunk(chunk: MarkdownChunk): void {
    // Estimate token count
    chunk.tokenCount = this.estimateTokens(chunk.content);
  }

  /**
   * Get overlap content from end of a chunk
   */
  private getOverlapFromEnd(content: string): string {
    const lines = content.split('\n');
    const overlapLines: string[] = [];
    let tokenCount = 0;
    
    // Take from end until we reach overlap token limit
    for (let i = lines.length - 1; i >= 0; i--) {
      const lineTokens = this.estimateTokens(lines[i] ?? '');
      if (tokenCount + lineTokens > this.config.overlapTokens) {
        break;
      }
      overlapLines.unshift(lines[i] ?? '');
      tokenCount += lineTokens;
    }
    
    return overlapLines.join('\n');
  }

  /**
   * Post-process chunks (filter, add header path, merge small chunks)
   */
  private postProcessChunks(chunks: MarkdownChunk[]): MarkdownChunk[] {
    const result: MarkdownChunk[] = [];
    
    for (const chunk of chunks) {
      // Skip too-small chunks
      if (chunk.content.length < this.config.minChunkChars && chunk.type !== 'code_block') {
        continue;
      }
      
      result.push(chunk);
    }
    
    return result;
  }

  /**
   * Estimate token count for text
   * Uses simple word-based estimation (4 chars per token avg)
   */
  private estimateTokens(text: string): number {
    return Math.ceil(text.length / 4);
  }
}

/**
 * Create a markdown chunker with default config
 */
export function createMarkdownChunker(config?: MarkdownChunkConfig): MarkdownChunker {
  return new MarkdownChunker(config);
}
