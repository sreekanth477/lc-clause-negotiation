import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  generateEmbedding,
  generateMockEmbedding,
  EmbeddingProviderUnconfiguredError,
} from '../embeddings.service';

describe('embeddings.service', () => {
  const prevEnv = {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    DEMO_MODE: process.env.DEMO_MODE,
    NODE_ENV: process.env.NODE_ENV,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    delete process.env.OPENAI_API_KEY;
    process.env.DEMO_MODE = 'true';
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    process.env.OPENAI_API_KEY = prevEnv.OPENAI_API_KEY;
    process.env.DEMO_MODE = prevEnv.DEMO_MODE;
    process.env.NODE_ENV = prevEnv.NODE_ENV;
  });

  it('produces deterministic, unit-normalized 1536-dim mock vectors with balanced sign distribution', () => {
    const v1 = generateMockEmbedding('UCP 600 Article 14 Standard for Examination');
    const v2 = generateMockEmbedding('UCP 600 Article 14 Standard for Examination');
    expect(v1).toHaveLength(1536);
    expect(v1).toEqual(v2);

    const norm = Math.sqrt(v1.reduce((acc, x) => acc + x * x, 0));
    expect(norm).toBeCloseTo(1, 5);

    const positives = v1.filter((x) => x > 0).length;
    const negatives = v1.filter((x) => x < 0).length;
    expect(positives).toBeGreaterThan(500);
    expect(negatives).toBeGreaterThan(500);
  });

  it('delegates to OpenAI text-embedding-3-small when OPENAI_API_KEY is configured', async () => {
    process.env.OPENAI_API_KEY = 'sk-test-key';
    const fakeVector = new Array(1536).fill(0.025);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ embedding: fakeVector }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const vec = await generateEmbedding('Article 4 Credits vs Contracts');
    expect(vec).toEqual(fakeVector);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.openai.com/v1/embeddings',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('text-embedding-3-small'),
      })
    );
  });

  it('throws EmbeddingProviderUnconfiguredError in production when OPENAI_API_KEY is missing', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DEMO_MODE = 'false';

    await expect(generateEmbedding('Article 14')).rejects.toBeInstanceOf(
      EmbeddingProviderUnconfiguredError
    );
  });
});
