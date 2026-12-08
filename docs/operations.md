# FinAgent Operations & Runbook

*Backwards-compatibility naming note:* `DECISIONFORGE_*` environment variables, BigQuery project/dataset names (`decisionforge-501312.gst_notices`), internal SQLite filenames (`imports.sqlite`, `cases.sqlite`), and historical clone identifiers keep their existing names so deployments do not break.

## Capabilities & Verification Status

- **Gemini (`gemini-3.5-flash-lite` live verified):** The default model is `gemini-3.5-flash-lite` over Gemini REST `v1beta` with `x-goog-api-key` auth (supports valid `AIza...` and `AQ.` Gemini API keys; `gemini-2.5-flash` returns HTTP `404` for new callers, and `Authorization: Bearer` returns `401`). `node scripts/check-providers.cjs` returned `{"gemini_tool_call":"verified","gmail_sender_identity":"unconfigured"}`, and live `x-goog-api-key` calls are verified across model listing (`GET /v1beta/models`), plain `generateContent`, Chrome UI 5-step `MISSING_IN_2B` case investigation (all 5 steps `source: "gemini"` in Invoice Detail), Chrome UI English/Hindi grounded drafts (`provenance.source: "gemini"` for `vendor` and `client`), and the Python CLI (`source: "gemini"`). When `GEMINI_API_KEY` is unset or unreachable, investigations fall back to deterministic rules and drafts fall back to grounded templates.
- **BigQuery (`decisionforge-501312.gst_notices`, read-only verified):** Verified read-only via Application Default Credentials (`purchase_register_raw`: 485 rows, `gstr2b_raw`: 453 rows, `reconciliation_risk_ranked`: 505 rows, `reconciliation_summary_by_client`: 20, `vendor_compliance_summary`: 80) and across all BigQuery-backed UI routes in Chrome (`Dashboard`, `Risk Analysis`, `Ledger`, `Mismatch Review`, `Vendor Management`, `Reports`). Without BigQuery configured, every screen serves seeded local data in open mode.
- **Open mode (`AUTH_MODE=open`, synthetic data only):** Explicit opt-in for judge/evaluation workspaces (`AUTH_MODE=token` stays the production default, with Firebase/SSO planned to replace `server/middleware/access.js`). In open mode the server requires `ACCESS_USERS_JSON` to be unset/empty (refusing startup otherwise), auto-seeds `data/purchase_register_500.csv`, `data/gstr2b_500.csv`, and the three scripted Close Board cases into local SQLite, forces the simulated mailbox even if `CASE_GMAIL_*` vars are set, denies admin routes (`/api/cache-stats`), caps uploads at 1 MiB, and adds `POST /api/demo/reset`.
- **Writable server requirement for agent workflow (not Vercel):** Vercel serves the landing page (`/`, `/docs`) and read-only BigQuery reconciliation screens (`GET /api/clients`, `/api/reconciliation`, `/api/analytics/*`, `/api/vendor-summary`, `/api/data-quality`, `/api/exports`, `/api/communication/draft`). The case, outreach, close-pack, and local-import workflows depend on writable SQLite and Python workers and require a persistent Node+Python server.
- **Demo planner & mailbox (scripted/simulated):** The interactive demo (`npm run demo:agent`) and Chrome demo test (`npm run test:demo`) use a scripted 5-step planner (`Scripted`) and simulated mailbox (otherwise live open-mode runs use `GEMINI_API_KEY` when reachable and fall back to deterministic rules and templates if unavailable). No MCP servers are used by the agent workflow.
- **Gmail (unverified live):** Real Gmail delivery, threading, and reply polling have not been verified against a live inbox (`gmail_sender_identity: "unconfigured"` in provider checks; tested only with fixture/simulated transports).
- **Imports (local-only):** Purchase Register and GSTR-2B file uploads run strictly in the local Express/SQLite/Python workspace (`DECISIONFORGE_TENANT`, disabled on Vercel and demo mode) and do not write into BigQuery.
- **Benchmark timings (unverified):** `GET /api/benchmark` serves checked-in static figures from `data/benchmark_results.csv` (pandas vs. cuDF timings) that are not live-measured or independently verified.

## Local Token Setup & Configuration

Use Node.js 24 and Python 3.12 with SQLite 3.39 or later. From the repository root:

```sh
npm ci
python -m pip install -r pipeline/requirements.txt xlwt
```

Copy `.env.example` to `.env`. Generate one random bearer token and a separate digest for the server:

```sh
node -e "const c=require('node:crypto'), token=c.randomBytes(32).toString('base64url'); console.log({ token, token_sha256: c.createHash('sha256').update(token).digest('hex') })"
```

Set `ACCESS_USERS_JSON` to a one-line JSON array. Each entry has `token_sha256`, a case-sensitive `tenant` identifier, an array of uppercase client GSTINs in `clients`, and an optional Boolean `admin`. Give each firm its raw token over a secure channel. Store only the digest in the environment. Assign a GSTIN to one firm. Administrators can read cache diagnostics. A new client must already be on the firm's allowlist before local onboarding.

For case access, add a stable `user_id` to each member’s token entry and issue each member their own token. User IDs are scoped to the firm. Existing firm tokens can continue to use the other routes. The case API is available in the writable local deployment and stores data in `data/local-cases` by default. Set `DECISIONFORGE_CASE_DIR` to use a different persistent directory.

### Case, Outreach, Board & Client Intake Workflows

- `POST /api/cases` accepts `{ "reconciliation_id": "…" }`. It opens a case owned by the caller, or returns the existing case. Cases with a known filing period have a close period ID scoped to the firm and client.
- `GET /api/cases/:id` returns the case and its evidence timeline to named members who are authorized for the client.
- `POST /api/cases/:id/evidence` accepts an integer `expected_version`. It reads the same reconciliation record again and appends a snapshot if the evidence changed. A stale version returns HTTP 409. Review the latest snapshot before retrying.
- `POST /api/cases/:id/sign-off` accepts the reviewed `expected_version` and requires a named user with `"case_role": "ca"`. It rechecks the source before signing. A verified match needs both source row IDs. Changed evidence invalidates the pending sign-off, and a later refresh preserves the history of previously signed versions.
- `POST /api/cases/:id/investigate` runs a bounded multi-step agent loop (max 5 steps, 8-second per-step cap, shared 30-second deadline) in Invoice Detail using strictly allow-listed read-only tools (`inspect_statement`, `compare_invoice`, `inspect_outreach`, `get_case_summary`, `get_vendor_history`, `get_prior_period_status`) plus `propose_next_action`. The loop can never send mail, sign off, close, or mutate a case — it only reads and proposes actions that a human approves. Every step (step number, tool, validated args, summary, and provenance `gemini`/`scripted`/`rules`) is persisted with the run, `case_events`, and signed close packs. If Gemini is unavailable, errors mid-loop, or returns an invalid/out-of-scope/mutating tool or non-empty/`__proto__` arguments, the loop falls back to deterministic rules. The local worker wakes on a correlated reply and rechecks waiting cases at five-minute intervals when the observed evidence and outreach state change.
- After outreach starts, the investigation trace includes an outreach status check. The planner receives delivery and approval states and whether a reply was recorded. The message body, addresses, and provider IDs stay out of the model request. Provider calls enforce an 8-second per-step timeout and share a 30-second planning deadline.
- A CA can approve one exact email and one reminder in Invoice Detail. Configure a dedicated Gmail sender with send and read access using `CASE_GMAIL_TENANT`, `CASE_GMAIL_SENDER`, and a comma-separated `CASE_GMAIL_RECIPIENTS` test allowlist. Provide `CASE_GMAIL_REFRESH_TOKEN`, `CASE_GMAIL_OAUTH_CLIENT_ID`, and `CASE_GMAIL_OAUTH_CLIENT_SECRET` for renewal, or `CASE_GMAIL_ACCESS_TOKEN` for a short test session. The worker verifies the mailbox identity, checks statement coverage and evidence versions, and pauses ambiguous deliveries for review. Live Gmail integration is unverified; use synthetic cases and controlled inboxes for evaluation. [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server)
- A CA can withdraw queued outreach while Gmail is being verified. Once the send request starts, check any uncertain delivery in the mailbox before taking further action. The worker holds these deliveries for manual review after a restart.
- When a local import finishes reconciliation, the worker rechecks existing cases for that client and filing period. Fresh evidence cancels queued outreach while the CA reviews the new version. If the first email reaches the reminder deadline without a delivery attempt, both messages expire.
- Open **Case event history** to see recorded approvals, message transitions, replies, evidence versions, handoffs and sign-off. New signed close packs include the full event history.
- Open **Firm Close Board** to assign a GSTIN and filing period to an authorized owner and CA reviewer, track the latest local inputs, and hand cases to other associates with a note. Numbers appear once the latest local register and statement have completed reconciliation together.
- **Review import exceptions** lists quarantined and failed local imports. Open the receipt to inspect the issue and upload a corrected file. A failed or quarantined latest file blocks financial ledger and export reads for the selected client scope until a replacement reconciles.
- Open **Review close pack** to inspect both local source imports and their reconciled rows. The assigned CA reviewer can sign the exact snapshot, with a written carry-forward decision if it contains outstanding work. Download any signed version as a readable PDF or as the original JSON working paper.
- Use **Group open work by supplier** to review the visible cases for one supplier within a single client and filing period. The board shows ranked cases per period. Each email and reminder still requires approval from its invoice case.
- An internal duplicate case keeps the original extra claim. After the preparer uploads a corrected register, the worker can verify removal when one remaining claim matches the anchored GSTR-2B row. A CA signs the new evidence. A new receipt for that same row requires a new sign-off.
- In **Data Quality Flags**, open an invoice with an unknown amount and investigate it. A CA can review the suggested document selection and create a scoped upload link. If the corrected source produces one clean match against the same unaffected source row and receipt, the worker links that result to the existing case for CA sign-off.
- Set `DECISIONFORGE_INTAKE_ORIGIN` to the app’s public HTTPS origin, or `http://localhost:3000` for local testing. Use the writable deployment for the firm configured in `DECISIONFORGE_TENANT`. A CA can create and revoke a seven-day link for selected documents from **Document requests**. The client can upload only to the selected GSTIN and period.
- In a firm with named users, only a CA can approve a reusable column mapping. Each version is scoped to a client and the exact file headers. Associates can still map and commit individual imports.
- In **Firm memory for this client**, a CA can record or retire a supplier address and approve a structured playbook for an exception type. Record the source used to verify the address or approve the workflow. A queued email is held if its approved contact changes.

## Environment Reference

| Variable | Use |
|---|---|
| `AUTH_MODE` | Off (`token`) by default for production security. Set to `open` strictly for synthetic public demo evaluations (requires `ACCESS_USERS_JSON` empty; Firebase/SSO is planned to replace `server/middleware/access.js`). |
| `DEMO_MODE` | Set to `true` for labeled fixtures. To see a demo client, include `07FTCJJ3204D7Z5` in the demo token's allowlist. Imports, exports and review writes are disabled in demo mode. |
| `BIGQUERY_PROJECT_ID`, `BIGQUERY_DATASET` | Live BigQuery project and dataset. Leave `BIGQUERY_PROJECT_ID` unset or empty to disable BigQuery so `/api/clients` and local-source routes serve local SQLite data cleanly. |
| `BIGQUERY_CREDENTIALS` | One-line service account JSON for the Node SDK. Required on Vercel. Application Default Credentials work locally, including `GOOGLE_APPLICATION_CREDENTIALS` when set in the shell. |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini API key and optional model override. The key goes in the provider header. Drafts identify whether Gemini or a rule-based template produced them. |
| `PORT`, `CORS_ORIGIN` | Local Node port, default 3001. Same-origin API access is the default. Set an exact origin when a trusted frontend runs separately. |
| `DECISIONFORGE_TENANT` | Tenant allowed to use local imports on this instance, default `local`. |
| `DECISIONFORGE_DATA_DIR`, `DECISIONFORGE_IMPORT_DIR`, `DECISIONFORGE_REVIEW_DIR`, `DECISIONFORGE_CASE_DIR` | Optional local data and SQLite paths. Import, review and case directories default to subdirectories of `data/`. |
| `DECISIONFORGE_PENDING_INTAKE_DAYS` | Retain an uncommitted client upload for 30 days by default. Set 1–365 days. Expiry clears the staged document and preserves the receipt. |
| `DECISIONFORGE_PYTHON` | Optional Python interpreter override for import workers. |
| `REVIEW_REDIS_REST_URL`, `REVIEW_REDIS_REST_TOKEN` | Optional Vercel review store. Use a dedicated, private HTTPS Redis REST service that supports JSON command arrays via POST. |

## Development, Pilot, Backup & Offboarding

Run backend and Vite dev server in separate terminals and open `http://localhost:3000`:

```sh
npm run server
npm run dev
```

Vite proxies `/api` to port 3001 (`vite.config.mjs`). Sign in with the raw firm token (retained in browser `sessionStorage` until sign-out).

### Run the built pilot app

Set `DECISIONFORGE_SERVE_WEB=true` in the backend environment, set `DECISIONFORGE_BIND_HOST=127.0.0.1`, and use a local HTTPS reverse proxy when enabling remote client links. Configure a persistent data directory and matching `DECISIONFORGE_INTAKE_ORIGIN`:

```sh
npm run build
npm run start
npm run test:pilot
node --env-file-if-exists=.env scripts/check-providers.cjs
```

`GET /api/local-ready` checks writable local storage and runs the Python reconciliation worker with empty synthetic fixtures. `GET /api/ready` checks the warehouse separately. Use the [paired pilot protocol and scorecard](evaluation.md#run-a-paired-pilot) to record independent CA review and compare manual vs. agent workflows.

### Back up and restore a local firm workspace

Stop the backend before taking a production backup so the databases reflect one consistent workflow snapshot:

```sh
node --env-file-if-exists=.env scripts/local-state.cjs backup path/to/new-backup
node scripts/local-state.cjs restore path/to/new-backup path/to/new-restored-data
```

Restore creates a new data directory, checks file hashes and SQLite integrity, holds queued and uncertain sends for manual review, and revokes old upload links. Keep mailbox credentials disabled during the drill and verify `restored-from.json`.

### Offboard a client from local records

Take an offline backup first, then remove the client from a new directory and record counts in `client-offboarding.json`:

```sh
node scripts/client-offboarding.cjs <verified-backup> <new-data-directory> <firm-id> <client-gstin>
```

Remove the client from `ACCESS_USERS_JSON`, verify retained clients still open, and apply retention schedules separately to older archives, warehouse rows, mailbox copies, and exported working papers.

## Verification & Data Operations

```sh
npm run lint
npm run typecheck
npm run build
npm test
npm run test:browser
npm run test:demo
npm run test:pilot
npm run demo:agent -- --smoke
npm audit --audit-level=moderate
```

- Set `DECISIONFORGE_SCREENSHOT_TOKEN` and run `npm run screenshots -- <output-dir>` to capture authenticated UI views while running locally.
- Staging loader verification: `python pipeline/load_bq_data.py --project audit-fixture --dataset audit_staging --pr data/purchase_register_500.csv --gstr2b data/gstr2b_500.csv`.
- View migration SQL review: `python scripts/recreate_all_views.py` and [docs/decisions.md](decisions.md).
- See [docs/evaluation.md](evaluation.md) for agent evaluation results and scenarios.
