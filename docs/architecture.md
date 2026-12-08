# FinAgent Architecture

## Repository Layout

```text
.
├── api/index.js                  # Thin Vercel serverless entry exporting server/app.js
├── server.js                     # Thin local HTTP entry reading server/config/env.js
├── server/
│   ├── app.js                    # Express composition root (middleware + routers)
│   ├── config/                   # Centralized env validation (env.js), open demo & BQ contract
│   ├── middleware/               # Access/auth, demo guards, rate limiting, read cache, headers, errors
│   ├── routes/                   # 9 domain routers (health, reconciliation, analytics, exports, imports, cases, close, intake, memory)
│   ├── services/                 # Domain & agent logic (case-service, case-agent, case-outreach, case-gmail, firm-close, close-pack, client-intake, reconciliation, seed-demo)
│   ├── stores/                   # SQLite & Redis persistence adapters (case-store, import-store, review-store, client-registry-store)
│   ├── workers/                  # Async runners (import-worker, import-runner, outreach-worker)
│   ├── ai/                       # Gemini REST & grounded template services (aiService, ai-templates, ai-cli)
│   └── ingest/                   # Workbook parsing and normalization (parseFile, import-processing)
├── pipeline/                     # Python ingestion, GST scorer, SQL view migrations, and pytest suite
├── src/
│   ├── main.jsx, App.jsx, ...    # Root router, session gate, workspace entry shell
│   ├── features/                 # Domain-grouped frontend views (reconciliation, cases, close, imports, reports, vendors, landing, docs)
│   └── shared/                   # Shared UI primitives, API client, theme, brand, routes, hooks
├── tests/                        # Domain-grouped suites: api/, agent/, ingest/, ui/, browser/, e2e/
└── docs/                         # architecture.md, operations.md, decisions.md, evaluation.md, DESIGN.md, HOMINGO_SUBMISSION.md
```

## Component Diagram

```mermaid
flowchart LR
  Browser["Browser (React + Vite SPA)"] -->|"/api/*"| Entry["Express server.js / Vercel api/index.js"]
  Entry --> App["server/app.js"]
  App --> MW["server/middleware/* (access, cors, headers, cache, rate-limit)"]
  MW --> Routes["server/routes/* (9 domain routers)"]

  Routes --> Recon["reconciliation-service"]
  Routes --> Cases["case-service + close + intake + memory"]
  Routes --> Imports["import-service (local writable only)"]
  Routes --> AI["server/ai/aiService.js"]

  Cases --> Agent["case-agent (5-step read-only tool loop)"]
  Cases --> Outreach["case-outreach + outreach-worker"]
  Imports --> Worker["import-worker / import-runner"]

  Recon --> BQ[("BigQuery (gst_notices)")]
  Recon --> ImpStore[("SQLite (imports.sqlite)")]
  Cases --> CaseStore[("SQLite (cases.sqlite)")]
  Routes --> RevStore[("SQLite or Redis (reviews)")]
  AI --> Gemini["Gemini REST v1beta / Rules fallback"]
  Agent --> Gemini
  Worker --> Py["Python pipeline/ (scorer + CSV/XLSX parser)"]
  Outreach --> Mail["Simulated Mailbox or Gmail REST"]
```

## Case Lifecycle

Derived from `server/services/case-service.js`:

```mermaid
stateDiagram-v2
  [*] --> open: POST /api/cases when unverified
  [*] --> awaiting_ca_signoff: POST /api/cases when CLEAN_MATCH + both source IDs

  open --> open: appendEvidence / investigate (still unverified)
  open --> awaiting_ca_signoff: appendEvidence / investigate (verified CLEAN_MATCH + both IDs)

  awaiting_ca_signoff --> open: newer source snapshot unverified (cancels queued outreach)
  awaiting_ca_signoff --> closed: POST /api/cases/:id/sign-off by CA with matching expected_version

  closed --> awaiting_ca_signoff: newer verified snapshot appended (version + 1 unsigned, historical signoffs kept)
  closed --> open: newer unverified snapshot appended (version + 1)

  note right of open
    Stale expected_version -> 409 CASE_EVIDENCE_CHANGED
    Non-CA sign-off -> 403 CASE_SIGNOFF_FORBIDDEN
    Unverified sign-off -> 422 CASE_NOT_VERIFIED
  end note
```

## Outreach Message Lifecycle

Derived from `server/services/case-outreach.js` (`case_outbox.state` and `case_outreach` lifecycle):

```mermaid
stateDiagram-v2
  [*] --> queued: POST /api/cases/:id/outreach by CA (creates first + reminder rows)

  queued --> sending: Worker claims job (active approval, no reply, evidence unchanged)
  queued --> canceled: approval_withdrawn / reply_received / evidence_changed / mailbox_scope_changed / approval_window_expired / delivery_bounced
  queued --> needs_review: preflight_unavailable (preflight throws before claim)

  sending --> sent: mailbox deliver() returns provider_id + thread_id (starts reply poll / 48h reminder escalation timer)
  sending --> needs_review: delivery_uncertain (deliver throws or stale sending > 60s across restart)

  sent --> needs_review: delivery_bounced (checkThread bounce detected; pending reminder canceled)

  note right of sent
    Post-send polling on case_outreach:
    reply found -> reply_id set, reminder canceled (reply_received)
    escalation_at reached without reply -> escalated_at set
  end note
```
