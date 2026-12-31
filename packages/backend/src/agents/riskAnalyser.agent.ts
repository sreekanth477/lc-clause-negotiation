import Anthropic from '@anthropic-ai/sdk';
import {
  RiskAnalyserInput,
  RiskAnalysisResult,
  RiskAnalysisResultSchema,
  RiskLevel,
} from '@lc-copilot/shared';
import { prisma } from '../lib/prisma';
import { searchSimilarChunks } from '../rag/vectorStore.service';
import { checkBankRules, formatRulesForPrompt } from '../rules/bankRules.engine';
import { requireAnalysisConfiguration } from './agentMode';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function buildSystemPrompt(ucpContext: string[], bankRulesText: string[]): string {
  const ucpSection =
    ucpContext.length > 0
      ? ucpContext.join('\n\n')
      : 'No specific UCP context retrieved. Apply general UCP 600 principles.';

  const rulesSection =
    bankRulesText.length > 0
      ? bankRulesText.join('\n')
      : 'No specific bank rules triggered.';

  return `You are a senior ICC-certified trade finance compliance expert.
Analyse the following LC clause for compliance with UCP 600 and ISBP 821.

RELEVANT UCP 600 / ISBP 821 CONTEXT (retrieved):
${ucpSection}

BANK POLICY RULES TO CHECK:
${rulesSection}

SOFT CLAUSE DETECTION — flag as HIGH RISK + isSoftClause: true if the clause makes payment conditional on:
- Applicant inspection or approval
- Documents solely in applicant's control
- Vague satisfaction clauses ("acceptable to applicant")
- Any condition that can be blocked unilaterally by the applicant

Risk Classification:
HIGH   — Contradicts UCP 600, soft clause, ambiguous doc requirements, unrealistic timelines, evergreen obligations
MEDIUM — Deviates from ICC practice, unusual for commodity/corridor, potential interpretation dispute
LOW    — Non-standard but acceptable, advisory note warranted
COMPLIANT — Fully aligned with UCP 600 and bank policy

Return ONLY valid JSON — no preamble, no markdown fences:
{
  "riskLevel": "HIGH|MEDIUM|LOW|COMPLIANT",
  "isSoftClause": boolean,
  "confidenceScore": 0.0-1.0,
  "findings": [{ "issue": string, "severity": "HIGH|MEDIUM|LOW", "explanation": string }],
  "ucpArticles": ["Article 14 - Standard for Examination", ...],
  "bankRulesHit": ["RULE_ID_01", ...]
}`;
}

export async function analyseClause(input: RiskAnalyserInput): Promise<RiskAnalysisResult> {
  if (requireAnalysisConfiguration()) {
    return analyseWithLocalRules(input.clause.clauseType, input.clause.text);
  }

  const startTime = Date.now();

  // Step 1: Retrieve semantically similar UCP/ISBP context
  let ucpContext: string[] = [];
  try {
    ucpContext = await searchSimilarChunks(input.clause.text, 5);
  } catch {
    console.warn('riskAnalyser: Vector search failed, proceeding without RAG context');
  }

  // Step 2: Run bank rules engine
  const ruleHits = checkBankRules(input.clause.text);
  const bankRulesText = formatRulesForPrompt(ruleHits);

  const systemPrompt = buildSystemPrompt(ucpContext, bankRulesText);
  const userMessage = `Analyse this ${input.clause.clauseType} clause:\n\n"${input.clause.text}"`;

  let response: Anthropic.Message;
  try {
    response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 2000,
      temperature: 0.2,
      system: systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    });
  } catch (error) {
    const err = error as Error;
    throw new Error(`Claude API call failed in riskAnalyser: ${err.message}`);
  }

  const latencyMs = Date.now() - startTime;
  const tokensUsed = response.usage.input_tokens + response.usage.output_tokens;

  try {
    await prisma.apiUsageLog.create({
      data: {
        model: response.model,
        tokensUsed,
        latencyMs,
        clauseId: input.clause.id,
        endpoint: 'riskAnalyser',
      },
    });
  } catch {
    console.warn('Failed to log API usage for riskAnalyser');
  }

  const content = response.content[0];
  if (content.type !== 'text') {
    throw new Error('Unexpected response type from riskAnalyser agent');
  }

  let jsonText = content.text.trim();
  const jsonMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) {
    jsonText = jsonMatch[1].trim();
  }

  // Find JSON object in response
  const objMatch = jsonText.match(/\{[\s\S]*\}/);
  if (objMatch) {
    jsonText = objMatch[0];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    console.error('riskAnalyser: Failed to parse JSON response:', jsonText.slice(0, 500));
    // Return a safe fallback
    return {
      riskLevel: RiskLevel.MEDIUM,
      isSoftClause: false,
      confidenceScore: 0.5,
      findings: [
        {
          issue: 'Analysis unavailable',
          severity: 'MEDIUM',
          explanation: 'AI analysis could not be completed. Manual review required.',
        },
      ],
      ucpArticles: [],
      bankRulesHit: ruleHits.map((h) => h.ruleId),
    };
  }

  const validation = RiskAnalysisResultSchema.safeParse(parsed);
  if (!validation.success) {
    console.error('riskAnalyser: Zod validation failed:', validation.error.issues);
    throw new Error(`riskAnalyser output validation failed: ${validation.error.message}`);
  }

  const result = validation.data;

  // Add REVIEW_RECOMMENDED flag if confidence is low
  if (result.confidenceScore < 0.7) {
    result.findings.unshift({
      issue: 'REVIEW_RECOMMENDED',
      severity: 'MEDIUM',
      explanation: `AI confidence score is ${(result.confidenceScore * 100).toFixed(0)}% — manual review recommended before proceeding.`,
    });
  }

  // Merge any bank rule hits not already captured by Claude
  for (const hit of ruleHits) {
    if (!result.bankRulesHit.includes(hit.ruleId)) {
      result.bankRulesHit.push(hit.ruleId);
    }
  }

  return result;
}

function analyseWithLocalRules(clauseType: string, text: string): RiskAnalysisResult {
  const ruleHits = checkBankRules(text);
  const lowerText = text.toLowerCase();
  const evergreen = ruleHits.some((hit) => hit.ruleId === 'RULE_004') ||
    /automatically (?:extend(?:s|ed)?|renew(?:s|ed)?)|deemed renewed|evergreen|auto[- ]renewal/.test(lowerText);
  const shortPresentation = ruleHits.some((hit) => hit.ruleId === 'RULE_002') ||
    /within\s+(?:[1-9]|1\d|20)\s+(?:calendar\s+)?days?/.test(lowerText);
  const softClause = ruleHits.some((hit) => hit.ruleId === 'RULE_001') ||
    /(?:acceptable to|subject to approval by|at the sole discretion of)\s+(?:the )?applicant|buyer'?s approval/.test(lowerText);
  const sanctionsHit = ruleHits.find((hit) => hit.ruleId === 'RULE_005');
  const otherHighRules = ruleHits.filter(
    (hit) => hit.severity === 'HIGH' && !['RULE_001', 'RULE_002', 'RULE_004', 'RULE_005'].includes(hit.ruleId)
  );
  const tolerance = /\b(?:approximately|about|tolerance)\b/.test(lowerText);
  const vagueDocument = clauseType === 'DOCUMENT_REQUIREMENTS' &&
    /satisfactory|acceptable|to the satisfaction of|in good order/.test(lowerText);

  const highRisk = softClause || evergreen || shortPresentation || Boolean(sanctionsHit) || otherHighRules.length > 0;
  const mediumRisk = !highRisk && (tolerance || vagueDocument || ruleHits.some((hit) => hit.severity === 'MEDIUM'));
  const riskLevel = highRisk ? RiskLevel.HIGH : mediumRisk ? RiskLevel.MEDIUM : RiskLevel.COMPLIANT;
  const findings: RiskAnalysisResult['findings'] = [];

  if (softClause) findings.push({
    issue: 'Applicant-controlled approval condition',
    severity: 'HIGH',
    explanation: 'The wording appears to make document acceptance depend on applicant or buyer approval. This local demo rule flags it for manual review.',
  });
  if (sanctionsHit) findings.push({
    issue: 'Sanctioned jurisdiction reference detected',
    severity: 'HIGH',
    explanation: `${sanctionsHit.description} Matched policy rule ${sanctionsHit.ruleId}; mandatory trade compliance review required.`,
  });
  for (const hit of otherHighRules) {
    findings.push({
      issue: hit.ruleName,
      severity: 'HIGH',
      explanation: hit.description,
    });
  }
  if (evergreen) findings.push({
    issue: 'Automatic renewal wording detected',
    severity: 'HIGH',
    explanation: 'Automatic extension or renewal wording may create an open-ended obligation. Confirm that any renewal terms have explicit bank approval.',
  });
  if (shortPresentation) findings.push({
    issue: 'Short presentation period detected',
    severity: 'HIGH',
    explanation: 'The text specifies fewer than 21 days. Review the presentation period against the applicable UCP 600 terms.',
  });
  if (tolerance) findings.push({
    issue: 'Approximate amount or quantity wording',
    severity: 'MEDIUM',
    explanation: 'Words such as “approximately” can invoke tolerance rules. State the permitted tolerance explicitly.',
  });
  if (vagueDocument) findings.push({
    issue: 'Subjective document standard',
    severity: 'MEDIUM',
    explanation: 'Terms such as “satisfactory” or “acceptable” may be difficult to verify from the face of documents.',
  });

  const ucpArticles = new Set<string>();
  if (softClause) {
    ucpArticles.add('Article 4 – Credits vs. Contracts');
    ucpArticles.add('Article 5 – Documents vs. Goods, Services or Performance');
  }
  if (shortPresentation) ucpArticles.add('Article 14 – Standard for Examination of Documents');
  if (tolerance) ucpArticles.add('Article 30 – Tolerance in Credit Amount, Quantity and Unit Prices');
  if (evergreen) ucpArticles.add('Article 29 – Extension of Expiry Date or Last Day for Presentation');

  return RiskAnalysisResultSchema.parse({
    riskLevel,
    isSoftClause: softClause,
    confidenceScore: 0.68,
    findings,
    ucpArticles: [...ucpArticles],
    bankRulesHit: ruleHits.map((hit) => hit.ruleId),
  });
}
