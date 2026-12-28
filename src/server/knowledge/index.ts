import { createHash } from 'node:crypto';
import { and, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm';
import { audit } from '../audit';
import { getDb, schema } from '../db/client';
import { config } from '../config';
import { conflict, notFound } from '../errors';
import { enqueue, registerJobHandler } from '../queue';
import { chunkText } from './chunk';
import { getEmbeddingProvider, toVectorLiteral } from './embeddings';
import { looksLikeInjection, tokenize } from './text';

const { knowledgeSources, knowledgeChunks } = schema;

export const MAX_SOURCE_CHARS = 200_000;
/** Sources not updated for this long are shown with a "review" warning. */
export const STALE_AFTER_DAYS = 90;

const summaryColumns = {
  id: knowledgeSources.id,
  title: knowledgeSources.title,
  kind: knowledgeSources.kind,
  origin: knowledgeSources.origin,
  visibility: knowledgeSources.visibility,
  status: knowledgeSources.status,
  version: knowledgeSources.version,
  chunkCount: knowledgeSources.chunkCount,
  flaggedChunks: knowledgeSources.flaggedChunks,
  embeddingModel: knowledgeSources.embeddingModel,
  error: knowledgeSources.error,
  chars: sql<number>`length(${knowledgeSources.content})`,
  createdAt: knowledgeSources.createdAt,
  updatedAt: knowledgeSources.updatedAt,
};

export async function listSources(orgId: string) {
  const rows = await getDb().select(summaryColumns).from(knowledgeSources).where(eq(knowledgeSources.orgId, orgId)).orderBy(desc(knowledgeSources.createdAt));
  return rows.map((row) => ({ ...row, chars: Number(row.chars) }));
}

export async function getSource(orgId: string, sourceId: string) {
  const [row] = await getDb()
    .select()
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)))
    .limit(1);
  if (!row) throw notFound('Knowledge source not found');
  return row;
}

const hash = (content: string) => createHash('sha256').update(content).digest('hex');

export async function createSource(
  orgId: string,
  userId: string,
  input: { title: string; content: string; kind: 'text' | 'file' | 'web'; visibility: 'internal' | 'public'; origin?: string },
) {
  const contentHash = hash(input.content);
  const [duplicate] = await getDb()
    .select({ title: knowledgeSources.title })
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.contentHash, contentHash)))
    .limit(1);
  if (duplicate) throw conflict(`This exact content is already in the knowledge base as "${duplicate.title}".`, 'duplicate_source');

  const [source] = await getDb()
    .insert(knowledgeSources)
    .values({ orgId, title: input.title, content: input.content, kind: input.kind, visibility: input.visibility, origin: (input.origin ?? '').slice(0, 500), contentHash, createdBy: userId })
    .returning();
  await audit(orgId, { type: 'user', userId }, 'knowledge.created', { type: 'knowledge_source', id: source.id, summary: source.title });
  await enqueue('knowledge.ingest', { orgId, sourceId: source.id }, `ingest:${source.id}:v${source.version}`);
  return getSourceSummary(orgId, source.id);
}

export async function updateSource(
  orgId: string,
  userId: string,
  sourceId: string,
  patch: { title?: string; content?: string; visibility?: 'internal' | 'public' },
) {
  const source = await getSource(orgId, sourceId);
  const contentChanged = patch.content !== undefined && hash(patch.content) !== source.contentHash;
  const titleChanged = patch.title !== undefined && patch.title !== source.title;
  const [updated] = await getDb()
    .update(knowledgeSources)
    .set({
      title: patch.title ?? source.title,
      visibility: patch.visibility ?? source.visibility,
      ...(contentChanged ? { content: patch.content!, contentHash: hash(patch.content!), version: source.version + 1, status: 'pending', error: null } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)))
    .returning();
  await audit(orgId, { type: 'user', userId }, 'knowledge.updated', { type: 'knowledge_source', id: sourceId, summary: updated.title });
  if (contentChanged || titleChanged) {
    await enqueue('knowledge.ingest', { orgId, sourceId }, `ingest:${sourceId}:v${updated.version}:${Date.now()}`);
  }
  return getSourceSummary(orgId, sourceId);
}

export async function reindexSource(orgId: string, userId: string, sourceId: string) {
  const source = await getSource(orgId, sourceId);
  await getDb()
    .update(knowledgeSources)
    .set({ status: 'pending', error: null })
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)));
  await audit(orgId, { type: 'user', userId }, 'knowledge.reindexed', { type: 'knowledge_source', id: sourceId, summary: source.title });
  await enqueue('knowledge.ingest', { orgId, sourceId }, `ingest:${sourceId}:v${source.version}:${Date.now()}`);
  return getSourceSummary(orgId, sourceId);
}

export async function deleteSource(orgId: string, userId: string, sourceId: string) {
  const source = await getSource(orgId, sourceId);
  // Chunks (and their embeddings) are removed by the composite foreign key's ON DELETE CASCADE.
  await getDb().delete(knowledgeSources).where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)));
  await audit(orgId, { type: 'user', userId }, 'knowledge.deleted', { type: 'knowledge_source', id: sourceId, summary: source.title });
}

async function getSourceSummary(orgId: string, sourceId: string) {
  const [row] = await getDb()
    .select(summaryColumns)
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)))
    .limit(1);
  if (!row) throw notFound('Knowledge source not found');
  return { ...row, chars: Number(row.chars) };
}

/**
 * Ingestion job: chunk → embed → replace the source's chunks in one transaction.
 * Safe to retry: it always rebuilds from the stored content, and it discards its result if the
 * source was edited (version changed) while it was working.
 */
export async function ingestSource(orgId: string, sourceId: string) {
  const db = getDb();
  const [source] = await db
    .update(knowledgeSources)
    .set({ status: 'processing', error: null })
    .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)))
    .returning();
  if (!source) return; // deleted before the job ran

  try {
    const provider = getEmbeddingProvider();
    const chunks = chunkText(source.content).filter((chunk) => tokenize(chunk).length > 0);
    if (!chunks.length) throw new Error('No readable text was found in this source.');
    const vectors: number[][] = [];
    // Word-overlap vectors include the title, so a question that names the document still finds it.
    // A semantic model gets the passage alone: a title repeated on every short passage would drown it out.
    const inputs = provider.semantic ? chunks : chunks.map((chunk) => `${source.title}\n${chunk}`);
    for (let i = 0; i < inputs.length; i += 32) vectors.push(...(await provider.embed(inputs.slice(i, i + 32), 'document')));
    const flags = chunks.map(looksLikeInjection);

    await db.transaction(async (tx) => {
      const [fresh] = await tx
        .select({ version: knowledgeSources.version })
        .from(knowledgeSources)
        .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)))
        .for('update');
      if (!fresh || fresh.version !== source.version) return; // superseded by a newer edit; its own job will index it
      await tx.delete(knowledgeChunks).where(and(eq(knowledgeChunks.orgId, orgId), eq(knowledgeChunks.sourceId, sourceId)));
      await tx.insert(knowledgeChunks).values(
        chunks.map((content, ordinal) => ({
          orgId,
          sourceId,
          sourceVersion: source.version,
          ordinal,
          content,
          flagged: flags[ordinal],
          embeddingModel: provider.id,
          embedding: vectors[ordinal],
        })),
      );
      await tx
        .update(knowledgeSources)
        .set({ status: 'ready', chunkCount: chunks.length, flaggedChunks: flags.filter(Boolean).length, embeddingModel: provider.id, error: null })
        .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)));
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Ingestion failed';
    await db
      .update(knowledgeSources)
      .set({ status: 'failed', error: message.slice(0, 500) })
      .where(and(eq(knowledgeSources.orgId, orgId), eq(knowledgeSources.id, sourceId)));
    throw error;
  }
}

registerJobHandler('knowledge.ingest', async ({ orgId, sourceId }) => {
  try {
    await ingestSource(orgId, sourceId);
  } catch (error) {
    // The failure is already recorded on the source for the user to see. Re-throw so a real queue retries.
    if (config.queueMode === 'bullmq') throw error;
  }
});

export type RetrievedChunk = {
  chunkId: string;
  sourceId: string;
  title: string;
  ordinal: number;
  content: string;
  score: number;
  flagged: boolean;
};

/** A hit is kept only if it scores within this distance of the best hit, so one strong match is not padded with weak ones. */
const MARGIN = 0.15;
/** How many passages before and after a hit are given to the answer as context. */
const CONTEXT = 3;
/** Upper bound for one passage handed to the answer. */
const PASSAGE_CHARS = 1400;

/**
 * Tenant-scoped retrieval. The organization id is always part of the WHERE clause, the optional
 * scope narrows it to the sources an employee may use, and `publicOnly` restricts a public channel
 * to sources explicitly marked public. Nearest-neighbour search is exact within the tenant.
 *
 * Matching is done on short passages; each hit is then widened with its neighbours from the same
 * source (same visibility, same scope, never a flagged one), and overlapping windows are merged.
 * `query` may hold several phrasings of the same question; the best score per passage counts.
 */
export async function retrieve(
  orgId: string,
  query: string | string[],
  options: { sourceIds?: string[] | null; publicOnly?: boolean; limit?: number } = {},
): Promise<RetrievedChunk[]> {
  const queries = [...new Set((Array.isArray(query) ? query : [query]).map((text) => text.trim()).filter((text) => tokenize(text).length > 0))];
  if (!queries.length) return [];
  if (options.sourceIds && options.sourceIds.length === 0) return [];
  const provider = getEmbeddingProvider();
  const vectors = await provider.embed(queries, 'query');

  const conditions = [
    eq(knowledgeChunks.orgId, orgId),
    eq(knowledgeChunks.embeddingModel, provider.id),
    eq(knowledgeSources.status, 'ready'),
  ];
  if (options.sourceIds) conditions.push(inArray(knowledgeChunks.sourceId, options.sourceIds));
  // Passages that read like instructions to the model are never used to answer.
  conditions.push(eq(knowledgeChunks.flagged, false));
  if (options.publicOnly) conditions.push(eq(knowledgeSources.visibility, 'public'));

  type Hit = { chunkId: string; sourceId: string; title: string; ordinal: number; content: string; score: number };
  const best = new Map<string, Hit>();
  for (let i = 0; i < queries.length; i++) {
    const queryTokens = new Set(tokenize(queries[i]));
    const distance = sql<number>`${knowledgeChunks.embedding} <=> ${toVectorLiteral(vectors[i])}::vector`;
    const rows = await getDb()
      .select({
        chunkId: knowledgeChunks.id,
        sourceId: knowledgeChunks.sourceId,
        title: knowledgeSources.title,
        ordinal: knowledgeChunks.ordinal,
        content: knowledgeChunks.content,
        distance,
      })
      .from(knowledgeChunks)
      .innerJoin(knowledgeSources, and(eq(knowledgeSources.id, knowledgeChunks.sourceId), eq(knowledgeSources.orgId, knowledgeChunks.orgId)))
      .where(and(...conditions))
      .orderBy(distance)
      .limit(12);
    for (const { distance: d, ...row } of rows) {
      const score = Math.round((1 - Number(d)) * 1000) / 1000;
      if (score < provider.minScore) continue;
      // Hash vectors can collide; with the lexical provider also require a real shared word.
      if (!provider.semantic && !tokenize(`${row.title} ${row.content}`).some((token) => queryTokens.has(token))) continue;
      const known = best.get(row.chunkId);
      if (!known || known.score < score) best.set(row.chunkId, { ...row, score });
    }
  }

  const ranked = [...best.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) return [];
  const hits = ranked.filter((hit) => hit.score >= ranked[0].score - MARGIN).slice(0, 6);

  // Widen every hit with its neighbours, then merge windows of the same source that touch or overlap.
  const windows: Array<{ hit: Hit; from: number; to: number }> = [];
  for (const hit of hits) {
    const touching = windows.find((window) => window.hit.sourceId === hit.sourceId && hit.ordinal - CONTEXT <= window.to + 1 && hit.ordinal + CONTEXT >= window.from - 1);
    if (touching) {
      touching.from = Math.min(touching.from, hit.ordinal - CONTEXT);
      touching.to = Math.max(touching.to, hit.ordinal + CONTEXT);
    } else {
      windows.push({ hit, from: hit.ordinal - CONTEXT, to: hit.ordinal + CONTEXT });
    }
  }
  const selected = windows.slice(0, options.limit ?? 4);
  const neighbours = await getDb()
    .select({ sourceId: knowledgeChunks.sourceId, ordinal: knowledgeChunks.ordinal, content: knowledgeChunks.content })
    .from(knowledgeChunks)
    .where(
      and(
        eq(knowledgeChunks.orgId, orgId),
        eq(knowledgeChunks.embeddingModel, provider.id),
        eq(knowledgeChunks.flagged, false),
        or(...selected.map((window) => and(eq(knowledgeChunks.sourceId, window.hit.sourceId), gte(knowledgeChunks.ordinal, window.from), lte(knowledgeChunks.ordinal, window.to)))),
      ),
    )
    .orderBy(knowledgeChunks.sourceId, knowledgeChunks.ordinal);

  return selected.map(({ hit, from, to }) => {
    const parts = neighbours.filter((row) => row.sourceId === hit.sourceId && row.ordinal >= from && row.ordinal <= to);
    // Keep the hit itself and add neighbours outwards until the passage is full.
    const kept = new Set([hit.ordinal]);
    let size = hit.content.length;
    for (let step = 1; step <= CONTEXT; step++) {
      for (const ordinal of [hit.ordinal - step, hit.ordinal + step]) {
        const part = parts.find((row) => row.ordinal === ordinal);
        if (part && size + part.content.length + 1 <= PASSAGE_CHARS) {
          kept.add(ordinal);
          size += part.content.length + 1;
        }
      }
    }
    // A merged window can hold more than one hit; passages of those hits are always kept.
    for (const other of hits) if (other.sourceId === hit.sourceId && other.ordinal >= from && other.ordinal <= to) kept.add(other.ordinal);
    const content = parts
      .filter((row) => kept.has(row.ordinal))
      .map((row) => row.content)
      .join(' ');
    return { chunkId: hit.chunkId, sourceId: hit.sourceId, title: hit.title, ordinal: hit.ordinal, content: content || hit.content, score: hit.score, flagged: false };
  });
}
