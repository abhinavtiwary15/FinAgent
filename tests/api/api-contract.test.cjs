const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { BigQuery } = require('@google-cloud/bigquery');

const { createApp } = require('../../server/app');
const { validateSchema } = require('../../server/contracts/validator');
const schemas = require('../../server/contracts/schemas.json');
const { ROUTE_DEFINITIONS } = require('../../server/routes/registry');

const sha256 = value => createHash('sha256').update(value).digest('hex');

const CLIENT_A = '27AAAAA0000A1Z5';
const CLIENT_B = '29BBBBB1111B2Z6';
const VENDOR = '07CCCCC2222C1Z3';

const TOKEN_CA = 'contract-ca-token-' + 'a'.repeat(16);
const TOKEN_ASSOC = 'contract-assoc-token-' + 'b'.repeat(16);
const TOKEN_ADMIN_B = 'contract-other-tenant-' + 'c'.repeat(16);

function toOpenApiPath(def) {
  return (def.openapiPath || def.path).replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

async function startServer(t, envOverrides, appOptions = {}) {
  const prevEnv = { ...process.env };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'finagent-contract-test-'));
  for (const [key, val] of Object.entries(envOverrides)) {
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  process.env.DECISIONFORGE_DATA_DIR = dir;
  process.env.DECISIONFORGE_IMPORT_DIR = path.join(dir, 'imports');
  process.env.DECISIONFORGE_CASE_DIR = path.join(dir, 'cases');
  process.env.DECISIONFORGE_REVIEW_DIR = path.join(dir, 'reviews');

  const app = createApp(appOptions);
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  t.after(async () => {
    app.locals.close?.();
    await new Promise((resolve, reject) => server.close(err => (err ? reject(err) : resolve())));
    process.env = prevEnv;
    await fs.rm(dir, { recursive: true, force: true });
  });

  return { base: `http://127.0.0.1:${port}`, app };
}

function validateAgainstOpenApi(def, status, body) {
  const respSchema = def.responses[status];
  assert.ok(respSchema, `Unexpected HTTP ${status} for ${def.method.toUpperCase()} ${toOpenApiPath(def)}`);
  const check = validateSchema(respSchema, body, schemas.$defs);
  assert.equal(check.valid, true, `Schema mismatch on ${def.method.toUpperCase()} ${toOpenApiPath(def)} (${status}): ${check.errors.map(e => e.message).join('; ')}`);
}

test('all OpenAPI 3.1 documented routes validate headers, happy paths, bad input, no auth, and wrong tenant', { timeout: 60000 }, async t => {
  const recA = '1'.repeat(64);
  const recB = '2'.repeat(64);
  const bqRows = [
    {
      reconciliation_id: recA,
      client_gstin: CLIENT_A,
      vendor_gstin: VENDOR,
      vendor_name: 'Alpha Components Pvt Ltd',
      invoice_number: 'INV-101',
      pr_invoice_date: '2026-03-05',
      filing_period: '2026-03',
      invoice_id: 'pr-1',
      gstr2b_id: null,
      pr_total_itc_claimed: 1800,
      b_itc_available: 0,
      itc_at_risk: 1800,
      mismatch_type: 'MISSING_IN_2B',
      risk_label: 'HIGH',
      scored_at: '2026-04-01T00:00:00.000Z',
    },
    {
      reconciliation_id: recB,
      client_gstin: CLIENT_B,
      vendor_gstin: VENDOR,
      vendor_name: 'Beta Trading',
      invoice_number: 'INV-202',
      pr_invoice_date: '2026-03-06',
      filing_period: '2026-03',
      invoice_id: 'pr-2',
      gstr2b_id: '2b-2',
      pr_total_itc_claimed: 500,
      b_itc_available: 500,
      itc_at_risk: 0,
      mismatch_type: 'CLEAN_MATCH',
      risk_label: 'NONE',
      scored_at: '2026-04-01T00:00:00.000Z',
    },
  ];

  t.mock.method(BigQuery.prototype, 'query', async ({ query = '', params = {} }) => {
    const scope = Array.isArray(params.authorized_clients) ? params.authorized_clients : [];
    const scoped = bqRows.filter(r => scope.includes(r.client_gstin));
    if (query.includes('client_registry')) {
      return [[]];
    }
    if (query.includes('reconciliation_summary_by_client')) {
      return [scope.map(gstin => ({
        client_gstin: gstin,
        total_invoice_count: 1,
        risk_count: gstin === CLIENT_A ? 1 : 0,
        total_itc_at_risk: gstin === CLIENT_A ? 1800 : 0,
        missing_in_2b_count: gstin === CLIENT_A ? 1 : 0,
        amount_mismatch_count: 0,
        timing_difference_count: 0,
        duplicate_claim_count: 0,
        missing_in_register_count: 0,
        clean_match_count: gstin === CLIENT_B ? 1 : 0,
      }))];
    }
    if (query.includes('GROUP BY vendor_gstin')) {
      return [[{ vendor_gstin: VENDOR, vendor_name: 'Alpha Components Pvt Ltd', total_invoices: 1, clean_matches: 0, missing_in_2b: 1, amount_mismatches: 0, timing_differences: 0, duplicate_claims: 0, total_itc_at_risk: 1800, match_rate: 0 }]];
    }
    if (query.includes('GROUP BY filing_period')) {
      return [[{ filing_period: '2026-03', total_invoices: 1, mismatch_count: 1, total_itc_at_risk: 1800, critical_count: 0, high_count: 1 }]];
    }
    if (query.includes('GROUP BY client_gstin')) {
      return [[{ client_gstin: scope[0], total_invoices: 1, risk_count: 1, total_itc_at_risk: 1800, missing_in_2b: 1, amount_mismatch: 0, timing_diff: 0, duplicate: 0 }]];
    }
    if (query.includes('gstr2b_raw')) {
      return [[{ f0_: 1 }]];
    }
    if (query.includes('data_quality_flags') && !query.includes('CURRENT_TIMESTAMP')) {
      return [[]];
    }
    if (query.includes('CURRENT_TIMESTAMP()')) {
      return [[{ snapshot_at: '2026-04-01T00:00:00.000Z', rows: scoped }]];
    }
    if (params.reconciliation_id || params.id) {
      const targetId = params.reconciliation_id || params.id;
      return [scoped.filter(r => r.reconciliation_id === targetId)];
    }
    if (query.includes('COUNT(*) OVER ()')) {
      return [scoped.map(r => ({ ...r, result_count: scoped.length }))];
    }
    if (query.includes('COUNT(*) AS total')) {
      return [[{ total: scoped.length }]];
    }
    return [scoped.slice(0, 1)];
  });

  const accessUsers = JSON.stringify([
    { token_sha256: sha256(TOKEN_CA), tenant: 'firm-a', clients: [CLIENT_A], user_id: 'ca-a', case_role: 'ca', admin: true },
    { token_sha256: sha256(TOKEN_ASSOC), tenant: 'firm-a', clients: [CLIENT_A], user_id: 'assoc-a', case_role: 'associate' },
    { token_sha256: sha256(TOKEN_ADMIN_B), tenant: 'firm-b', clients: [CLIENT_B], user_id: 'ca-b', case_role: 'ca', admin: true },
  ]);

  const { base } = await startServer(t, {
    AUTH_MODE: 'token',
    DEMO_MODE: 'false',
    ACCESS_USERS_JSON: accessUsers,
    DECISIONFORGE_TENANT: 'firm-a',
    DECISIONFORGE_INTAKE_ORIGIN: 'http://127.0.0.1:3000',
    BIGQUERY_PROJECT_ID: 'contract-bq-fixture',
    BIGQUERY_DATASET: 'gst_notices',
    GEMINI_API_KEY: '',
  }, {
    caseMailbox: {
      allows: (_tenant, recipient) => recipient.endsWith('@example.test'),
      send: async () => ({ id: 'msg-1', threadId: 'thread-1' }),
      checkThread: async () => ({ reply: null, bounce: false }),
    },
  });

  const defsByKey = new Map(
    ROUTE_DEFINITIONS.filter(d => !d.optional).map(d => [`${d.method.toUpperCase()} ${toOpenApiPath(d)}`, d])
  );
  const covered = new Set();

  async function callApi(routeKey, relPath, { token = null, prefix = '/api/v1', method = 'GET', body, headers = {}, expect2xx = false } = {}) {
    const reqHeaders = { ...headers };
    if (token && !reqHeaders.Authorization) reqHeaders.Authorization = `Bearer ${token}`;
    const opts = { method, headers: reqHeaders };
    if (body instanceof FormData) {
      opts.body = body;
    } else if (body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(`${base}${prefix}${relPath}`, opts);
    assert.equal(res.headers.get('x-api-version'), '1', `Missing X-API-Version on ${prefix}${relPath}`);
    assert.ok(res.headers.get('x-request-id'), `Missing X-Request-Id on ${prefix}${relPath}`);
    const payload = await res.json();
    if (res.status >= 400) {
      assert.equal(payload.request_id, res.headers.get('x-request-id'), `Missing error request_id on ${prefix}${relPath}`);
    }
    if (expect2xx) {
      assert.ok(res.status >= 200 && res.status < 300, `Expected 2xx on ${prefix}${relPath}, got ${res.status}: ${JSON.stringify(payload)}`);
    }
    if (routeKey) {
      const def = defsByKey.get(routeKey);
      assert.ok(def, `Unknown routeKey ${routeKey}`);
      validateAgainstOpenApi(def, res.status, payload);
      if (res.status < 400) covered.add(routeKey);
    }
    return { status: res.status, headers: res.headers, body: payload };
  }

  // X-Request-Id echo vs invalid replacement + /api alias parity
  const customReq = await callApi('GET /health', '/health', { headers: { 'X-Request-Id': 'trace-abc_1.2:3' } });
  assert.equal(customReq.headers.get('x-request-id'), 'trace-abc_1.2:3');
  const legacyHealth = await callApi('GET /health', '/health', { prefix: '/api', headers: { 'X-Request-Id': 'invalid id with spaces!' } });
  assert.notEqual(legacyHealth.headers.get('x-request-id'), 'invalid id with spaces!');
  assert.match(legacyHealth.headers.get('x-request-id'), /^[a-f0-9-]{36}$/);
  assert.deepEqual(legacyHealth.body, customReq.body);

  // Public/health/session/readiness/cache
  await callApi('GET /session', '/session', { token: TOKEN_CA });
  assert.equal((await callApi('GET /session', '/session')).status, 401);
  await callApi('GET /ready', '/ready', { token: TOKEN_CA });
  assert.equal((await callApi('GET /ready', '/ready')).status, 401);
  await callApi('GET /local-ready', '/local-ready', { token: TOKEN_CA });
  assert.equal((await callApi('GET /local-ready', '/local-ready', { token: TOKEN_ADMIN_B })).status, 403);
  await callApi('GET /cache-stats', '/cache-stats', { token: TOKEN_CA });
  assert.equal((await callApi('GET /cache-stats', '/cache-stats', { token: TOKEN_ASSOC })).status, 403);

  // Clients & reconciliation reads + reviews + drafts + analytics + exports
  await callApi('GET /clients', '/clients', { token: TOKEN_CA, expect2xx: true });
  assert.equal((await callApi('GET /clients', '/clients')).status, 401);
  await callApi('POST /clients', '/clients', { token: TOKEN_CA, method: 'POST', body: { client_gstin: CLIENT_A, client_name: 'Client A' }, expect2xx: true });
  assert.equal((await callApi('POST /clients', '/clients', { token: TOKEN_CA, method: 'POST', body: {} })).status, 400);
  assert.equal((await callApi('POST /clients', '/clients', { token: TOKEN_ADMIN_B, method: 'POST', body: { client_gstin: CLIENT_A, client_name: 'Nope' } })).status, 403);

  await callApi('GET /reconciliation', '/reconciliation?limit=10&offset=0', { token: TOKEN_CA });
  assert.equal((await callApi('GET /reconciliation', '/reconciliation?limit=bad', { token: TOKEN_CA })).status, 400);
  assert.equal((await callApi('GET /reconciliation', `/reconciliation?client_gstin=${CLIENT_B}`, { token: TOKEN_CA })).status, 403);

  await callApi('GET /reconciliation/detail', `/reconciliation/detail?reconciliation_id=${recA}`, { token: TOKEN_CA, expect2xx: true });
  assert.equal((await callApi('GET /reconciliation/detail', `/reconciliation/detail?reconciliation_id=${recB}`, { token: TOKEN_CA })).status, 404);
  assert.equal((await callApi('GET /reconciliation/detail', '/reconciliation/detail?reconciliation_id=bad', { token: TOKEN_CA })).status, 400);

  await callApi('POST /reconciliation/review', '/reconciliation/review', {
    token: TOKEN_CA,
    method: 'POST',
    body: { reconciliation_id: recA, status: 'escalated', note: 'Checking invoice' },
    expect2xx: true,
  });
  await callApi('GET /reconciliation/review', `/reconciliation/review?reconciliation_id=${recA}`, { token: TOKEN_CA, expect2xx: true });
  assert.equal((await callApi('POST /reconciliation/review', '/reconciliation/review', { token: TOKEN_CA, method: 'POST', body: {} })).status, 400);

  await callApi('GET /communication/draft', `/communication/draft?reconciliation_id=${recA}&draft_type=vendor&lang=en`, { token: TOKEN_CA, expect2xx: true });
  assert.equal((await callApi('GET /communication/draft', '/communication/draft?reconciliation_id=bad', { token: TOKEN_CA })).status, 400);

  await callApi('GET /data-quality', '/data-quality', { token: TOKEN_CA });
  await callApi('GET /analytics/risk-by-client', '/analytics/risk-by-client', { token: TOKEN_CA });
  await callApi('GET /analytics/trend', `/analytics/trend?client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
  await callApi('GET /vendor-summary', `/vendor-summary?client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
  await callApi('GET /benchmark', '/benchmark', { token: TOKEN_CA });
  await callApi('GET /exports', '/exports?type=ledger', { token: TOKEN_CA });
  assert.equal((await callApi('GET /exports', '/exports?type=invalid', { token: TOKEN_CA })).status, 400);

  // Imports domain (local firm-a)
  const csv = `Invoice,Vendor,Taxable,Date,ITC\nINV-101,${VENDOR},10000,2026-03-05,1800`;
  const prForm = new FormData();
  prForm.append('file', new Blob([csv], { type: 'text/csv' }), 'register.csv');
  const prUpload = await callApi('POST /purchase-register/upload', `/purchase-register/upload?client_gstin=${CLIENT_A}`, {
    token: TOKEN_CA,
    method: 'POST',
    body: prForm,
  });
  assert.equal(prUpload.status, 201);
  assert.equal((await callApi('POST /purchase-register/upload', `/purchase-register/upload?client_gstin=${CLIENT_B}`, { token: TOKEN_ADMIN_B, method: 'POST', body: new FormData() })).status, 403);

  const mapping = { invoice_number: 'Invoice', vendor_gstin: 'Vendor', taxable_value: 'Taxable', invoice_date: 'Date', total_itc_claimed: 'ITC' };
  await callApi('POST /purchase-register/save-mapping', '/purchase-register/save-mapping', {
    token: TOKEN_CA,
    method: 'POST',
    body: { client_gstin: CLIENT_A, import_id: prUpload.body.import_id, mapping, expected_revision: 0 },
  });
  await callApi('POST /purchase-register/ingest', '/purchase-register/ingest', {
    token: TOKEN_CA,
    method: 'POST',
    body: { client_gstin: CLIENT_A, import_id: prUpload.body.import_id, mapping, filing_period: '2026-03' },
  });
  await callApi('GET /imports/{id}', `/imports/${prUpload.body.import_id}?client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
  assert.equal((await callApi('GET /imports/{id}', `/imports/${prUpload.body.import_id}?client_gstin=${CLIENT_B}`, { token: TOKEN_ADMIN_B })).status, 403);

  // Upload matched GSTR-2B statement so results populate for GET /imports/{id}/results
  const gstr2bPayload = {
    gstin: CLIENT_A,
    fp: '032026',
    b2b: [{ ctin: VENDOR, inv: [{ inum: 'INV-101', idt: '2026-03-05', txval: 10000, itc_available: 1800 }] }],
  };
  const b2bForm = new FormData();
  b2bForm.append('file', new Blob([JSON.stringify(gstr2bPayload)], { type: 'application/json' }), 'statement.json');
  const b2bUpload = await callApi('POST /gstr2b/upload', `/gstr2b/upload?client_gstin=${CLIENT_A}`, {
    token: TOKEN_CA,
    method: 'POST',
    body: b2bForm,
  });
  assert.equal(b2bUpload.status, 201);
  await callApi('POST /purchase-register/ingest', '/purchase-register/ingest', {
    token: TOKEN_CA,
    method: 'POST',
    body: { client_gstin: CLIENT_A, import_id: b2bUpload.body.import_id },
  });

  // Poll until completed for /results
  let importState = 'queued';
  for (let i = 0; i < 40; i++) {
    const polled = await callApi('GET /imports/{id}', `/imports/${b2bUpload.body.import_id}?client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
    importState = polled.body.status;
    if (importState === 'completed') break;
    await new Promise(r => setTimeout(r, 50));
  }
  assert.equal(importState, 'completed');
  await callApi('GET /imports/{id}/results', `/imports/${b2bUpload.body.import_id}/results?client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
  await callApi('GET /import-exceptions', '/import-exceptions?offset=0', { token: TOKEN_CA });

  // Close periods, cases, outreach, memory, intake, packs
  const assigned = await callApi('POST /close-periods', '/close-periods', {
    token: TOKEN_CA,
    method: 'POST',
    body: { client_gstin: CLIENT_A, filing_period: '2026-03', owner_user_id: 'assoc-a', reviewer_user_id: 'ca-a', due_date: '2026-04-20', expected_revision: 0 },
  });
  const periodId = assigned.body.id;
  await callApi('GET /close-periods', '/close-periods?offset=0', { token: TOKEN_CA });
  await callApi('GET /close-members/{client}', `/close-members/${CLIENT_A}`, { token: TOKEN_CA });

  const opened = await callApi('POST /cases', '/cases', { token: TOKEN_CA, method: 'POST', body: { reconciliation_id: recA }, expect2xx: true });
  const caseId = opened.body.id;
  assert.equal((await callApi('POST /cases', '/cases', { token: TOKEN_CA, method: 'POST', body: { reconciliation_id: 'bad' } })).status, 400);
  assert.equal((await callApi('GET /cases', `/cases?reconciliation_id=${recA}`, { token: TOKEN_ADMIN_B })).status, 404);

  await callApi('GET /cases', `/cases?reconciliation_id=${recA}`, { token: TOKEN_CA, expect2xx: true });
  await callApi('GET /cases/{id}', `/cases/${caseId}`, { token: TOKEN_CA, expect2xx: true });
  await callApi('POST /cases/{id}/evidence', `/cases/${caseId}/evidence`, { token: TOKEN_CA, method: 'POST', body: { expected_version: 1 }, expect2xx: true });
  await callApi('POST /cases/{id}/investigate', `/cases/${caseId}/investigate`, { token: TOKEN_CA, method: 'POST', body: {}, expect2xx: true });
  await callApi('POST /cases/{id}/memory', `/cases/${caseId}/memory`, {
    token: TOKEN_CA,
    method: 'POST',
    body: { kind: 'contact', expected_revision: 0, value: 'supplier@example.test', source: 'Verified GST portal', active: true },
    expect2xx: true,
  });

  const reminderAt = new Date(Date.now() + 3600_000).toISOString();
  await callApi('POST /cases/{id}/outreach', `/cases/${caseId}/outreach`, {
    token: TOKEN_CA,
    method: 'POST',
    body: {
      expected_version: 1,
      recipient: 'supplier@example.test',
      subject: 'Missing invoice INV-101',
      first_body: 'Please confirm INV-101.',
      reminder_body: 'Reminder on INV-101.',
      reminder_at: reminderAt,
    },
    expect2xx: true,
  });
  await callApi('POST /cases/{id}/outreach/withdraw', `/cases/${caseId}/outreach/withdraw`, { token: TOKEN_CA, method: 'POST', body: {}, expect2xx: true });

  // Handoff case ownership cleanly
  const freshCase = await callApi('GET /cases/{id}', `/cases/${caseId}`, { token: TOKEN_CA, expect2xx: true });
  const nextOwner = freshCase.body.owner_user_id === 'assoc-a' ? 'ca-a' : 'assoc-a';
  await callApi('POST /cases/{id}/handoff', `/cases/${caseId}/handoff`, {
    token: TOKEN_CA,
    method: 'POST',
    body: { owner_user_id: nextOwner, expected_owner: freshCase.body.owner_user_id, note: 'Reassigned during close' },
    expect2xx: true,
  });

  // Clean-match case for sign-off happy path (make recClean via local results)
  const localRecRes = await callApi('GET /reconciliation', `/reconciliation?source=local&client_gstin=${CLIENT_A}`, { token: TOKEN_CA });
  const cleanRow = localRecRes.body.data.find(r => r.mismatch_type === 'CLEAN_MATCH');
  assert.ok(cleanRow, 'Expected clean match row in local reconciliation');
  const cleanCase = await callApi('POST /cases', '/cases', { token: TOKEN_CA, method: 'POST', body: { reconciliation_id: cleanRow.reconciliation_id } });
  await callApi('POST /cases/{id}/sign-off', `/cases/${cleanCase.body.id}/sign-off`, {
    token: TOKEN_CA,
    method: 'POST',
    body: { expected_version: cleanCase.body.evidence_version },
  });

  // Close pack preview, sign, read version
  const pack = await callApi('GET /close-periods/{id}/pack', `/close-periods/${periodId}/pack`, { token: TOKEN_CA });
  await callApi('POST /close-periods/{id}/pack/sign', `/close-periods/${periodId}/pack/sign`, {
    token: TOKEN_CA,
    method: 'POST',
    body: { digest: pack.body.digest, disposition: 'All local invoices verified cleanly.' },
  });
  await callApi('GET /close-periods/{id}/pack/{version}', `/close-periods/${periodId}/pack/1`, { token: TOKEN_CA });

  // Intake requests & public intake
  const reqCreated = await callApi('POST /close-periods/{id}/intake-requests', `/close-periods/${periodId}/intake-requests`, {
    token: TOKEN_CA,
    method: 'POST',
    body: { kinds: ['pr'] },
  });
  await callApi('GET /close-periods/{id}/intake-requests', `/close-periods/${periodId}/intake-requests`, { token: TOKEN_CA });
  const intakeSecret = new URL(reqCreated.body.url).hash.split('/').at(-1);
  await callApi('GET /client-intake', '/client-intake', { headers: { Authorization: `Intake ${intakeSecret}` } });
  const clientPr = new FormData();
  clientPr.append('file', new Blob([csv], { type: 'text/csv' }), 'client-pr.csv');
  await callApi('POST /client-intake/{kind}', '/client-intake/pr', {
    method: 'POST',
    body: clientPr,
    headers: { Authorization: `Intake ${intakeSecret}` },
  });
  await callApi('POST /close-periods/{id}/intake-requests/{requestId}/revoke', `/close-periods/${periodId}/intake-requests/${reqCreated.body.id}/revoke`, {
    token: TOKEN_CA,
    method: 'POST',
    body: {},
  });

  // Open-mode endpoints (`GET /demo/info`, `POST /demo/reset`)
  const openServer = await startServer(t, {
    AUTH_MODE: 'open',
    DEMO_MODE: 'false',
    ACCESS_USERS_JSON: '',
    GEMINI_API_KEY: '',
  }, { skipAutoSeed: true });

  const demoInfoRes = await fetch(`${openServer.base}/api/v1/demo/info`);
  assert.equal(demoInfoRes.status, 200);
  assert.equal(demoInfoRes.headers.get('x-api-version'), '1');
  validateAgainstOpenApi(defsByKey.get('GET /demo/info'), 200, await demoInfoRes.json());
  covered.add('GET /demo/info');

  const demoResetRes = await fetch(`${openServer.base}/api/v1/demo/reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(demoResetRes.status, 200);
  validateAgainstOpenApi(defsByKey.get('POST /demo/reset'), 200, await demoResetRes.json());
  covered.add('POST /demo/reset');

  // Assert EVERY non-optional route in docs/api/openapi.yaml was tested!
  const missing = [...defsByKey.keys()].filter(k => !covered.has(k));
  assert.deepEqual(missing, [], `OpenAPI routes missing contract test coverage: ${missing.join(', ')}`);
  console.log(`Contract suite verified all ${covered.size}/${defsByKey.size} documented OpenAPI routes.`);
});
