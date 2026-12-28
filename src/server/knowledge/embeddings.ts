import { config } from '../config';
import { EMBEDDING_DIM } from '../db/schema';
import { tokenize } from './text';

export interface EmbeddingProvider {
  /** Stored with every chunk; retrieval only compares vectors made by the same model. */
  readonly id: string;
  readonly semantic: boolean;
  /** Lowest cosine similarity at which a passage counts as support for an answer. Differs a lot between models. */
  readonly minScore: number;
  /** Some models are trained with different instructions for stored passages and for questions. */
  embed(texts: string[], kind?: 'document' | 'query'): Promise<number[][]>;
}

function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Deterministic, dependency-free "embedding": signed feature hashing of words and word pairs.
 * Cosine similarity between two of these vectors measures shared vocabulary. It is NOT a semantic
 * model — "car" and "vehicle" do not match — but it is free, offline, reproducible in tests and
 * exercises the same pgvector storage and retrieval path a real model uses.
 */
export function hashEmbedding(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIM).fill(0);
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  const add = (feature: string, weight: number) => counts.set(feature, (counts.get(feature) ?? 0) + weight);
  tokens.forEach((token, i) => {
    add(`u:${token}`, 1);
    if (i > 0) add(`b:${tokens[i - 1]}_${token}`, 0.5);
  });
  for (const [feature, count] of counts) {
    const hash = fnv1a(feature);
    const sign = (hash & 0x80000000) === 0 ? 1 : -1;
    vector[hash % EMBEDDING_DIM] += sign * (1 + Math.log(count));
  }
  const norm = Math.hypot(...vector);
  return norm === 0 ? vector : vector.map((value) => value / norm);
}

export const offlineEmbeddings: EmbeddingProvider = {
  id: 'offline-hash-v1',
  semantic: false,
  minScore: 0.12,
  async embed(texts) {
    return texts.map(hashEmbedding);
  },
};

/**
 * What is known about specific embedding models. `minScore` was measured with short passages against
 * questions that do and do not have an answer; similarity scales differ a lot from model to model, so
 * one fixed number cannot serve all of them. Unknown models get a middle value — check retrieval
 * quality with `scripts/eval-model.mjs` and set EMBEDDINGS_MIN_SCORE if needed.
 */
const MODEL_PROFILES: Array<{ match: RegExp; documentPrefix: string; queryPrefix: string; minScore: number }> = [
  // Multilingual (handles Urdu script). Unrelated text scores below about 0.30.
  { match: /^nomic-embed-text-v2/, documentPrefix: 'search_document: ', queryPrefix: 'search_query: ', minScore: 0.32 },
  // English only. Scores are compressed: unrelated text still reaches about 0.55.
  { match: /^nomic-embed-text/, documentPrefix: 'search_document: ', queryPrefix: 'search_query: ', minScore: 0.6 },
];
const UNKNOWN_MODEL = { documentPrefix: '', queryPrefix: '', minScore: 0.5 };

export const embeddingProfile = (model: string) => MODEL_PROFILES.find((profile) => profile.match.test(model)) ?? UNKNOWN_MODEL;

/** Local Ollama embedding model (for example nomic-embed-text-v2-moe, 768 dimensions). Self-hosted, no API fee. */
export function ollamaEmbeddings(baseUrl: string, model: string): EmbeddingProvider {
  const profile = embeddingProfile(model);
  return {
    id: `ollama:${model}`,
    semantic: true,
    minScore: config.embeddingsMinScore ?? profile.minScore,
    async embed(texts, kind = 'document') {
      const prefix = kind === 'query' ? profile.queryPrefix : profile.documentPrefix;
      const response = await fetch(new URL('/api/embed', baseUrl), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: texts.map((text) => prefix + text) }),
        signal: AbortSignal.timeout(config.ollamaTimeoutMs),
      });
      if (!response.ok) throw new Error(`Ollama embeddings request failed (${response.status})`);
      const data = (await response.json()) as { embeddings?: number[][] };
      const vectors = data.embeddings ?? [];
      if (vectors.length !== texts.length) throw new Error('Ollama returned an unexpected number of embeddings');
      for (const vector of vectors) {
        if (vector.length !== EMBEDDING_DIM) {
          throw new Error(
            `Embedding model "${model}" returns ${vector.length} dimensions; this database stores ${EMBEDDING_DIM}. Use a ${EMBEDDING_DIM}-dimension model such as nomic-embed-text-v2-moe.`,
          );
        }
      }
      return vectors;
    },
  };
}

export function getEmbeddingProvider(): EmbeddingProvider {
  return config.embeddingsProvider === 'ollama' ? ollamaEmbeddings(config.ollamaUrl, config.ollamaEmbedModel) : offlineEmbeddings;
}

export const toVectorLiteral = (vector: number[]) => `[${vector.join(',')}]`;
