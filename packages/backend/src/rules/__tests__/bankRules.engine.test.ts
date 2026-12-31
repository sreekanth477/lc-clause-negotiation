import { describe, it, expect } from 'vitest';
import { checkBankRules, formatRulesForPrompt, getAllRules } from '../bankRules.engine';

describe('bankRules.engine', () => {
  it('loads all 6 configured bank policy rules', () => {
    const rules = getAllRules();
    expect(rules.length).toBe(6);
    expect(rules.map((r) => r.id)).toEqual([
      'RULE_001',
      'RULE_002',
      'RULE_003',
      'RULE_004',
      'RULE_005',
      'RULE_006',
    ]);
  });

  it('flags soft clauses (RULE_001) and deduplicates multiple pattern hits on the same rule', () => {
    const hits = checkBankRules(
      'Inspection certificate acceptable to applicant and subject to applicant approval.'
    );
    const rule001Hits = hits.filter((h) => h.ruleId === 'RULE_001');
    expect(rule001Hits).toHaveLength(1);
    expect(rule001Hits[0].severity).toBe('HIGH');
  });

  it('flags presentation periods under 21 days (RULE_002) but allows 21 days', () => {
    const shortHits = checkBankRules('Documents must be presented within 7 days after shipment.');
    expect(shortHits.map((h) => h.ruleId)).toContain('RULE_002');

    const okHits = checkBankRules('Documents must be presented within 21 days after shipment.');
    expect(okHits.map((h) => h.ruleId)).not.toContain('RULE_002');
  });

  it('does NOT false-positive RULE_003 on standard Clean on Board Bill of Lading wording', () => {
    const hits = checkBankRules(
      'Full set of Clean on Board Ocean Bills of Lading made out to order of issuing bank.'
    );
    expect(hits).toEqual([]);
  });

  it('still flags ambiguous document qualifiers under RULE_003', () => {
    const hits = checkBankRules('Quality certificate confirming goods are in satisfactory condition.');
    expect(hits.map((h) => h.ruleId)).toContain('RULE_003');
  });

  it('flags evergreen auto-renewal clauses under RULE_004', () => {
    const hits = checkBankRules(
      'This Standby LC shall be automatically renewed for successive one-year periods.'
    );
    expect(hits.map((h) => h.ruleId)).toContain('RULE_004');
  });

  it('flags sanctioned countries (RULE_005) with word boundaries and avoids substring false positives', () => {
    const sanctioned = checkBankRules('Port of loading: Bandar Abbas, Iran.');
    expect(sanctioned.map((h) => h.ruleId)).toContain('RULE_005');

    const cleanWords = checkBankRules(
      'Medical incubator equipment and scuba gear shipped via Miranda Maritime Ltd.'
    );
    expect(cleanWords.map((h) => h.ruleId)).not.toContain('RULE_005');
  });

  it('flags tolerance wording (RULE_006) with word boundaries and avoids substring false positives', () => {
    const tolHits = checkBankRules('Credit amount approximately USD 500,000.00.');
    expect(tolHits.map((h) => h.ruleId)).toContain('RULE_006');

    const noFalsePositive = checkBankRules('Vessel must not take a roundabout route.');
    expect(noFalsePositive.map((h) => h.ruleId)).not.toContain('RULE_006');
  });

  it('formats matched rules cleanly for LLM prompt injection', () => {
    const hits = checkBankRules('Port of discharge: Havana, Cuba.');
    const formatted = formatRulesForPrompt(hits);
    expect(formatted).toHaveLength(1);
    expect(formatted[0]).toContain('RULE_005');
    expect(formatted[0]).toContain('(Severity: HIGH)');
  });
});
