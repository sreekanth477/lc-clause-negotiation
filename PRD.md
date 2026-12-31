# Product Requirements Document (PRD): LC Clause Negotiation AI Copilot

| Field | Details |
|-------|---------|
| **Product Name** | LC Clause Negotiation AI Copilot (`lc-copilot`) |
| **Document Version** | 1.1 |
| **Status** | MVP Built & E2E Verified (Local Demo Mode); Production Hardening Planned (v1.2) |
| **Domain** | Corporate & Institutional Banking — Trade Finance (Documentary Credits / Letters of Credit) |
| **Governing Standards** | ICC UCP 600, ISBP 821, Internal Bank Trade Credit & Sanctions Policy |
| **Target Users** | Trade Relationship Managers (`TRADE_RM`), Trade Compliance Officers (`COMPLIANCE_OFFICER`), Platform Administrators (`ADMIN`) |

---

## 1. Executive Summary

Commercial banks issuing or advising Letters of Credit (LCs) face high operational risk and turnaround delays during pre-issuance clause scrutiny. Draft LCs submitted by applicants frequently contain **soft clauses** (payment conditioned on applicant approval), **unrealistic presentation periods** (<21 calendar days), **evergreen auto-renewal wording**, **ambiguous document standards**, or **sanctions-sensitive geographies**. Reviewing these manually against UCP 600, ISBP 821, and internal bank policy is slow, inconsistent across officers, and difficult to audit.

**LC Clause Negotiation AI Copilot** is a full-stack, human-in-the-loop Trade Finance workbench that ingests draft LC text, segments it into typed UCP 600 clauses, runs hybrid deterministic-plus-AI risk analysis grounded in a UCP 600 / ISBP 821 vector knowledge base, proposes bank-safe alternative wordings with redline diffs, enforces mandatory human sign-off and compliance escalation on high-risk clauses, and exports formal Scrutiny Reports (PDF and DOCX) backed by an immutable audit trail.

---

## 2. Problem Statement & Objectives

### 2.1 Current-State Pain Points
- **Slow Pre-Issuance Turnaround**: Trade RMs and Issuance Officers manually cross-check every LC condition against UCP 600 articles and internal credit policies before releasing an LC.
- **High Discrepancy & Dispute Risk**: Subtle soft clauses (e.g., *"inspection certificate acceptable to applicant"*) undermine the independence principle (UCP 600 Articles 4 & 5) and create downstream dishonour disputes.
- **Inconsistent Redlining & Negotiation**: Officers rewrite non-compliant clauses ad hoc without standardized ICC-aligned wording or reusable negotiation rationales for applicants.
- **Opaque Compliance Governance**: Escalations between Trade RMs and Compliance Officers often happen over email with fragmented audit trails and no aggregate visibility into risk trends or AI/policy effectiveness.

### 2.2 Product Objectives & Target KPIs
*Note: The metrics below represent target operational benchmarks for pilot rollout rather than measured production baselines.*

| Objective | Target Metric |
|-----------|---------------|
| Reduce pre-issuance LC scrutiny time | ≥ 50% reduction in average time from draft ingestion to final scrutiny report |
| Eliminate unreviewed high-risk clauses | 100% of `HIGH`-risk clauses actioned (amended, accepted with justification, or escalated) before session completion |
| Standardize ICC-compliant redlining | ≥ 70% combined AI suggestion acceptance + light-edit rate (`ACCEPTED_AI_SUGGESTION` + `EDITED_AI_SUGGESTION`) |
| Full regulatory & internal auditability | 100% of session creation, parsing, analysis, officer decisions, escalations, and exports logged in `AuditLog` |
| Transparent AI governance | Real-time tracking of model confidence, token usage, latency (`ApiUsageLog`), and officer helpfulness feedback |

---

## 3. Target Personas & Role-Based Access Control (RBAC)

| Role (`UserRole`) | Primary Responsibilities | Data & Route Permissions |
|-------------------|--------------------------|--------------------------|
| **Trade Relationship Manager (`TRADE_RM`)** | Ingests draft LCs, runs clause parsing and AI risk analysis, reviews redlines, records clause decisions, drafts applicant negotiation notes, escalates complex risks, and exports scrutiny reports. | Can create, view, analyse, decide, escalate, and export **only their own** LC sessions (`officerId === req.user.userId`). Denied access to `/compliance`. |
| **Trade Compliance Officer (`COMPLIANCE_OFFICER`)** | Reviews escalated clauses across all RMs, resolves escalations with formal compliance notes, monitors bank-wide risk trends, and tracks AI quality metrics. | Can view and act on **all** LC sessions across the bank; full access to `/compliance` dashboard and escalation resolution endpoints. |
| **Administrator (`ADMIN`)** | Oversees platform operations, compliance metrics, and cross-session governance. | Full access across all sessions and `/compliance` endpoints. |

---

## 4. Product Scope

### 4.1 In-Scope (Current Release — v1.1)
- JWT authentication with role-based route and session-ownership enforcement.
- LC session creation for 6 LC types: `SIGHT`, `USANCE`, `STANDBY`, `REVOLVING`, `RED_CLAUSE`, `TRANSFERABLE`.
- 4-Agent AI pipeline (`clauseParser`, `riskAnalyser`, `wordingGenerator`, `reportGenerator`) powered by Anthropic Claude (`claude-sonnet-4-20250514`), with a visibly labeled **Deterministic Local Rules Demo Mode** when `ANTHROPIC_API_KEY` is unset in non-production environments.
- UCP 600 / ISBP 821 RAG retrieval via PostgreSQL + `pgvector` (`ClauseKnowledgeChunk`) with keyword fallback when vector search is unavailable.
- Deterministic bank policy rules engine (`RULE_001`–`RULE_006`).
- Real-time Server-Sent Events (SSE) streaming of clause-by-clause analysis and alternative wordings.
- Interactive Clause Review workspace with severity-coded findings, `diff-match-patch` semantic redline comparison, UCP article references, applicant negotiation note generator, and officer decision recording.
- Hard gate requiring all `HIGH`-risk clauses to be actioned or escalated before generating/completing a session.
- Formal Scrutiny Report view + hardened PDF (Puppeteer) and Word (`.docx`) exports.
- Compliance Dashboard (escalation queue + resolution modal, 30-day risk trend chart, AI performance KPIs, officer feedback distribution).
- Repeatable database migrations and test-data seeding (`pnpm db:seed`, `pnpm db:seed:testdata`).

### 4.2 Out-of-Scope (Deferred to Future Releases)
- Direct SWIFT MT700 / MT707 message ingestion and core trade-finance platform (e.g., Finastra Trade Innovation, China Systems Eximbills) bi-directional integration.
- Automated sanctions screening against live OFAC/UN/EU SDN APIs (currently static keyword/regex policy rules).
- Multi-bank tenant isolation, SSO/SAML/OIDC enterprise IdP integration, and email/Slack escalation notifications.
- Automated applicant portal for external counter-redlining.

---

## 5. Functional Requirements

### FR-1: Authentication & Session Security
- **FR-1.1**: Users authenticate via `POST /api/auth/login` with email and password (bcrypt-hashed in PostgreSQL) and receive a signed JWT (`expiresIn: 8h` default) plus user profile (`id`, `email`, `name`, `role`).
- **FR-1.2**: `POST /api/auth/refresh` issues a fresh token for valid authenticated sessions.
- **FR-1.3**: `/api/auth` is rate-limited (15 requests per 15-minute window).
- **FR-1.4**: All `/api/lc/sessions`, `/api/clauses`, and `/api/compliance` routes require a valid `Bearer` JWT; `assertSessionAccess` enforces ownership for `TRADE_RM` on every session and clause mutation.

### FR-2: LC Session Ingestion & Management
- **FR-2.1**: Officers create a session (`POST /api/lc/sessions`) with `applicantName`, optional `referenceNumber` (auto-generated as `LC-<timestamp>-<rand>` if blank), `lcType`, and `rawText` (minimum 10 characters).
- **FR-2.2**: Officers can list sessions (`GET /api/lc/sessions`) with optional `status`, `page`, and `limit` parameters, view aggregated risk counts (`HIGH`/`MEDIUM`/`LOW`/`COMPLIANT`), search client-side by reference/applicant/type, and see a Recent Activity feed on the Dashboard.
- **FR-2.3**: Session status transitions through `PARSING` → `IN_REVIEW` → `ESCALATED` (if any clause is escalated) → `COMPLETED` or `CANCELLED`.

### FR-3: Clause Segmentation (Agent 1 — Clause Parser)
- **FR-3.1**: `POST /api/lc/sessions/:id/parse` sets status to `PARSING`, invokes the Clause Parser agent, and segments `rawText` into standalone clauses typed across 11 `ClauseType` categories: `CREDIT_AMOUNT`, `AVAILABILITY_TERMS`, `EXPIRY_DATE`, `SHIPMENT_TERMS`, `DOCUMENT_REQUIREMENTS`, `PAYMENT_TERMS`, `REIMBURSEMENT`, `CONFIRMATION`, `SPECIAL_CONDITIONS`, `GOVERNING_LAW`, `OTHER`.
- **FR-3.2**: Re-parsing an existing session atomically replaces prior clauses and dependent records (`Feedback`, `OfficerDecision`, `Alternative`) inside a Prisma transaction and resets status to `IN_REVIEW` even if the AI provider fails.

### FR-4: Hybrid Risk Analysis & Alternative Wording Streaming (Agents 2 & 3)
- **FR-4.1**: `POST /api/lc/sessions/:id/analyse` streams clause analysis results over SSE (`text/event-stream`), emitting per-clause `{ clauseId, clauseIndex, analysis, alternatives }` payloads followed by `{ type: "COMPLETE" }`.
- **FR-4.2**: For each clause, the Risk Analyser:
  1. Queries `ClauseKnowledgeChunk` via `pgvector` cosine distance (`topK = 5`) for relevant UCP 600 / ISBP 821 context (with keyword fallback).
  2. Evaluates deterministic bank policy rules (`bankRules.config.json`).
  3. Produces a Zod-validated `RiskAnalysisResult`: `riskLevel`, `isSoftClause`, `confidenceScore` (`0.0–1.0`), structured `findings` (`issue`, `severity`, `explanation`), `ucpArticles`, and `bankRulesHit`.
  4. Prepends a `REVIEW_RECOMMENDED` finding whenever `confidenceScore < 0.70`.
- **FR-4.3**: For all non-`COMPLIANT` clauses, the Wording Generator proposes 1–2 self-contained, ICC-aligned alternatives (`wording`, `rationale`, `ucpBasis`) that eliminate soft-clause elements completely rather than softening them.

### FR-5: Clause Review, Redline Diffing & Officer Decisions
- **FR-5.1**: The Clause Review screen displays a left-hand clause navigator with live counts for `All`, `High Risk`, and `Unactioned` filters, plus a session progress bar.
- **FR-5.2**: Selecting a clause displays severity-banded finding cards, soft-clause warning banner, confidence score, UCP 600 article references, bank rules triggered, AI alternative wordings, and a `diff-match-patch` semantic redline view (`Show Diff` / `Show Clean`).
- **FR-5.3**: Officers record one decision per clause (`POST /api/clauses/:id/decision`) using five `DecisionType` outcomes:
  - `ACCEPTED_AI_SUGGESTION`
  - `EDITED_AI_SUGGESTION`
  - `REJECTED_WROTE_OWN`
  - `ACCEPTED_ORIGINAL` (dedicated single-click path for `COMPLIANT` clauses)
  - `ESCALATED`
- **FR-5.4**: Officers can open a Negotiation Note modal to draft applicant-facing amendment commentary and rate AI output (`HELPFUL`, `PARTIALLY_HELPFUL`, `NOT_HELPFUL`) via `POST /api/clauses/:id/feedback`.

### FR-6: Compliance Escalation & Resolution Workflow
- **FR-6.1**: Officers can escalate any clause with a mandatory `escalationNote` (`POST /api/clauses/:id/escalate`), setting `clause.isEscalated = true` and `session.status = 'ESCALATED'`.
- **FR-6.2**: Compliance Officers view all open escalations on `/compliance` (`GET /api/compliance/dashboard`) and resolve them (`POST /api/compliance/escalations/:id/resolve`) with a resolution type and notes, logging `ESCALATION_RESOLVED`.

### FR-7: Scrutiny Report & Document Exports (Agent 4)
- **FR-7.1**: Navigating to `/lc/:id/report` is gated until all `HIGH`-risk clauses are actioned or escalated.
- **FR-7.2**: `GET /api/lc/sessions/:id/report` invokes the Report Generator agent to produce `executiveSummary`, verified `riskCounts`, top `keyRiskFindings`, `recommendedActions`, and `complianceNotes`, alongside full clause-level details.
- **FR-7.3**: Officers can print the report, download a PDF (`GET /api/lc/sessions/:id/export/pdf`), download a Word document (`GET /api/lc/sessions/:id/export/docx`), and mark the session `COMPLETED` (`PATCH /api/lc/sessions/:id/status`).

### FR-8: Compliance Analytics & Auditability
- **FR-8.1**: `/api/compliance/dashboard` aggregates open escalations, portfolio risk counts (including soft-clause totals), 30-day risk trends, AI performance metrics (average confidence, total analyses, acceptance/edit/rejection/escalation rates), and officer feedback counts.
- **FR-8.2**: Every significant workflow event (`SESSION_CREATED`, `CLAUSE_PARSED`, `CLAUSE_ANALYSED`, `OFFICER_DECISION`, `ESCALATION_RAISED`, `ESCALATION_RESOLVED`, `REPORT_GENERATED`, `EXPORT_DOWNLOADED`) is persisted to `AuditLog` without blocking primary execution on log errors.

---

## 6. Domain Rules & AI Configuration

### 6.1 Bank Policy Rules (`packages/backend/src/rules/bankRules.config.json`)

| Rule ID | Name | Severity | Policy Intent |
|---------|------|----------|---------------|
| `RULE_001` | Soft Clause Prohibition | `HIGH` | Flags applicant/buyer approval or applicant-controlled inspection documents (UCP 600 Arts. 4 & 5). |
| `RULE_002` | Presentation Period Minimum | `HIGH` | Flags presentation windows shorter than 21 calendar days post-shipment (UCP 600 Art. 14(c)). |
| `RULE_003` | Ambiguous Document Description | `MEDIUM` | Flags subjective qualifiers (*satisfactory*, *in good order*, *acceptable*, *to the satisfaction*). |
| `RULE_004` | Evergreen Clause | `HIGH` | Flags automatic extension/renewal clauses in Standby LCs without bank-approved limits (UCP 600 Art. 29). |
| `RULE_005` | Prohibited Country Restriction | `HIGH` | Flags sanctioned jurisdictions (Iran, North Korea, Syria, Cuba, Sudan, Libya, Yemen, Myanmar). |
| `RULE_006` | Tolerance Clause Check | `MEDIUM` | Flags approximate amount/quantity wording requiring explicit tolerance approval (UCP 600 Art. 30). |

### 6.2 Runtime Analysis Modes (`/api/health` → `analysisMode`)
- **`AI`**: Active when `ANTHROPIC_API_KEY` is configured; uses Claude Sonnet + pgvector RAG (with OpenAI `text-embedding-3-small` when `OPENAI_API_KEY` is set).
- **`DEMO_RULES`**: Active only when `ANTHROPIC_API_KEY` is absent, `DEMO_MODE=true`, and `NODE_ENV !== 'production'`. Uses deterministic local heading parser, regex risk rules, template alternative wordings, and local scrutiny report builder.
- **`UNCONFIGURED`**: Returns HTTP `503` on AI endpoints to prevent silent fallback in production.

---

## 7. Data Model & API Surface

### 7.1 Core Database Entities (`packages/backend/src/prisma/schema.prisma`)
- `User` — authenticated bank staff (`TRADE_RM`, `COMPLIANCE_OFFICER`, `ADMIN`)
- `LCSession` — draft LC metadata, `rawText`, status, owner (`officerId`)
- `Clause` — segmented clause text, type, `riskLevel`, `riskFindings` (JSON), `ucpArticles[]`, `bankRulesHit[]`, `confidenceScore`, `isSoftClause`, `isEscalated`, `escalationNote`
- `Alternative` — AI-proposed replacement wording, rationale, UCP basis, acceptance/edit state
- `OfficerDecision` — 1:1 per clause (`decision`, `finalText`, `decisionNote`, `decidedAt`)
- `Feedback` — officer rating (`HELPFUL`, `PARTIALLY_HELPFUL`, `NOT_HELPFUL`) per clause
- `AuditLog` — immutable workflow event log per session and actor
- `ApiUsageLog` — AI model, token count, latency, endpoint, optional clause/session reference
- `ClauseKnowledgeChunk` — UCP 600 / ISBP 821 text chunks with `vector(1536)` embeddings

### 7.2 API Endpoints
- **Health**: `GET /health`, `GET /api/health`
- **Auth**: `POST /api/auth/login`, `POST /api/auth/refresh`
- **LC Sessions**: `POST /api/lc/sessions`, `GET /api/lc/sessions`, `GET /api/lc/sessions/:id`, `POST /api/lc/sessions/:id/parse`, `POST /api/lc/sessions/:id/analyse` (SSE), `PATCH /api/lc/sessions/:id/status`, `GET /api/lc/sessions/:id/report`, `GET /api/lc/sessions/:id/export/pdf`, `GET /api/lc/sessions/:id/export/docx`
- **Clauses**: `POST /api/clauses/:id/decision`, `POST /api/clauses/:id/escalate`, `POST /api/clauses/:id/feedback`
- **Compliance**: `GET /api/compliance/dashboard`, `POST /api/compliance/escalations/:id/resolve`

---

## 8. Non-Functional Requirements

- **Security**: Helmet security headers, strict CORS (`FRONTEND_URL`), JWT signing via `JWT_SECRET`, bcrypt password hashing, Zod validation on API payloads, HTML escaping (`esc()`) + disabled JavaScript + blocked outbound network requests inside Puppeteer PDF generation.
- **Auditability & Explainability**: Every risk flag must cite specific UCP 600 articles and/or internal rule IDs; every officer override or escalation is logged with actor ID and timestamp.
- **Accessibility & UX**: Bank-grade visual hierarchy (navy/gold tokens, colour + text risk badges), `aria-live="assertive"` toast feedback within 300ms, keyboard-accessible controls, and breadcrumb navigation (per `DESIGN.md`).
- **Observability**: Per-call AI token and latency logging (`ApiUsageLog`) plus `/api/health` mode reporting.

---

## 9. Known Gaps & Hardening Roadmap

### Phase 1.2 — Production Readiness (Must-Fix Before Pilot)
1. **Real PDF/DOCX Upload Pipeline**: Implement `multer` multipart upload + server-side PDF/DOCX text extraction (replacing `LCUploader.tsx`'s placeholder `"[FILE:...]"` and binary `readAsText` on `.docx`).
2. **Database & Build Hygiene**: Consolidate the 14 separate `new PrismaClient()` instances into a single shared singleton; fix `packages/backend/tsconfig.json` / `package.json` `start` script so `node dist/server.js` resolves cleanly; map Prisma `P2002` duplicate-reference errors to HTTP `409`.
3. **Domain Rule Accuracy**: Include `ruleHits.some(h => h.severity === 'HIGH')` in `analyseWithLocalRules` so `RULE_005` sanctions hits are rated `HIGH` in demo mode; remove bare `"clean"` from `RULE_003` (to avoid flagging standard `"Clean on Board Bill of Lading"`); add word boundaries (`\b`) to `RULE_005` and `RULE_006`.
4. **Escalation & Validation Consistency**: Add Zod validation on `POST /api/compliance/escalations/:id/resolve` and `GET /api/lc/sessions` query params; sync `OfficerDecision` (`ESCALATED`) when raising an escalation and revert `LCSession.status` to `IN_REVIEW` once all escalations in a session are resolved.
5. **RAG & Export Completeness**: Require a real embedding provider (or remove pseudo-random Claude 50-dim interpolation) and add a unique constraint on `ClauseKnowledgeChunk(source, articleRef)`; include the executive summary, key findings, and recommended actions inside PDF and DOCX exports; pool or concurrency-limit Puppeteer instances.
6. **SSE & Frontend Resilience**: Abort SSE analysis loops on client disconnect (`res.on('close')`), clear stale `Alternative` rows on re-analysis, handle `401` redirects in `useClauseReview.ts`, surface errors/state updates in `ScrutinyReport.tsx` and `ClauseReview.tsx` feedback, hide demo credentials in production builds, and add rate limiting on AI/export endpoints.
7. **Automated Testing**: Build Vitest + Supertest suites covering `bankRules.engine.ts`, RBAC `assertSessionAccess`, clause parse/analyse/escalate/resolve flows, and key frontend components.

### Phase 2.0 — Enterprise Expansion
- SWIFT MT700 / MT707 structured field parser and amendment export.
- Live sanctions/screening API integration and configurable bank-policy rule administration UI.
- Page-level React error boundaries, mobile drawer for `ClauseReview`, table pagination/sorting, and SSO (SAML/OIDC).
