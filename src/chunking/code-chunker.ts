/**
 * Code-Aware Chunking Strategy
 * 
 * Splits code files while preserving syntactic structure:
 * - Splits at function/class boundaries
 * - Groups related imports together
 * - Preserves syntax structure and metadata
 * - Extracts language, function names, etc.
 */

export interface CodeChunk {
  /** Unique chunk identifier */
  id: string;
  
  /** The chunk code content */
  content: string;
  
  /** Chunk type (function, class, import, interface, etc.) */
  type: string;
  
  /** Programming language */
  language: string;
  
  /** Start position in original file */
  startLine: number;
  
  /** End position in original file */
  endLine: number;
  
  /** Extracted metadata */
  metadata: {
    /** Function/class name if applicable */
    name?: string;
    
    /** Parent container (class containing method, etc.) */
    parentName?: string;
    
    /** Visibility (public, private, protected) */
    visibility?: string;
    
    /** Whether this is async */
    isAsync?: boolean;
    
    /** Function parameters */
    parameters?: string[];
    
    /** Return type if specified */
    returnType?: string;
    
    /** decorators if TypeScript/Python */
    decorators?: string[];
  };
  
  /** Token count estimate */
  tokenCount: number;
}

/**
 * Configuration for code chunking
 */
export interface CodeChunkConfig {
  /** Maximum chunk size in tokens */
  maxTokens?: number;
  
  /** Overlap between chunks in tokens */
  overlapTokens?: number;
  
  /** Minimum chunk size in characters */
  minChunkChars?: number;
  
  /** Languages to chunk (empty = all) */
  languages?: string[];
  
  /** Maximum line length for imports (chars) */
  maxImportLineLength?: number;
  
  /** Whether to include comments in chunks */
  includeComments?: boolean;
}

const DEFAULT_CONFIG: Required<CodeChunkConfig> = {
  maxTokens: 1000,
  overlapTokens: 150,
  minChunkChars: 30,
  languages: [],
  maxImportLineLength: 200,
  includeComments: true,
};

/**
 * Code Chunker
 * 
 * Parses code files and creates chunks at syntactic boundaries
 * while preserving context and structure.
 */
export class CodeChunker {
  private config: Required<CodeChunkConfig>;

  constructor(config: CodeChunkConfig = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Chunk a code document
   */
  chunk(content: string, language: string, documentId?: string): CodeChunk[] {
    const lines = content.split('\n');
    const chunks: CodeChunk[] = [];
    
    // Extract imports first
    const importChunks = this.extractImports(lines, language, documentId);
    chunks.push(...importChunks);
    
    // Extract functions, classes, interfaces
    const structureChunks = this.extractStructure(lines, language, documentId);
    chunks.push(...structureChunks);
    
    // Post-process: filter and add overlap
    return this.postProcessChunks(chunks);
  }

  /**
   * Extract import statements as chunks
   */
  private extractImports(lines: string[], language: string, documentId?: string): CodeChunk[] {
    const chunks: CodeChunk[] = [];
    const imports: string[] = [];
    let importStartLine = 1;
    let currentLine = 0;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      const trimmed = line.trim();
      
      // TypeScript/JavaScript imports
      if (language === 'typescript' || language === 'javascript') {
        if (trimmed.startsWith('import ') && !trimmed.startsWith('import type') && !trimmed.startsWith('import interface')) {
          if (imports.length === 0) {
            importStartLine = i + 1;
          }
          imports.push(line);
          currentLine = i;
          
          // Check for multi-line imports
          if (!trimmed.endsWith(',') && !trimmed.endsWith('from') && !trimmed.endsWith('{')) {
            // Single or complete import
            if (line.length <= this.config.maxImportLineLength) {
              const chunk = this.createChunk(
                documentId,
                imports.join('\n'),
                'import',
                language,
                importStartLine,
                currentLine + 1,
                {}
              );
              chunks.push(chunk);
            } else {
              // Long import - split into multiple chunks
              for (const imp of imports) {
                chunks.push(this.createChunk(
                  documentId,
                  imp,
                  'import',
                  language,
                  importStartLine,
                  currentLine + 1,
                  {}
                ));
              }
            }
            imports.length = 0;
          }
          continue;
        }
      }
      
      // Python imports
      if (language === 'python') {
        if ((trimmed.startsWith('import ') || trimmed.startsWith('from ')) && !trimmed.startsWith('from typing')) {
          if (imports.length === 0) {
            importStartLine = i + 1;
          }
          imports.push(line);
          currentLine = i;
          
          if (!trimmed.endsWith('\\')) {
            const chunk = this.createChunk(
              documentId,
              imports.join('\n'),
              'import',
              language,
              importStartLine,
              currentLine + 1,
              {}
            );
            chunks.push(chunk);
            imports.length = 0;
          }
          continue;
        }
      }
    }
    
    return chunks;
  }

  /**
   * Extract functions, classes, interfaces from code
   */
  private extractStructure(lines: string[], language: string, documentId?: string): CodeChunk[] {
    const chunks: CodeChunk[] = [];
    let currentChunk: CodeChunk | null = null;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? '';
      const trimmed = line.trim();
      
      // Detect structure based on language
      const structureInfo = this.detectStructure(trimmed, language);
      
      if (structureInfo) {
        // Save previous chunk if exists
        if (currentChunk) {
          this.finalizeChunk(currentChunk);
          chunks.push(currentChunk);
        }
        
        // Start new chunk
        currentChunk = this.createChunk(
          documentId,
          line,
          structureInfo.type,
          language,
          i + 1,
          i + 1,
          structureInfo.metadata
        );
        continue;
      }
      
      // Continue building current chunk
      if (currentChunk) {
        currentChunk.content += '\n' + line;
        currentChunk.endLine = i + 1;
        
        // Check if we need to split
        if (this.estimateTokens(currentChunk.content) > this.config.maxTokens) {
          this.finalizeChunk(currentChunk);
          chunks.push(currentChunk);
          
          // Start new chunk with overlap
          const overlap = this.getOverlapFromEnd(currentChunk.content);
          currentChunk = this.createChunk(
            documentId,
            overlap + line,
            currentChunk.type,
            language,
            currentChunk.endLine,
            i + 1,
            currentChunk.metadata
          );
        }
      }
    }
    
    // Save last chunk
    if (currentChunk) {
      this.finalizeChunk(currentChunk);
      chunks.push(currentChunk);
    }
    
    return chunks;
  }

  /**
   * Detect code structure (function, class, etc.)
   */
  private detectStructure(line: string, language: string): { type: string; metadata: CodeChunk['metadata'] } | null {
    // TypeScript/JavaScript
    if (language === 'typescript' || language === 'javascript') {
      // Function declaration
      const fnMatch = line.match(/^(?:async\s+)?function\s*(\*?\s*)?([a-zA-Z_$][a-zA-Z0-9_$]*)?/);
      if (fnMatch) {
        return {
          type: 'function',
          metadata: {
            name: fnMatch[2],
            isAsync: line.includes('async'),
          },
        };
      }
      
      // Arrow function (assigned to variable)
      const arrowFnMatch = line.match(/^(?:const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*(?:async\s+)?\(.*\)\s*=>/);
      if (arrowFnMatch) {
        return {
          type: 'function',
          metadata: {
            name: arrowFnMatch[1],
            isAsync: line.includes('async'),
          },
        };
      }
      
      // Class declaration
      const classMatch = line.match(/^class\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/);
      if (classMatch) {
        return {
          type: 'class',
          metadata: { name: classMatch[1] },
        };
      }
      
      // Interface
      const interfaceMatch = line.match(/^interface\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/);
      if (interfaceMatch) {
        return {
          type: 'interface',
          metadata: { name: interfaceMatch[1] },
        };
      }
      
      // Type alias
      const typeMatch = line.match(/^type\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/);
      if (typeMatch) {
        return {
          type: 'type_alias',
          metadata: { name: typeMatch[1] },
        };
      }
    }
    
    // Python
    if (language === 'python') {
      // Function definition
      const fnMatch = line.match(/^(?:async\s+)?def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
      if (fnMatch) {
        return {
          type: 'function',
          metadata: {
            name: fnMatch[1],
            isAsync: line.includes('async def'),
          },
        };
      }
      
      // Class definition
      const classMatch = line.match(/^class\s+([a-zA-Z_][a-zA-Z0-9_]*)/);
      if (classMatch) {
        return {
          type: 'class',
          metadata: { name: classMatch[1] },
        };
      }
    }
    
    return null;
  }

  /**
   * Create a new chunk
   */
  private createChunk(
    documentId: string | undefined,
    content: string,
    type: string,
    language: string,
    startLine: number,
    endLine: number,
    metadata: CodeChunk['metadata']
  ): CodeChunk {
    return {
      id: documentId ? `${documentId}-${type}-${startLine}` : `code-${Date.now()}-${startLine}`,
      content: content.trim(),
      type,
      language,
      startLine,
      endLine,
      metadata,
      tokenCount: this.estimateTokens(content),
    };
  }

  /**
   * Finalize a chunk
   */
  private finalizeChunk(chunk: CodeChunk): void {
    chunk.tokenCount = this.estimateTokens(chunk.content);
  }

  /**
   * Get overlap from end of content
   */
  private getOverlapFromEnd(content: string): string {
    const lines = content.split('\n');
    const overlapLines: string[] = [];
    let tokenCount = 0;
    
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
   * Post-process chunks
   */
  private postProcessChunks(chunks: CodeChunk[]): CodeChunk[] {
    return chunks.filter(chunk => 
      chunk.content.length >= this.config.minChunkChars || chunk.type === 'import'
    );
  }

  /**
   * Estimate token count
   */
  private estimateTokens(text: string): number {
    // Code has higher token density (about 3 chars per token)
    return Math.ceil(text.length / 3);
  }
}

/**
 * Create a code chunker with default config
 */
export function createCodeChunker(config?: CodeChunkConfig): CodeChunker {
  return new CodeChunker(config);
}
