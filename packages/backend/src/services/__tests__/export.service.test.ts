import { describe, it, expect, vi, beforeEach } from 'vitest';

const prismaMock = vi.hoisted(() => ({
  lCSession: {
    findUnique: vi.fn(),
  },
}));

vi.mock('../../lib/prisma', () => ({
  prisma: prismaMock,
}));

import { buildReportHTML, exportToDOCX } from '../export.service';
import { extractDocxText } from '../documentExtractor.service';

const mockSession = {
  id: 'sess-export-1',
  referenceNumber: 'LC-2026-EXPORT-01',
  applicantName: 'Meridian <script>alert(1)</script> Trading',
  lcType: 'USANCE',
  status: 'ESCALATED',
  rawText: 'raw',
  officerId: 'rm-1',
  createdAt: new Date('2026-12-30T00:00:00Z'),
  updatedAt: new Date('2026-12-30T00:00:00Z'),
  officer: { name: 'Jane Officer', email: 'jane@bank.com' },
  clauses: [
    {
      id: 'c-1',
      clauseIndex: 1,
      clauseType: 'DOCUMENT_REQUIREMENTS',
      originalText: 'Inspection certificate acceptable to applicant.',
      riskLevel: 'HIGH',
      riskFindings: [{ issue: 'Applicant-controlled approval condition', severity: 'HIGH', explanation: 'Soft clause' }],
      ucpArticles: ['Article 4 – Credits vs. Contracts'],
      bankRulesHit: ['RULE_001'],
      confidenceScore: 0.94,
      isSoftClause: true,
      isEscalated: true,
      escalationNote: 'Needs compliance waiver',
      sessionId: 'sess-export-1',
      createdAt: new Date('2026-12-30T00:00:00Z'),
      officerDecision: {
        id: 'd-1',
        decision: 'ESCALATED',
        finalText: null,
        decisionNote: 'Needs compliance waiver',
        decidedAt: new Date('2026-12-30T00:00:00Z'),
        clauseId: 'c-1',
      },
      alternatives: [],
    },
  ],
};

describe('export.service (enriched PDF HTML & DOCX)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ANTHROPIC_API_KEY;
    process.env.DEMO_MODE = 'true';
    process.env.NODE_ENV = 'test';
  });

  it('includes Executive Summary, Key Risk Findings, Recommended Actions, and Compliance Notes in HTML and escapes XSS', () => {
    const html = buildReportHTML(mockSession as never);

    expect(html).toContain('<h2>Executive Summary</h2>');
    expect(html).toContain('<h2>Key Risk Findings</h2>');
    expect(html).toContain('<h2>Recommended Actions</h2>');
    expect(html).toContain('<h2>Compliance Officer Notes</h2>');
    expect(html).toContain('Applicant-controlled approval condition');
    expect(html).toContain('1 clause(s) are currently escalated');
    // XSS payload must be escaped
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('includes Executive Summary, Key Risk Findings, Recommended Actions, and Compliance Notes in exported DOCX', async () => {
    prismaMock.lCSession.findUnique.mockResolvedValue(mockSession);

    const buffer = await exportToDOCX('sess-export-1');
    const extracted = extractDocxText(buffer);

    expect(extracted).toContain('EXECUTIVE SUMMARY');
    expect(extracted).toContain('KEY RISK FINDINGS');
    expect(extracted).toContain('RECOMMENDED ACTIONS');
    expect(extracted).toContain('COMPLIANCE OFFICER NOTES');
    expect(extracted).toContain('Applicant-controlled approval condition');
    expect(extracted).toContain('1 clause(s) are escalated for compliance review.');
  });
});
