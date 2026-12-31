import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { UserRole } from '@lc-copilot/shared';

const prismaMock = vi.hoisted(() => ({
  lCSession: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  clause: {
    findUnique: vi.fn(),
    update: vi.fn(),
    count: vi.fn(),
  },
  officerDecision: {
    upsert: vi.fn(),
  },
  auditLog: {
    create: vi.fn(),
  },
  $transaction: vi.fn(),
}));

vi.mock('../../lib/prisma', () => ({
  prisma: prismaMock,
}));

import lcRoutes from '../lc.routes';
import clauseRoutes from '../clause.routes';
import complianceRoutes from '../report.routes';
import { generateToken } from '../../middleware/auth.middleware';
import { errorHandler } from '../../middleware/errorHandler';

function buildTestApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/lc/sessions', lcRoutes);
  app.use('/api/clauses', clauseRoutes);
  app.use('/api/compliance', complianceRoutes);
  app.use(errorHandler);
  return app;
}

describe('Session, RBAC & Escalation routes', () => {
  const app = buildTestApp();
  let rmToken: string;
  let complianceToken: string;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_SECRET = 'test-secret-key-for-vitest-at-least-32-chars';
    rmToken = generateToken({ id: 'rm-1', email: 'rm1@bank.com', role: UserRole.TRADE_RM });
    complianceToken = generateToken({
      id: 'comp-1',
      email: 'compliance@bank.com',
      role: UserRole.COMPLIANCE_OFFICER,
    });
    prismaMock.auditLog.create.mockResolvedValue({});
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) =>
      cb(prismaMock)
    );
  });

  describe('RBAC and session query validation', () => {
    it('blocks TRADE_RM from viewing another officer session with 403', async () => {
      prismaMock.lCSession.findUnique.mockResolvedValue({
        id: 'sess-other',
        officerId: 'rm-2',
        officer: { id: 'rm-2', name: 'Other RM', email: 'rm2@bank.com' },
        clauses: [],
      });

      const res = await request(app)
        .get('/api/lc/sessions/sess-other')
        .set('Authorization', `Bearer ${rmToken}`);

      expect(res.status).toBe(403);
    });

    it('allows COMPLIANCE_OFFICER to view any session', async () => {
      prismaMock.lCSession.findUnique.mockResolvedValue({
        id: 'sess-other',
        officerId: 'rm-2',
        officer: { id: 'rm-2', name: 'Other RM', email: 'rm2@bank.com' },
        clauses: [],
      });

      const res = await request(app)
        .get('/api/lc/sessions/sess-other')
        .set('Authorization', `Bearer ${complianceToken}`);

      expect(res.status).toBe(200);
      expect(res.body.id).toBe('sess-other');
    });

    it('rejects invalid status, page=0, and limit>100 on GET /api/lc/sessions with 400', async () => {
      const badStatus = await request(app)
        .get('/api/lc/sessions?status=INVALID_STATE')
        .set('Authorization', `Bearer ${rmToken}`);
      expect(badStatus.status).toBe(400);

      const badPage = await request(app)
        .get('/api/lc/sessions?page=0')
        .set('Authorization', `Bearer ${rmToken}`);
      expect(badPage.status).toBe(400);

      const badLimit = await request(app)
        .get('/api/lc/sessions?limit=500')
        .set('Authorization', `Bearer ${rmToken}`);
      expect(badLimit.status).toBe(400);
    });

    it('maps Prisma P2002 duplicate referenceNumber to 409 Conflict', async () => {
      prismaMock.lCSession.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: '5.10.0',
          meta: { target: ['referenceNumber'] },
        })
      );

      const res = await request(app)
        .post('/api/lc/sessions')
        .set('Authorization', `Bearer ${rmToken}`)
        .send({
          applicantName: 'Acme Exports',
          referenceNumber: 'LC-DUP-001',
          lcType: 'SIGHT',
          rawText: 'CREDIT AMOUNT: USD 500,000.00 payable at sight.',
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('ConflictError');
    });
  });

  describe('Escalation raise & compliance resolution lifecycle', () => {
    it('POST /api/clauses/:id/escalate syncs clause, OfficerDecision(ESCALATED), and session status', async () => {
      prismaMock.clause.findUnique.mockResolvedValue({
        id: 'clause-1',
        sessionId: 'sess-1',
        clauseIndex: 2,
      });
      prismaMock.lCSession.findUnique.mockResolvedValue({
        id: 'sess-1',
        officerId: 'rm-1',
      });
      prismaMock.clause.update.mockResolvedValue({
        id: 'clause-1',
        sessionId: 'sess-1',
        isEscalated: true,
        escalationNote: 'Soft clause needs compliance waiver',
      });
      prismaMock.officerDecision.upsert.mockResolvedValue({});
      prismaMock.lCSession.update.mockResolvedValue({});

      const res = await request(app)
        .post('/api/clauses/clause-1/escalate')
        .set('Authorization', `Bearer ${rmToken}`)
        .send({ escalationNote: 'Soft clause needs compliance waiver' });

      expect(res.status).toBe(200);
      expect(prismaMock.officerDecision.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clauseId: 'clause-1' },
          create: expect.objectContaining({ decision: 'ESCALATED' }),
          update: expect.objectContaining({ decision: 'ESCALATED' }),
        })
      );
      expect(prismaMock.lCSession.update).toHaveBeenCalledWith({
        where: { id: 'sess-1' },
        data: { status: 'ESCALATED' },
      });
    });

    it('rejects TRADE_RM from resolving escalations (403) and rejects missing resolution (400)', async () => {
      const forbidden = await request(app)
        .post('/api/compliance/escalations/clause-1/resolve')
        .set('Authorization', `Bearer ${rmToken}`)
        .send({ resolution: 'Approved', notes: 'OK' });
      expect(forbidden.status).toBe(403);

      const invalid = await request(app)
        .post('/api/compliance/escalations/clause-1/resolve')
        .set('Authorization', `Bearer ${complianceToken}`)
        .send({ resolution: '   ' });
      expect(invalid.status).toBe(400);
    });

    it('resolves the last escalation and transitions session status from ESCALATED back to IN_REVIEW', async () => {
      prismaMock.clause.update.mockResolvedValue({
        id: 'clause-1',
        sessionId: 'sess-1',
        isEscalated: false,
      });
      prismaMock.officerDecision.upsert.mockResolvedValue({});
      prismaMock.clause.count.mockResolvedValue(0);
      prismaMock.lCSession.updateMany.mockResolvedValue({ count: 1 });

      const res = await request(app)
        .post('/api/compliance/escalations/clause-1/resolve')
        .set('Authorization', `Bearer ${complianceToken}`)
        .send({ resolution: 'Waiver Granted', notes: 'Approved by Credit Committee' });

      expect(res.status).toBe(200);
      expect(res.body.sessionStatus).toBe('IN_REVIEW');
      expect(prismaMock.lCSession.updateMany).toHaveBeenCalledWith({
        where: { id: 'sess-1', status: 'ESCALATED' },
        data: { status: 'IN_REVIEW' },
      });
    });

    it('keeps session ESCALATED when other escalated clauses remain open', async () => {
      prismaMock.clause.update.mockResolvedValue({
        id: 'clause-1',
        sessionId: 'sess-1',
        isEscalated: false,
      });
      prismaMock.officerDecision.upsert.mockResolvedValue({});
      prismaMock.clause.count.mockResolvedValue(1);

      const res = await request(app)
        .post('/api/compliance/escalations/clause-1/resolve')
        .set('Authorization', `Bearer ${complianceToken}`)
        .send({ resolution: 'Amendment Required', notes: 'Replace soft clause wording' });

      expect(res.status).toBe(200);
      expect(res.body.sessionStatus).toBeUndefined();
      expect(prismaMock.lCSession.updateMany).not.toHaveBeenCalled();
    });
  });
});
