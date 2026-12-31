import axios from 'axios'
import type {
  CreateLCSessionInput,
  OfficerDecisionInput,
  FeedbackInput,
} from '@lc-copilot/shared'
import type {
  ScrutinyReport,
  ComplianceDashboardData,
} from '@lc-copilot/shared'
import type {
  ParsedClause,
  RiskAnalysisResult,
  AlternativeWording,
} from '@lc-copilot/shared'
import type {
  UserRole,
  LCType,
  SessionStatus,
  ClauseType,
  RiskLevel,
  DecisionType,
  FeedbackRating,
} from '@lc-copilot/shared'

// ─── Domain interfaces ────────────────────────────────────────────────────────

export interface User {
  id: string
  name: string
  email: string
  role: UserRole
}

export interface LCSession {
  id: string
  referenceNumber: string
  applicantName: string
  lcType: LCType
  status: SessionStatus
  createdAt: string
  updatedAt: string
  riskCounts?: {
    HIGH: number
    MEDIUM: number
    LOW: number
    COMPLIANT: number
  }
}

export interface ClauseDecision {
  decision: DecisionType
  finalText?: string
  decisionNote?: string
  decidedAt: string
  decidedBy: string
}

export interface ClauseWithAnalysis {
  id: string
  sessionId: string
  clauseIndex: number
  clauseType: ClauseType
  text: string
  riskLevel?: RiskLevel
  isSoftClause?: boolean
  confidenceScore?: number
  findings?: Array<{ issue: string; severity: 'HIGH' | 'MEDIUM' | 'LOW'; explanation: string }>
  ucpArticles?: string[]
  bankRulesHit?: string[]
  alternatives?: AlternativeWording[]
  analysis?: RiskAnalysisResult
  decision?: ClauseDecision
  isEscalated?: boolean
  escalationNote?: string
  feedbackRating?: FeedbackRating
}

export interface LCSessionDetail extends LCSession {
  rawText: string
  clauses: ClauseWithAnalysis[]
  reportId?: string
  createdByName?: string
}

export interface OfficerDecisionData {
  decision: DecisionType
  finalText?: string
  decisionNote?: string
}

export interface AppHealth {
  status: string
  analysisMode: 'AI' | 'DEMO_RULES' | 'UNCONFIGURED'
}

type ApiClause = Partial<ClauseWithAnalysis> & {
  originalText?: string
  riskFindings?: unknown
  officerDecision?: ClauseDecision | null
  feedbacks?: Array<{ rating: FeedbackRating; createdAt: string }>
}

type ApiSessionDetail = Omit<LCSessionDetail, 'clauses'> & {
  clauses: ApiClause[]
  officer?: { name?: string }
}

function mapClause(clause: ApiClause, officerName = ''): ClauseWithAnalysis {
  const rawFindings = clause.findings ?? clause.riskFindings
  const decision = clause.decision ?? clause.officerDecision ?? undefined
  return {
    id: clause.id ?? '',
    sessionId: clause.sessionId ?? '',
    clauseIndex: clause.clauseIndex ?? 0,
    clauseType: clause.clauseType as ClauseType,
    text: clause.text ?? clause.originalText ?? '',
    riskLevel: clause.riskLevel,
    isSoftClause: clause.isSoftClause,
    confidenceScore: clause.confidenceScore,
    findings: Array.isArray(rawFindings)
      ? rawFindings as NonNullable<ClauseWithAnalysis['findings']>
      : [],
    ucpArticles: clause.ucpArticles ?? [],
    bankRulesHit: clause.bankRulesHit ?? [],
    alternatives: clause.alternatives?.map(({ wording, rationale, ucpBasis }) => ({ wording, rationale, ucpBasis })) ?? [],
    analysis: clause.analysis,
    decision: decision
      ? { ...decision, decidedBy: decision.decidedBy || officerName }
      : undefined,
    isEscalated: clause.isEscalated ?? false,
    escalationNote: clause.escalationNote,
    feedbackRating: clause.feedbackRating ?? clause.feedbacks?.[0]?.rating,
  }
}

function countRisks(clauses: Array<{ riskLevel?: RiskLevel }>) {
  const counts = { HIGH: 0, MEDIUM: 0, LOW: 0, COMPLIANT: 0 }
  for (const clause of clauses) {
    if (clause.riskLevel) counts[clause.riskLevel] += 1
  }
  return counts
}

// ─── Axios instance ───────────────────────────────────────────────────────────

const httpClient = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
})

httpClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('lc_token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

httpClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      localStorage.removeItem('lc_token')
      localStorage.removeItem('lc_user')
      window.location.href = '/login'
    }
    return Promise.reject(error)
  }
)

// ─── API surface ──────────────────────────────────────────────────────────────

export const api = {
  auth: {
    async login(email: string, password: string): Promise<{ token: string; user: User }> {
      const { data } = await httpClient.post('/auth/login', { email, password })
      return data
    },
  },

  system: {
    async getHealth(): Promise<AppHealth> {
      const { data } = await httpClient.get('/health')
      return data
    },
  },

  lc: {
    async extractFileText(
      file: File
    ): Promise<{ filename: string; fileType: 'txt' | 'docx' | 'pdf'; text: string }> {
      const formData = new FormData()
      formData.append('file', file)
      const { data } = await httpClient.post('/lc/sessions/extract-text', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      return data
    },

    async createSession(
      payload: CreateLCSessionInput
    ): Promise<{ sessionId: string; referenceNumber: string }> {
      const { data } = await httpClient.post('/lc/sessions', payload)
      return data
    },

    async getSessions(params?: {
      status?: string
      page?: number
      limit?: number
    }): Promise<{ sessions: LCSession[]; total: number }> {
      const { data } = await httpClient.get('/lc/sessions', { params })
      return {
        ...data,
        sessions: data.sessions.map((session: LCSession & { clauses?: Array<{ riskLevel?: RiskLevel }> }) => ({
          ...session,
          riskCounts: session.riskCounts ?? countRisks(session.clauses ?? []),
        })),
      }
    },

    async getSession(id: string): Promise<LCSessionDetail> {
      const { data } = await httpClient.get(`/lc/sessions/${id}`)
      const session = data as ApiSessionDetail
      return {
        ...session,
        createdByName: session.createdByName ?? session.officer?.name,
        clauses: session.clauses.map((clause) => mapClause(clause, session.officer?.name)),
      }
    },

    async parseSession(id: string): Promise<{ clauses: ParsedClause[] }> {
      const { data } = await httpClient.post(`/lc/sessions/${id}/parse`)
      return data
    },

    async getReport(id: string): Promise<ScrutinyReport> {
      const { data } = await httpClient.get(`/lc/sessions/${id}/report`)
      return {
        ...data,
        clauses: data.clauses.map((clause: ApiClause) => {
          const mapped = mapClause(clause)
          return {
            clauseIndex: mapped.clauseIndex,
            clauseType: mapped.clauseType,
            originalText: mapped.text,
            riskLevel: mapped.riskLevel,
            isSoftClause: mapped.isSoftClause ?? false,
            confidenceScore: mapped.confidenceScore ?? 0,
            findings: mapped.findings ?? [],
            ucpArticles: mapped.ucpArticles ?? [],
            bankRulesHit: mapped.bankRulesHit ?? [],
            alternatives: mapped.alternatives ?? [],
            decision: mapped.decision,
            isEscalated: mapped.isEscalated ?? false,
            escalationNote: mapped.escalationNote,
          }
        }),
      }
    },

    async exportPDF(id: string): Promise<Blob> {
      const { data } = await httpClient.get(`/lc/sessions/${id}/export/pdf`, {
        responseType: 'blob',
      })
      return data
    },

    async exportDOCX(id: string): Promise<Blob> {
      const { data } = await httpClient.get(`/lc/sessions/${id}/export/docx`, {
        responseType: 'blob',
      })
      return data
    },

    async completeSession(id: string): Promise<void> {
      await httpClient.patch(`/lc/sessions/${id}/status`, { status: 'COMPLETED' })
    },
  },

  clauses: {
    async submitDecision(id: string, payload: OfficerDecisionInput): Promise<void> {
      await httpClient.post(`/clauses/${id}/decision`, payload)
    },

    async escalate(id: string, note: string): Promise<void> {
      await httpClient.post(`/clauses/${id}/escalate`, { escalationNote: note })
    },

    async submitFeedback(id: string, payload: FeedbackInput): Promise<void> {
      await httpClient.post(`/clauses/${id}/feedback`, payload)
    },
  },

  compliance: {
    async getDashboard(): Promise<ComplianceDashboardData> {
      const { data } = await httpClient.get('/compliance/dashboard')
      return data
    },

    async resolveEscalation(
      id: string,
      payload: { resolution: string; notes: string }
    ): Promise<void> {
      await httpClient.post(`/compliance/escalations/${id}/resolve`, payload)
    },
  },
}
