/**
 * Edge conflict detection and resolution
 * @module extraction/conflicts
 */

import Anthropic from '@anthropic-ai/sdk';
import { logger } from '../utils/logger.js';
import type { EdgeRepository } from '../core/edges.js';
import type { EmbeddingPipeline } from '../embedding/index.js';
import type { 
  KGEdge, 
  ExtractedRelation,
  EdgeConflictResult,
  RelationshipType,
} from '../types/core.js';

export interface ConflictConfig {
  similarityThreshold?: number;
  llmResolution?: boolean;
  apiKey?: string;
  model?: string;
}

interface ConflictCandidate {
  edge: KGEdge;
  similarity: number;
}

/**
 * Edge conflict detector and resolver
 */
export class ConflictResolver {
  private edgeRepo: EdgeRepository;
  private embeddings: EmbeddingPipeline;
  private client?: Anthropic;
  private config: Required<Omit<ConflictConfig, 'apiKey' | 'model'>> & { model: string };
  private log = logger.child({ module: 'conflicts' });

  constructor(
    edgeRepo: EdgeRepository,
    embeddings: EmbeddingPipeline,
    config: ConflictConfig = {}
  ) {
    this.edgeRepo = edgeRepo;
    this.embeddings = embeddings;
    this.config = {
      similarityThreshold: config.similarityThreshold ?? 0.6,
      llmResolution: config.llmResolution ?? true,
      model: config.model ?? 'claude-sonnet-4-20250514',
    };

    if (this.config.llmResolution) {
      this.client = new Anthropic({
        apiKey: config.apiKey ?? process.env.ANTHROPIC_API_KEY,
      });
    }
  }

  /**
   * Detect and resolve conflicts for a new edge
   */
  async detectAndResolve(
    newRelation: ExtractedRelation,
    sourceNodeId: number,
    targetNodeId: number
  ): Promise<EdgeConflictResult> {
    // Find existing edges between same nodes
    const existingEdges = this.edgeRepo.findCurrent(sourceNodeId, targetNodeId);

    if (existingEdges.length === 0) {
      return { 
        action: 'coexist', 
        reason: 'No existing edges between these nodes' 
      };
    }

    // Find semantically similar edges
    const conflicts = await this.findConflicts(newRelation, existingEdges);

    if (conflicts.length === 0) {
      return { 
        action: 'coexist', 
        reason: 'No semantically similar edges found' 
      };
    }

    // Check for exact duplicate
    const exactDupe = conflicts.find(c => 
      c.edge.relationshipType === newRelation.relationshipType &&
      c.similarity > 0.95
    );

    if (exactDupe) {
      return {
        action: 'reject_new',
        reason: 'Duplicate edge already exists',
      };
    }

    // Use LLM for complex conflict resolution
    if (this.config.llmResolution && this.client) {
      return await this.resolveWithLLM(newRelation, conflicts);
    }

    // Heuristic resolution
    return this.heuristicResolve(newRelation, conflicts);
  }

  /**
   * Find conflicting edges via semantic similarity
   */
  private async findConflicts(
    newRelation: ExtractedRelation,
    existingEdges: KGEdge[]
  ): Promise<ConflictCandidate[]> {
    const newText = this.relationToText(newRelation);
    const newEmbedding = await this.embeddings.embed(newText);

    const candidates: ConflictCandidate[] = [];

    for (const edge of existingEdges) {
      if (!edge.embedding) {
        // Generate embedding if missing
        if (edge.content) {
          const edgeEmbedding = await this.embeddings.embed(edge.content);
          this.edgeRepo.setEmbedding(edge.id!, edgeEmbedding, this.embeddings.dimensions.toString());
          edge.embedding = edgeEmbedding;
        } else {
          continue;
        }
      }

      const similarity = this.cosineSimilarity(newEmbedding, edge.embedding);

      if (similarity >= this.config.similarityThreshold) {
        candidates.push({ edge, similarity });
      }
    }

    return candidates.sort((a, b) => b.similarity - a.similarity);
  }

  /**
   * Resolve conflict using LLM
   */
  private async resolveWithLLM(
    newRelation: ExtractedRelation,
    conflicts: ConflictCandidate[]
  ): Promise<EdgeConflictResult> {
    if (!this.client) {
      throw new Error('LLM client not initialized');
    }

    const response = await this.client.messages.create({
      model: this.config.model,
      max_tokens: 1024,
      messages: [{
        role: 'user',
        content: this.buildConflictPrompt(newRelation, conflicts),
      }],
    });

    const content = response.content[0];
    if (content.type !== 'text') {
      return { action: 'coexist', reason: 'LLM response parsing failed' };
    }

    return this.parseConflictResponse(content.text, conflicts);
  }

  /**
   * Heuristic conflict resolution (no LLM)
   */
  private heuristicResolve(
    newRelation: ExtractedRelation,
    conflicts: ConflictCandidate[]
  ): EdgeConflictResult {
    const topConflict = conflicts[0];

    // Same relationship type with high similarity = potential update
    if (topConflict.edge.relationshipType === newRelation.relationshipType) {
      if (topConflict.similarity > 0.9) {
        return {
          action: 'reject_new',
          reason: 'Very similar edge with same relationship exists',
        };
      }

      // Might be temporal update
      return {
        action: 'invalidate_existing',
        invalidatedEdgeIds: [topConflict.edge.id!],
        reason: 'New information supersedes existing edge',
      };
    }

    // Different relationship types can coexist
    return {
      action: 'coexist',
      reason: 'Different relationship types between same entities',
    };
  }

  /**
   * Build LLM conflict resolution prompt
   */
  private buildConflictPrompt(
    newRelation: ExtractedRelation,
    conflicts: ConflictCandidate[]
  ): string {
    return `Determine how to handle a potentially conflicting fact.

## NEW Fact
- From: ${newRelation.sourceEntity}
- To: ${newRelation.targetEntity}
- Relationship: ${newRelation.relationshipType}
- Content: ${newRelation.content || 'N/A'}

## EXISTING Facts (potentially conflicting)
${conflicts.map((c, i) => `
### Existing Fact ${i + 1} (similarity: ${c.similarity.toFixed(3)})
- Relationship: ${c.edge.relationshipType}
- Content: ${c.edge.content || 'N/A'}
- Created: ${c.edge.tCreated.toISOString()}
- Valid from: ${c.edge.tValid?.toISOString() || 'N/A'}
`).join('\n')}

## Instructions
Determine the appropriate action:
- **invalidate_existing**: New fact supersedes/contradicts existing facts (provide indices to invalidate)
- **reject_new**: New fact is duplicate or outdated information
- **coexist**: Facts can both be true (different aspects, complementary info)
- **merge**: Facts should be combined into one

Consider:
- Temporal overlap (can both be true at different times?)
- Semantic contradiction vs complementary information
- Whether new fact is an update to existing information

## Response Format
Respond with valid JSON only:
{
  "action": "invalidate_existing" | "reject_new" | "coexist" | "merge",
  "invalidatedIndices": [0-based indices] (if invalidate_existing),
  "reason": "brief explanation"
}`;
  }

  /**
   * Parse LLM conflict response
   */
  private parseConflictResponse(
    text: string,
    conflicts: ConflictCandidate[]
  ): EdgeConflictResult {
    try {
      const jsonMatch = text.match(/```json\s*([\s\S]*?)```/) || 
                        text.match(/```\s*([\s\S]*?)```/) ||
                        [null, text];
      const jsonStr = jsonMatch[1]?.trim() || text.trim();
      
      const data = JSON.parse(jsonStr);
      
      const result: EdgeConflictResult = {
        action: this.validateAction(data.action),
        reason: data.reason || 'LLM decision',
      };

      if (result.action === 'invalidate_existing' && Array.isArray(data.invalidatedIndices)) {
        result.invalidatedEdgeIds = data.invalidatedIndices
          .filter((i: number) => i >= 0 && i < conflicts.length)
          .map((i: number) => conflicts[i].edge.id!);
      }

      return result;
    } catch (error) {
      this.log.error({ error }, 'Failed to parse conflict response');
      return { action: 'coexist', reason: 'Parse error, defaulting to coexist' };
    }
  }

  /**
   * Convert relation to text for embedding
   */
  private relationToText(relation: ExtractedRelation): string {
    return [
      relation.sourceEntity,
      relation.relationshipType,
      relation.targetEntity,
      relation.content,
    ].filter(Boolean).join(' ');
  }

  /**
   * Calculate cosine similarity
   */
  private cosineSimilarity(a: Float32Array, b: Float32Array): number {
    if (a.length !== b.length) return 0;
    
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    
    for (let i = 0; i < a.length; i++) {
      dotProduct += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    
    const magnitude = Math.sqrt(normA) * Math.sqrt(normB);
    return magnitude > 0 ? dotProduct / magnitude : 0;
  }

  /**
   * Validate action type
   */
  private validateAction(action: unknown): EdgeConflictResult['action'] {
    const a = String(action);
    const valid = ['invalidate_existing', 'reject_new', 'coexist', 'merge'];
    return valid.includes(a) ? (a as EdgeConflictResult['action']) : 'coexist';
  }
}

/**
 * Apply conflict resolution result
 */
export function applyConflictResult(
  edgeRepo: EdgeRepository,
  result: EdgeConflictResult
): void {
  if (result.action === 'invalidate_existing' && result.invalidatedEdgeIds) {
    for (const edgeId of result.invalidatedEdgeIds) {
      edgeRepo.invalidate(edgeId, result.reason);
    }
  }
}
