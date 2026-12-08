# FinAgent

FinAgent (formerly DecisionForge) reconciles Purchase Register invoices against GSTR-2B, isolates data-quality exceptions, groups Input Tax Credit exposure by supplier risk, and supports human-approved agent case investigation and CA close-pack sign-off. The React + Vite web application (`/`, `/docs`, `/#/dashboard`, `/sign-in`), Node.js Express backend (`server/app.js`), and Python ingestion/scoring pipeline can run locally or on separate cloud/serverless targets.

## Quick Start (Interactive Demo — No Token Required)

Requires Node.js 24, Python 3.12, and SQLite 3.39+.

```sh
npm ci
python -m pip install -r pipeline/requirements.txt
npm run build
npm run demo:agent
```

Open the printed `http://127.0.0.1:<port>/#/close` URL directly. `npm run demo:agent` starts in synthetic `AUTH_MODE=open` mode (`judge` session, simulated mailbox, scripted planner, and **Reset demo** control). Production deployments use `AUTH_MODE=token` by default.

## Scripts

- `npm run server` / `npm run dev` — Run Express API (`:3001`) and Vite dev server (`:3000`, proxying `/api`)
- `npm run build` — Build frontend bundle into `dist/`
- `npm run start` — Start Express server (`server.js`)
- `npm run lint` / `npm run typecheck` — Run ESLint and strict JS `tsc --noEmit`
- `npm test` — Run Node (`tests/{api,agent,ingest,ui,e2e}`) and Python (`pytest`) suites
- `npm run test:browser` — Run Chrome browser end-to-end tests (set `CHROME_PATH` if non-default)
- `npm run test:demo` / `npm run test:pilot` — Run interactive Chrome demo and HTTPS pilot smoke suites
- `npm run demo:agent -- --smoke` — Verify seeded synthetic close-board cases

## Project Structure

- `server.js`, `api/index.js` — Thin HTTP and Vercel serverless entry points
- `server/` — Composition (`app.js`), centralized env config (`config/`), middleware, domain routers (`routes/`), services, stores, workers, AI adapters (`ai/`), and ingestion helpers (`ingest/`)
- `src/` — Root shell plus domain-grouped `src/features/` and `src/shared/`
- `pipeline/` — Python CSV/XLSX parser, canonical GST reconciler, BigQuery loader, and pytest suite
- `tests/` — Domain-organized `api/`, `agent/`, `ingest/`, `ui/`, `browser/`, and `e2e/` suites

## Documentation

- [Architecture & State Diagrams](docs/architecture.md)
- [OpenAPI 3.1 Contract](docs/api/openapi.yaml) | [API Errors](docs/api/errors.md) | [API Changelog](docs/api/CHANGELOG.md)
- [Operations, Env Config & Runbook](docs/operations.md)
- [Agent Evaluation & Pilot Protocol](docs/evaluation.md)
- [Technical Decisions Log](docs/decisions.md)
- [Design System & Brand Tokens](docs/DESIGN.md)
- [Homingo Submission Notes](docs/HOMINGO_SUBMISSION.md)

## License

FinAgent is licensed under the [MIT License](LICENSE).

### Third-party assets

Runtime frontend, font, icon, and backend packages declare the following licenses in their installed `package.json` metadata (or bundled font license files):

- **Fonts (NPM & bundled):** `@fontsource-variable/fraunces` (`OFL-1.1`), `@fontsource/ibm-plex-mono` (`OFL-1.1`), `@fontsource/ibm-plex-sans` (`OFL-1.1`), plus self-hosted `Cormorant Garamond`, `Manrope`, and `Noto Sans Devanagari` under `public/fonts/OFL-*.txt` (SIL Open Font License 1.1).
- **Icons & UI / 3D / Charts:** `material-symbols` (`Apache-2.0`), `lucide-react` (`ISC`), `react` / `react-dom` (`MIT`), `three` (`MIT`), `@react-three/fiber` (`MIT`), `@react-three/drei` (`MIT`), `recharts` (`MIT`), `lenis` (`MIT`).
- **Backend & Data Packages:** `@google-cloud/bigquery` (`Apache-2.0`), `express` (`MIT`), `cors` (`MIT`), `csv-parse` (`MIT`), `multer` (`MIT`), `pdfkit` (`MIT`).
- **Animation (`gsap`):** `gsap` (`3.15.1`) is governed by its own non-MIT custom license declared as `"Standard 'no charge' license: https://gsap.com/standard-license."` rather than an OSI open-source license; review those terms before commercial redistribution.
