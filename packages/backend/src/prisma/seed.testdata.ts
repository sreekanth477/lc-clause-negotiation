import {
  PrismaClient,
  ClauseType,
  FeedbackRating,
  LCType,
  RiskLevel,
  SessionStatus,
  DecisionType,
} from '@prisma/client';

const prisma = new PrismaClient();

type FixtureClause = {
  clauseIndex: number;
  clauseType: ClauseType;
  originalText: string;
  riskLevel: RiskLevel;
  isSoftClause?: boolean;
  confidenceScore: number;
  riskFindings: Array<{ issue: string; severity: 'HIGH' | 'MEDIUM' | 'LOW'; explanation: string }>;
  ucpArticles: string[];
  bankRulesHit: string[];
  escalationNote?: string;
  alternative?: { wording: string; rationale: string; ucpBasis: string };
  decision?: { decision: DecisionType; finalText?: string; decisionNote?: string };
};

type FixtureSession = {
  referenceNumber: string;
  applicantName: string;
  lcType: LCType;
  status: SessionStatus;
  rawText: string;
  clauses: FixtureClause[];
};

const fixtures: FixtureSession[] = [
  {
    referenceNumber: 'TEST-DATA-TRADE-001',
    applicantName: 'Northstar Components Ltd. [TEST DATA]',
    lcType: LCType.USANCE,
    status: SessionStatus.IN_REVIEW,
    rawText: `TEST DATA — USANCE DOCUMENTARY CREDIT\n\nCREDIT AMOUNT: USD 1,200,000.00 with 5% tolerance.\nDOCUMENTS REQUIRED: Inspection certificate acceptable to applicant confirming satisfactory condition.\nPAYMENT TERMS: Documents must be presented within 5 days after shipment.\nEXPIRY DATE: 30 November 2026 at the counters of the issuing bank.`,
    clauses: [
      {
        clauseIndex: 1,
        clauseType: ClauseType.CREDIT_AMOUNT,
        originalText: 'USD 1,200,000.00 with 5% tolerance.',
        riskLevel: RiskLevel.MEDIUM,
        confidenceScore: 0.82,
        riskFindings: [{ issue: 'Credit amount tolerance needs confirmation', severity: 'MEDIUM', explanation: 'The stated tolerance should be checked against the approved credit terms.' }],
        ucpArticles: ['Article 30 – Tolerance in Credit Amount, Quantity and Unit Prices'],
        bankRulesHit: ['RULE_006'],
        alternative: {
          wording: 'USD 1,200,000.00. No tolerance applies unless expressly approved by the issuing bank.',
          rationale: 'Makes the permitted amount explicit and removes uncertainty about the tolerance.',
          ucpBasis: 'UCP 600 Article 30 – Tolerance in Credit Amount, Quantity and Unit Prices',
        },
      },
      {
        clauseIndex: 2,
        clauseType: ClauseType.DOCUMENT_REQUIREMENTS,
        originalText: 'Inspection certificate acceptable to applicant confirming satisfactory condition.',
        riskLevel: RiskLevel.HIGH,
        isSoftClause: true,
        confidenceScore: 0.96,
        riskFindings: [{ issue: 'Applicant-controlled inspection approval', severity: 'HIGH', explanation: 'Applicant approval is subjective and can prevent objective examination of the required document.' }],
        ucpArticles: ['Article 4 – Credits vs. Contracts', 'Article 5 – Documents vs. Goods, Services or Performance'],
        bankRulesHit: ['RULE_001', 'RULE_003'],
        alternative: {
          wording: 'Inspection certificate issued by an independent inspection company confirming conformity with the stated contract specifications. No applicant approval is required.',
          rationale: 'Uses an independent issuer and objective criteria that can be checked on the face of the document.',
          ucpBasis: 'UCP 600 Articles 4 and 5 – Credits and Documents',
        },
      },
      {
        clauseIndex: 3,
        clauseType: ClauseType.PAYMENT_TERMS,
        originalText: 'Documents must be presented within 5 days after shipment.',
        riskLevel: RiskLevel.HIGH,
        confidenceScore: 0.91,
        riskFindings: [{ issue: 'Short presentation period', severity: 'HIGH', explanation: 'The five-day period is shorter than the common 21-calendar-day period for transport documents under UCP 600 Article 14(c).' }],
        ucpArticles: ['Article 14 – Standard for Examination of Documents'],
        bankRulesHit: ['RULE_002'],
        alternative: {
          wording: 'Documents must be presented within 21 calendar days after shipment and no later than the expiry date of this credit.',
          rationale: 'Provides a clear presentation period while preserving the expiry date as the final deadline.',
          ucpBasis: 'UCP 600 Article 14(c) – Period for Presentation',
        },
      },
      {
        clauseIndex: 4,
        clauseType: ClauseType.EXPIRY_DATE,
        originalText: '30 November 2026 at the counters of the issuing bank.',
        riskLevel: RiskLevel.COMPLIANT,
        confidenceScore: 0.93,
        riskFindings: [],
        ucpArticles: ['Article 6 – Availability, Expiry Date and Place for Presentation'],
        bankRulesHit: [],
      },
    ],
  },
  {
    referenceNumber: 'TEST-DATA-COMPLIANCE-001',
    applicantName: 'Harbor Renewables Pte. Ltd. [TEST DATA]',
    lcType: LCType.STANDBY,
    status: SessionStatus.ESCALATED,
    rawText: `TEST DATA — STANDBY LETTER OF CREDIT\n\nCREDIT AMOUNT: USD 750,000.00.\nSPECIAL CONDITIONS: This credit automatically renews for successive one-year periods unless the beneficiary is notified 30 days before expiry.\nEXPIRY DATE: 31 December 2026 at the issuing bank.`,
    clauses: [
      {
        clauseIndex: 1,
        clauseType: ClauseType.CREDIT_AMOUNT,
        originalText: 'USD 750,000.00.',
        riskLevel: RiskLevel.COMPLIANT,
        confidenceScore: 0.94,
        riskFindings: [],
        ucpArticles: ['Article 6 – Availability, Expiry Date and Place for Presentation'],
        bankRulesHit: [],
      },
      {
        clauseIndex: 2,
        clauseType: ClauseType.SPECIAL_CONDITIONS,
        originalText: 'This credit automatically renews for successive one-year periods unless the beneficiary is notified 30 days before expiry.',
        riskLevel: RiskLevel.HIGH,
        confidenceScore: 0.97,
        riskFindings: [{ issue: 'Automatic renewal clause', severity: 'HIGH', explanation: 'Automatic renewal can create an open-ended contingent liability and requires compliance review.' }],
        ucpArticles: ['Article 29 – Extension of Expiry Date or Last Day for Presentation'],
        bankRulesHit: ['RULE_004'],
        escalationNote: 'TEST DATA: Review renewal limits and approval requirements before acceptance.',
        alternative: {
          wording: 'This credit expires on 31 December 2026. No automatic renewal applies. Any extension must be issued by written amendment.',
          rationale: 'Removes automatic renewal and requires a formal amendment for any extension.',
          ucpBasis: 'UCP 600 Article 29 – Extension of Expiry Date or Last Day for Presentation',
        },
      },
      {
        clauseIndex: 3,
        clauseType: ClauseType.EXPIRY_DATE,
        originalText: '31 December 2026 at the issuing bank.',
        riskLevel: RiskLevel.COMPLIANT,
        confidenceScore: 0.95,
        riskFindings: [],
        ucpArticles: ['Article 6 – Availability, Expiry Date and Place for Presentation'],
        bankRulesHit: [],
      },
    ],
  },
  {
    referenceNumber: 'TEST-DATA-COMPLETED-001',
    applicantName: 'Meridian Foods GmbH [TEST DATA]',
    lcType: LCType.SIGHT,
    status: SessionStatus.COMPLETED,
    rawText: `TEST DATA — SIGHT DOCUMENTARY CREDIT\n\nCREDIT AMOUNT: EUR 320,000.00.\nSHIPMENT: Hamburg to Singapore, latest shipment 15 November 2026.\nGOVERNING LAW: Subject to UCP 600.`,
    clauses: [
      {
        clauseIndex: 1,
        clauseType: ClauseType.CREDIT_AMOUNT,
        originalText: 'EUR 320,000.00.',
        riskLevel: RiskLevel.COMPLIANT,
        confidenceScore: 0.96,
        riskFindings: [],
        ucpArticles: ['Article 6 – Availability, Expiry Date and Place for Presentation'],
        bankRulesHit: [],
        decision: { decision: DecisionType.ACCEPTED_ORIGINAL, decisionNote: 'TEST DATA: accepted as written.' },
      },
      {
        clauseIndex: 2,
        clauseType: ClauseType.SHIPMENT_TERMS,
        originalText: 'Hamburg to Singapore, latest shipment 15 November 2026.',
        riskLevel: RiskLevel.LOW,
        confidenceScore: 0.79,
        riskFindings: [{ issue: 'Confirm transport document details', severity: 'LOW', explanation: 'Confirm the required transport document and any transhipment terms are stated elsewhere in the credit.' }],
        ucpArticles: ['Article 20 – Bill of Lading'],
        bankRulesHit: [],
        decision: { decision: DecisionType.EDITED_AI_SUGGESTION, finalText: 'Shipment from Hamburg, Germany to Singapore. Latest shipment date: 15 November 2026.', decisionNote: 'TEST DATA: wording clarified.' },
      },
      {
        clauseIndex: 3,
        clauseType: ClauseType.GOVERNING_LAW,
        originalText: 'Subject to UCP 600.',
        riskLevel: RiskLevel.COMPLIANT,
        confidenceScore: 0.98,
        riskFindings: [],
        ucpArticles: ['Article 1 – Application of UCP'],
        bankRulesHit: [],
      },
    ],
  },
];

async function main() {
  const tradeOfficer = await prisma.user.findUnique({ where: { email: 'trade.rm@bank.com' } });
  if (!tradeOfficer) throw new Error('Seed the demo users first by running pnpm db:seed.');

  for (const fixture of fixtures) {
    const session = await prisma.lCSession.upsert({
      where: { referenceNumber: fixture.referenceNumber },
      create: {
        referenceNumber: fixture.referenceNumber,
        applicantName: fixture.applicantName,
        lcType: fixture.lcType,
        status: fixture.status,
        rawText: fixture.rawText,
        officerId: tradeOfficer.id,
      },
      update: {
        applicantName: fixture.applicantName,
        lcType: fixture.lcType,
        status: fixture.status,
        rawText: fixture.rawText,
        officerId: tradeOfficer.id,
      },
    });

    for (const clauseFixture of fixture.clauses) {
      const { alternative, decision, escalationNote, ...clauseFields } = clauseFixture;
      const clauseData = {
        ...clauseFields,
        sessionId: session.id,
        isSoftClause: clauseFields.isSoftClause ?? false,
        isEscalated: Boolean(escalationNote),
        escalationNote: escalationNote ?? null,
      };
      const existingClause = await prisma.clause.findFirst({
        where: { sessionId: session.id, clauseIndex: clauseFixture.clauseIndex },
      });
      const clause = existingClause
        ? await prisma.clause.update({ where: { id: existingClause.id }, data: clauseData })
        : await prisma.clause.create({ data: clauseData });

      await prisma.alternative.deleteMany({ where: { clauseId: clause.id } });
      if (alternative) {
        await prisma.alternative.create({ data: { ...alternative, clauseId: clause.id } });
      }

      await prisma.officerDecision.deleteMany({ where: { clauseId: clause.id } });
      if (decision) {
        await prisma.officerDecision.create({
          data: { ...decision, clauseId: clause.id },
        });
      }
    }
  }

  const completedSession = await prisma.lCSession.findUnique({ where: { referenceNumber: 'TEST-DATA-COMPLETED-001' } });
  const helpfulClause = completedSession
    ? await prisma.clause.findFirst({ where: { sessionId: completedSession.id, clauseIndex: 1 } })
    : null;
  if (helpfulClause) {
    const existingFeedback = await prisma.feedback.findFirst({
      where: { userId: tradeOfficer.id, clauseId: helpfulClause.id },
    });
    if (existingFeedback) {
      await prisma.feedback.update({ where: { id: existingFeedback.id }, data: { rating: FeedbackRating.HELPFUL, comment: 'TEST DATA: fixture feedback.' } });
    } else {
      await prisma.feedback.create({
        data: { userId: tradeOfficer.id, clauseId: helpfulClause.id, rating: FeedbackRating.HELPFUL, comment: 'TEST DATA: fixture feedback.' },
      });
    }
  }

  console.log(`Seeded ${fixtures.length} TEST-DATA sessions with ${fixtures.reduce((sum, fixture) => sum + fixture.clauses.length, 0)} clauses.`);
}

main()
  .catch((error) => {
    console.error('Test data seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

