const VECTOR_DIMENSIONS = parseInt(process.env.VECTOR_DIMENSIONS ?? '1536', 10);
const OPENAI_EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL ?? 'text-embedding-3-small';

export class EmbeddingProviderUnconfiguredError extends Error {
  statusCode = 503;
  constructor() {
    super(
      'Embedding provider is not configured. Set OPENAI_API_KEY for pgvector semantic search (or enable DEMO_MODE=true in development).'
    );
    this.name = 'EmbeddingProviderUnconfiguredError';
  }
}

/**
 * Generates an embedding vector for RAG indexing and retrieval.
 * - Uses OpenAI `text-embedding-3-small` whenever OPENAI_API_KEY is set.
 * - Uses a deterministic local vector ONLY in non-production demo/test mode.
 * - Throws EmbeddingProviderUnconfiguredError otherwise (caught by vectorStore to
 *   fall back cleanly to UCP 600 keyword context rather than random vectors).
 */
export async function generateEmbedding(text: string): Promise<number[]> {
  if (process.env.OPENAI_API_KEY) {
    return generateOpenAIEmbedding(text);
  }

  const allowLocalMock =
    process.env.NODE_ENV !== 'production' &&
    (process.env.DEMO_MODE === 'true' || process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development');

  if (allowLocalMock) {
    return generateMockEmbedding(text);
  }

  throw new EmbeddingProviderUnconfiguredError();
}

async function generateOpenAIEmbedding(text: string): Promise<number[]> {
  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      input: text,
      model: OPENAI_EMBEDDING_MODEL,
      dimensions: VECTOR_DIMENSIONS,
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI embedding API error (${response.status}): ${response.statusText}`);
  }

  const data = (await response.json()) as { data?: Array<{ embedding?: number[] }> };
  const embedding = data.data?.[0]?.embedding;
  if (!Array.isArray(embedding) || embedding.length !== VECTOR_DIMENSIONS) {
    throw new Error('OpenAI embedding API returned an unexpected vector payload');
  }
  return embedding;
}

export function generateMockEmbedding(text: string): number[] {
  const seed = hashString(text);
  const vector: number[] = [];
  let state = seed >>> 0;

  for (let i = 0; i < VECTOR_DIMENSIONS; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    vector.push((state / 0xffffffff) * 2 - 1);
  }

  const magnitude = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
  return vector.map((v) => (magnitude > 0 ? v / magnitude : 0));
}

function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = (((hash << 5) + hash) ^ str.charCodeAt(i)) >>> 0;
  }
  return hash;
}
