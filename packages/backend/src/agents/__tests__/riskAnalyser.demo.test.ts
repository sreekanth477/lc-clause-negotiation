import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ClauseType, RiskLevel } from '@lc-copilot/shared';
import { analyseClause } from '../riskAnalyser.agent';

const makeInput = (clauseType: ClauseType, text: string) => ({
  clause: {
    id: 'clause-1',
    sessionId: 'session-1',
    clauseIndex: 1,
    clauseType,
    text,
  },
  ucpContext: [],
  bankRules: [],
});

describe('riskAnalyser.agent (local demo rules mode)', () => {
  const prevEnv = {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    DEMO_MODE: process.env.DEMO_MODE,
    NODE_ENV: process.env.NODE_ENV,
  };

  beforeEach(() => {
    delete process.env.ANTHROPIC_API_KEY;
    process.env.DEMO_MODE = 'true';
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    process.env.ANTHROPIC_API_KEY = prevEnv.ANTHROPIC_API_KEY;
    process.env.DEMO_MODE = prevEnv.DEMO_MODE;
    process.env.NODE_ENV = prevEnv.NODE_ENV;
  });

  it('flags soft clauses as HIGH with isSoftClause=true and UCP Arts. 4 & 5', async () => {
    const res = await analyseClause(
      makeInput(
        ClauseType.DOCUMENT_REQUIREMENTS,
        'Inspection certificate acceptable to applicant confirming goods quality.'
      )
    );
    expect(res.riskLevel).toBe(RiskLevel.HIGH);
    expect(res.isSoftClause).toBe(true);
    expect(res.bankRulesHit).toContain('RULE_001');
    expect(res.ucpArticles.some((a) => a.includes('Article 4'))).toBe(true);
    expect(res.ucpArticles.some((a) => a.includes('Article 5'))).toBe(true);
  });

  it('flags RULE_005 sanctioned jurisdictions as HIGH risk in demo mode', async () => {
    const res = await analyseClause(
      makeInput(ClauseType.SHIPMENT_TERMS, 'Port of loading: Bandar Abbas, Iran.')
    );
    expect(res.riskLevel).toBe(RiskLevel.HIGH);
    expect(res.bankRulesHit).toContain('RULE_005');
    expect(res.findings.some((f) => f.issue === 'Sanctioned jurisdiction reference detected')).toBe(true);
  });

  it('flags evergreen auto-renewal clauses as HIGH risk with UCP Art. 29', async () => {
    const res = await analyseClause(
      makeInput(
        ClauseType.SPECIAL_CONDITIONS,
        'This credit automatically renews for one-year periods unless notified.'
      )
    );
    expect(res.riskLevel).toBe(RiskLevel.HIGH);
    expect(res.bankRulesHit).toContain('RULE_004');
    expect(res.ucpArticles.some((a) => a.includes('Article 29'))).toBe(true);
  });

  it('flags presentation periods under 21 days as HIGH risk with UCP Art. 14', async () => {
    const res = await analyseClause(
      makeInput(ClauseType.PAYMENT_TERMS, 'Documents must be presented within 10 days after shipment.')
    );
    expect(res.riskLevel).toBe(RiskLevel.HIGH);
    expect(res.bankRulesHit).toContain('RULE_002');
    expect(res.ucpArticles.some((a) => a.includes('Article 14'))).toBe(true);
  });

  it('flags tolerance wording as MEDIUM risk with UCP Art. 30', async () => {
    const res = await analyseClause(
      makeInput(ClauseType.CREDIT_AMOUNT, 'USD 1,000,000.00 approximately.')
    );
    expect(res.riskLevel).toBe(RiskLevel.MEDIUM);
    expect(res.bankRulesHit).toContain('RULE_006');
    expect(res.ucpArticles.some((a) => a.includes('Article 30'))).toBe(true);
  });

  it('classifies standard Clean on Board Bill of Lading wording as COMPLIANT', async () => {
    const res = await analyseClause(
      makeInput(
        ClauseType.DOCUMENT_REQUIREMENTS,
        'Full set of Clean on Board Ocean Bills of Lading consigned to issuing bank.'
      )
    );
    expect(res.riskLevel).toBe(RiskLevel.COMPLIANT);
    expect(res.isSoftClause).toBe(false);
    expect(res.findings).toEqual([]);
    expect(res.bankRulesHit).toEqual([]);
  });

  it('throws 503 when neither ANTHROPIC_API_KEY nor DEMO_MODE is configured', async () => {
    process.env.DEMO_MODE = 'false';
    await expect(
      analyseClause(makeInput(ClauseType.EXPIRY_DATE, '31 December 2026 at issuing bank counters.'))
    ).rejects.toMatchObject({ statusCode: 503 });
  });
});
