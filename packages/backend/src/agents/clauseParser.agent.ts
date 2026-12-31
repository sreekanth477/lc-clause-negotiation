import Anthropic from '@anthropic-ai/sdk';
import {
  ClauseType,
  ClauseParserInput,
  ClauseParserOutput,
  ClauseParserOutputSchema,
} from '@lc-copilot/shared';
import { prisma } from '../lib/prisma';
import { requireAnalysisConfiguration } from './agentMode';

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `You are a trade finance expert specialising in Letters of Credit under UCP 600. Your task is to segment raw LC text into discrete, typed clauses.

Clause types to detect:
CREDIT_AMOUNT, AVAILABILITY_TERMS, EXPIRY_DATE, SHIPMENT_TERMS, DOCUMENT_REQUIREMENTS, PAYMENT_TERMS, REIMBURSEMENT, CONFIRMATION, SPECIAL_CONDITIONS, GOVERNING_LAW, OTHER

Rules:
- Each clause must be a complete, standalone LC condition
- Do not split a single condition across multiple clauses
- Do not merge distinct conditions into one clause
- Return ONLY valid JSON — no preamble, no markdown

Output JSON schema:
[{ "clauseIndex": number, "clauseType": string, "text": string }]`;

export async function parseLC(input: ClauseParserInput): Promise<ClauseParserOutput> {
  if (requireAnalysisConfiguration()) {
    return parseLCWithLocalRules(input.rawText);
  }

  const startTime = Date.now();

  const userMessage = `Parse the following ${input.lcType} Letter of Credit into typed clauses:\n\n${input.rawText}`;

  let response: Anthropic.Message;
  try {
    response = await anthropic.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 4000,
      temperature: 0.1,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userMessage }],
    });
  } catch (error) {
    const err = error as Error;
    throw new Error(`Claude API call failed in clauseParser: ${err.message}`);
  }

  const latencyMs = Date.now() - startTime;
  const tokensUsed = response.usage.input_tokens + response.usage.output_tokens;

  // Log API usage (best-effort, don't fail on log error)
  try {
    await prisma.apiUsageLog.create({
      data: {
        model: response.model,
        tokensUsed,
        latencyMs,
        endpoint: 'clauseParser',
      },
    });
  } catch {
    console.warn('Failed to log API usage for clauseParser');
  }

  const content = response.content[0];
  if (content.type !== 'text') {
    throw new Error('Unexpected response type from clauseParser agent');
  }

  // Extract JSON from response (handle markdown code fences if present)
  let jsonText = content.text.trim();
  const jsonMatch = jsonText.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (jsonMatch) {
    jsonText = jsonMatch[1].trim();
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (parseError) {
    console.error('clauseParser: Failed to parse JSON response:', jsonText.slice(0, 500));
    throw new Error('clauseParser agent returned invalid JSON');
  }

  const validation = ClauseParserOutputSchema.safeParse(parsed);
  if (!validation.success) {
    console.error('clauseParser: Zod validation failed:', validation.error.issues);
    throw new Error(`clauseParser output validation failed: ${validation.error.message}`);
  }

  return validation.data;
}

function parseLCWithLocalRules(rawText: string): ClauseParserOutput {
  const headings: Array<{ type: ClauseType; pattern: RegExp }> = [
    { type: ClauseType.CREDIT_AMOUNT, pattern: /^(?::32B:|CREDIT AMOUNT|AMOUNT)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.AVAILABILITY_TERMS, pattern: /^(?::41[AD]:|AVAILABILITY(?: TERMS)?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.EXPIRY_DATE, pattern: /^(?::31D:|EXPIRY(?: DATE)?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.SHIPMENT_TERMS, pattern: /^(?::44[CDEF]:|SHIPMENT(?: TERMS)?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.DOCUMENT_REQUIREMENTS, pattern: /^(?::46A:|DOCUMENTS? (?:REQUIRED|REQUIREMENTS))\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.PAYMENT_TERMS, pattern: /^(?::42[CDMP]:|:48:|PAYMENT(?: TERMS)?|PERIOD FOR PRESENTATION)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.REIMBURSEMENT, pattern: /^(?::53[AD]:|:78:|REIMBURSEMENT(?: TERMS)?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.CONFIRMATION, pattern: /^(?::49:|CONFIRMATION(?: INSTRUCTIONS)?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.SPECIAL_CONDITIONS, pattern: /^(?::47A:|ADDITIONAL CONDITIONS?|SPECIAL CONDITIONS?)\s*[:\-]?\s*(.*)$/i },
    { type: ClauseType.GOVERNING_LAW, pattern: /^(?::40E:|GOVERNING LAW|RULES APPLICABLE|APPLICABLE RULES)\s*[:\-]?\s*(.*)$/i },
  ];

  const parsed: ClauseParserOutput = [];
  let current: { type: ClauseType; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const text = current.lines.join('\n').trim();
    if (text) parsed.push({ clauseIndex: parsed.length + 1, clauseType: current.type, text });
    current = null;
  };

  for (const line of rawText.replace(/\r/g, '').split('\n')) {
    const trimmed = line.trim();
    const heading = headings.find(({ pattern }) => pattern.test(trimmed));
    if (heading) {
      flush();
      const match = trimmed.match(heading.pattern)!;
      current = { type: heading.type, lines: match[1]?.trim() ? [match[1].trim()] : [] };
      continue;
    }

    // A non-clause SWIFT tag (e.g. :20:, :40A:, :50:, :59:) or metadata label ends the current field
    if (/^:[0-9]{2}[A-Z]?:/.test(trimmed) || /^[A-Z][A-Z0-9 /()'&.-]{1,48}\s*:/i.test(trimmed)) {
      flush();
      continue;
    }

    if (current && trimmed) current.lines.push(trimmed);
  }
  flush();

  if (parsed.length === 0 && rawText.trim()) {
    parsed.push({ clauseIndex: 1, clauseType: ClauseType.OTHER, text: rawText.trim() });
  }

  return ClauseParserOutputSchema.parse(parsed);
}
