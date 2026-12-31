# LC Clause Negotiation AI Copilot

**A governed, human-in-the-loop AI workbench for bank-side Trade Relationship Managers and Issuance Officers to scrutinise, redline, negotiate, and approve draft Letters of Credit (LCs) under UCP 600 and ISBP 821 — before issuance.**

> See [PRD.md](./PRD.md) for full product requirements and [DESIGN.md](./DESIGN.md) for the UI design system.

---

## 1. The Problem We Are Solving

In corporate trade finance, the highest-cost errors happen **before** a Letter of Credit is ever issued. When applicants submit draft LC wording, Trade Relationship Managers (RMs) and Issuance Officers must manually scrutinise every condition against **ICC UCP 600**, **ISBP 821**, and internal bank credit and sanctions policies.

In practice, this manual pre-issuance review breaks down in four ways:

- **Hidden Soft Clauses**: Phrases such as *"inspection certificate acceptable to applicant"* or *"subject to buyer's approval"* violate the independence principle (UCP 600 Articles 4 & 5), giving the applicant unilateral control over payment and exposing the issuing bank to dishonour disputes.
- **Unworkable Timelines & Open-Ended Liability**: Short presentation windows (<21 calendar days under UCP 600 Art. 14(c)), vague document qualifiers (*"satisfactory"*, *"in good order"*), and evergreen auto-renewal wording in Standby LCs create operational discrepancies and unintended credit exposure.
- **Slow, Inconsistent Negotiation Loops**: Officers rewrite problematic clauses ad hoc without standardized ICC-aligned wording or plain-English rationales to send back to applicants—stretching issuance turnaround from hours to days.
- **Fragmented Compliance Governance**: Escalations to Trade Compliance routinely happen over email or chat, leaving weak audit trails, no central visibility into bank-wide risk trends, and no feedback loop on review quality.

---

## 2. What Competitors & Existing Tools Are Missing

Most trade finance automation and legal AI tools miss the **pre-issuance, bank-side negotiation gap**:

| Existing Category | What They Focus On | What They Miss |
|---|---|---|
| **Legacy Trade Core Systems** *(e.g., core issuance back-offices)* | Processing SWIFT MT700 fields, accounting, limits, and lifecycle booking. | No clause-level semantic risk analysis, no soft-clause detection in free-text Field 46A/47A, and no AI redlining. |
| **Post-Presentation Doc-Checking AI** *(OCR + discrepancy checkers)* | Checking Bills of Lading, invoices, and certificates **after** shipment to spot discrepancies. | Too late—the defective clause is already legally binding in the issued LC, triggering discrepancy fees and payment delays. |
| **Generic Legal / Contract AI** | General commercial contract review (NDAs, MSAs, SaaS agreements). | Lacks UCP 600 / ISBP 821 grounding, misses documentary-credit independence rules, and has no bank policy rule engine or RM-to-Compliance workflow. |
| **Manual Checklists & Spreadsheets** | Static policy checklists filled out by individual officers. | Slow, subjective across officers, no automated ICC-compliant replacement wording, and poor auditability. |

---

## 3. What Is Unique About This Application

1. **Shift-Left, Pre-Issuance Focus**: Instead of catching discrepancies *after* shipment, LC Copilot catches soft clauses, timeline traps, evergreen obligations, and sanctions triggers **at draft stage** before the bank commits its undertaking.
2. **Hybrid Deterministic + RAG + Multi-Agent Architecture**: Rather than relying on a black-box LLM prompt alone, every clause passes through:
   - A **deterministic bank policy rules engine** (`RULE_001`–`RULE_006` in `bankRules.config.json`) that runs before every model call.
   - **pgvector RAG retrieval** grounded in seeded **UCP 600 (Articles 1–39) and ISBP 821** knowledge chunks.
   - **4 specialized AI agents** (Clause Parser → Risk Analyser → Wording Generator → Report Generator) validated with strict Zod schemas.
3. **Zero-Soft-Clause Rewriting + Semantic Redlines**: The Wording Generator is explicitly instructed to *eliminate* soft-clause elements (never merely soften them), returning ICC-aligned replacement wording paired with plain-English rationales, UCP article citations, and interactive `diff-match-patch` redline comparisons.
4. **Bank-Grade Governance Built Into the Workflow**:
   - **Hard Sign-Off Gate**: Sessions cannot proceed to final report completion until every `HIGH`-risk clause is explicitly actioned or escalated.
   - **Dual-Role RM ↔ Compliance Loop**: `TRADE_RM` users are strictly scoped to their own sessions, while `COMPLIANCE_OFFICER` and `ADMIN` roles manage a centralized escalation queue, 30-day risk trends, AI acceptance/edit/rejection KPIs, and officer feedback metrics.
   - **Full Audit & Cost Telemetry**: Every workflow event is recorded in `AuditLog`, and every LLM call logs model, token count, and latency in `ApiUsageLog`.
5. **Transparent Local Demo Mode**: Supports full end-to-end workflow testing without an Anthropic API key using a visibly labeled deterministic local-rules engine (`DEMO_MODE=true` in development), plus idempotent `TEST-DATA-*` fixtures.

---

## 4. Key Benefits

- **For Trade RMs & Issuance Officers**: Cut pre-issuance clause scrutiny and applicant redlining time dramatically with real-time streamed risk findings, one-click ICC-compliant wording suggestions, side-by-side diffs, and ready-to-send negotiation notes.
- **For Trade Compliance Officers**: Gain a single escalation queue with full clause context, standardized resolution tracking, and live visibility into soft-clause frequency, risk trends, and AI performance metrics.
- **For Bank Risk & Operations Leaders**: Reduce preventable documentary discrepancies, enforce uniform UCP 600 and internal policy standards across teams, and maintain an audit-ready record of every decision and override—exportable as hardened PDF or Word (`.docx`) Scrutiny Reports.
- **For Corporate Applicants**: Receive faster issuance turnaround with clear, plain-English explanations of *why* a clause needs amendment and ready-to-accept replacement wording.

---

## 5. System Architecture

```mermaid
flowchart LR
  subgraph Client["Frontend (React 18 · Vite · Zustand · Tailwind)"]
    UI["Dashboard · New LC · Clause Review · Report · Compliance"]
  end

  subgraph API["Backend API (Node.js 20 · Express · TypeScript)"]
    Auth["JWT Auth + RBAC + Rate Limiter"]
    Routes["LC Sessions · Clauses · Compliance Routes"]
    Export["Export Service (Hardened Puppeteer PDF · docx)"]
  end

  subgraph Agents["4-Agent Pipeline (Claude Sonnet / Local Demo Rules)"]
    P["1. Clause Parser"] --> R["2. Risk Analyser"] --> W["3. Wording Generator"] --> Rep["4. Report Generator"]
  end

  subgraph Data["Data & Knowledge Layer (PostgreSQL 15 + pgvector)"]
    DB["Prisma ORM (Sessions · Clauses · Decisions · AuditLog · ApiUsageLog)"]
    RAG["pgvector Store (UCP 600 + ISBP 821)"]
    Rules["Bank Rules Engine (bankRules.config.json)"]
  end

  UI -- "Axios REST + Authenticated SSE" --> Auth --> Routes
  Routes --> Agents
  Routes --> Export --> DB
  Routes --> DB
  R --> RAG
  R --> Rules
  Agents --> DB
```

### SSE Streaming Flow (`/api/lc/sessions/:id/analyse`)

The analysis endpoint streams clause-by-clause results over Server-Sent Events using an authenticated `fetch()` stream in `useClauseReview.ts`, updating the Zustand store in real time as each clause is analysed:

1. Client sends `POST /api/lc/sessions/:id/analyse` with `Authorization: Bearer <token>`.
2. Server runs `riskAnalyser` (pgvector RAG + Bank Rules + Claude/Demo Rules) and `wordingGenerator` per clause, persists results, and emits `data: { clauseId, clauseIndex, analysis, alternatives }`.
3. Server emits `data: { type: "COMPLETE" }` when all clauses finish.

---

## 6. Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, Vite, TypeScript, Tailwind CSS, Zustand, Recharts, `diff-match-patch` |
| Backend | Node.js 20, Express, TypeScript, Zod, Helmet, `express-rate-limit` |
| Database | PostgreSQL 15 + `pgvector` extension (Prisma ORM) |
| AI Engine | Anthropic Claude API (`claude-sonnet-4-20250514`) + Deterministic Local Demo Mode |
| Auth | JWT (`jsonwebtoken`) + `bcryptjs` with Role-Based Access Control |
| Exports | Puppeteer (hardened PDF) & `docx` (Word `.docx`) |
| Monorepo | `pnpm` workspaces (`packages/shared`, `packages/backend`, `packages/frontend`) |

---

## 7. Quick Start

### Prerequisites
- **Node.js 20+**
- **pnpm 8+** (`npm install -g pnpm`)
- **PostgreSQL 15** with the `pgvector` extension enabled (`CREATE EXTENSION IF NOT EXISTS vector;`)
- **Anthropic API Key** *(optional for local workflow testing via `DEMO_MODE=true`)*

### 1. Install dependencies
```bash
pnpm install
```

### 2. Configure environment
```bash
cp .env.example packages/backend/.env
```

Edit `packages/backend/.env`:
```env
DATABASE_URL=postgresql://user:password@localhost:5432/lc_copilot
ANTHROPIC_API_KEY=sk-ant-...
DEMO_MODE=false
JWT_SECRET=your-super-secret-jwt-key-min-32-chars
JWT_EXPIRES_IN=8h
FRONTEND_URL=http://localhost:5173
PORT=3001
NODE_ENV=development
MAX_FILE_SIZE_MB=10
VECTOR_DIMENSIONS=1536
```

> **Demo Mode (No API Key Required):** Set `DEMO_MODE=true` with `NODE_ENV=development` and leave `ANTHROPIC_API_KEY` empty. The app runs with deterministic local parsing and rules and displays a demo-mode indicator banner. Demo results are for workflow testing only.

### 3. Run database migrations
```bash
pnpm db:migrate
```

### 4. Seed knowledge base, users & test fixtures
```bash
pnpm db:seed
```
Seeds UCP 600 (Articles 1–39) + ISBP 821 knowledge chunks, 3 demo users, and 1 sample LC session with 8 clauses.

To load repeatable workflow fixtures (pending review, compliance escalation, and completed report):
```bash
pnpm db:seed:testdata
```
`db:seed:testdata` is idempotent—rerunning it resets only the `TEST-DATA-*` fixtures to their starting state.

### 5. Start the application
```bash
pnpm dev
```
- **Backend API**: `http://localhost:3001` (health check: `GET /api/health`)
- **Frontend UI**: `http://localhost:5173`

---

## 8. Demo Credentials & Role-Based Access

| Role | Email | Password |
|---|---|---|
| Trade RM (`TRADE_RM`) | `trade.rm@bank.com` | `password123` |
| Compliance Officer (`COMPLIANCE_OFFICER`) | `compliance@bank.com` | `password123` |
| Admin (`ADMIN`) | `admin@bank.com` | `password123` |

| Capability | `TRADE_RM` | `COMPLIANCE_OFFICER` | `ADMIN` |
|---|:---:|:---:|:---:|
| Create LC session & analyse clauses | ✓ | ✓ | ✓ |
| View & act on own sessions | ✓ | ✓ | ✓ |
| View & act on **all** sessions | ✗ | ✓ | ✓ |
| Record decisions, escalate, export PDF/DOCX | ✓ | ✓ | ✓ |
| Compliance Dashboard & resolve escalations | ✗ | ✓ | ✓ |

---

## 9. AI Agents & Bank Policy Rules

### AI Agents
| Agent | Model | Temp | Responsibility |
|---|---|---:|---|
| `clauseParser` | `claude-sonnet-4-20250514` | `0.1` | Segment raw LC text into 11 typed UCP 600 clauses |
| `riskAnalyser` | `claude-sonnet-4-20250514` | `0.2` | Combine pgvector RAG + bank rules to classify risk & detect soft clauses |
| `wordingGenerator` | `claude-sonnet-4-20250514` | `0.4` | Draft 1–2 bank-safe, ICC-aligned alternative wordings |
| `reportGenerator` | `claude-sonnet-4-20250514` | `0.3` | Synthesize formal executive LC Scrutiny Reports |

### Extending Bank Policy Rules
Add or edit rules in `packages/backend/src/rules/bankRules.config.json`:
```json
{
  "rules": [
    {
      "id": "RULE_007",
      "name": "Custom Policy Rule",
      "description": "What this policy checks for",
      "severity": "HIGH",
      "patterns": ["literal phrase", "regex [0-9]+ pattern"]
    }
  ]
}
```
Patterns support case-insensitive regex and literal matching and are injected into `riskAnalyser` before every LLM call.

---

## 10. Key API Endpoints

| Group | Endpoint | Description |
|---|---|---|
| **Health** | `GET /api/health` | Service status + `analysisMode` (`AI` \| `DEMO_RULES` \| `UNCONFIGURED`) |
| **Auth** | `POST /api/auth/login`, `POST /api/auth/refresh` | Authenticate & refresh JWT |
| **Sessions** | `POST /api/lc/sessions`, `GET /api/lc/sessions`, `GET /api/lc/sessions/:id` | Create, list, and fetch LC sessions |
| **Analysis** | `POST /api/lc/sessions/:id/parse`, `POST /api/lc/sessions/:id/analyse` | Segment clauses & stream risk/wording analysis (SSE) |
| **Reports** | `GET /api/lc/sessions/:id/report`, `.../export/pdf`, `.../export/docx` | Generate Scrutiny Report & export PDF/DOCX |
| **Status** | `PATCH /api/lc/sessions/:id/status` | Update session status (`COMPLETED`, etc.) |
| **Clauses** | `POST /api/clauses/:id/decision`, `.../escalate`, `.../feedback` | Record decision, escalate to Compliance, rate AI |
| **Compliance** | `GET /api/compliance/dashboard`, `POST /api/compliance/escalations/:id/resolve` | Compliance KPIs & escalation resolution (`COMPLIANCE_OFFICER` / `ADMIN`) |

---

## 11. Project Structure

```text
lc-copilot/
├── PRD.md                     # Product Requirements Document
├── DESIGN.md                  # UI Design System & Improvement Log
├── packages/
│   ├── shared/                # Shared TypeScript types, enums & Zod schemas
│   ├── backend/src/
│   │   ├── agents/            # 4 AI agents + demo/live mode router
│   │   ├── rag/               # pgvector store, embeddings & UCP 600/ISBP 821 seed
│   │   ├── rules/             # Deterministic bank policy engine + config
│   │   ├── routes/            # Auth, LC session, clause & compliance routes
│   │   ├── middleware/        # JWT auth/RBAC, AuditLog, error handler
│   │   ├── services/          # Session orchestration, feedback, PDF/DOCX export
│   │   └── prisma/            # Schema, migrations, base seed & testdata seed
│   └── frontend/src/
│       ├── pages/             # Dashboard, NewLCReview, ClauseReview, ScrutinyReport, ComplianceDashboard
│       ├── components/        # Layout, LC redline/upload/UCP components, report & shared UI
│       ├── hooks/             # useLCSession, useClauseReview (SSE), useExport
│       ├── store/             # Zustand state store
│       └── api/               # Axios client & payload mappers
├── pnpm-workspace.yaml
└── package.json
```
