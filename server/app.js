const express = require('express');
const cors = require('cors');
const path = require('path');

const { loadServerConfig } = require('./config/env');
const { createSimulatedMailbox } = require('./config/open-demo');
const { tagDemoResponses, rejectDemoWrites } = require('./middleware/demo-guards');
const { createReadCache } = require('./middleware/read-cache');
const { createAccess } = require('./middleware/access');
const { setStaticHeaders } = require('./middleware/security-headers');
const { errorHandler, apiNotFound } = require('./middleware/error-handler');
const { createCaseMailbox } = require('./services/case-gmail');
const { clientIntakeOrigin } = require('./services/client-intake');
const { createImportService } = require('./services/import-service');
const { createReconciliationService } = require('./services/reconciliation-service');
const { createCaseService } = require('./services/case-service');
const { seedDemoWorkspace } = require('./services/seed-demo');
const { registerHealthRoutes } = require('./routes/health');
const { registerReconciliationRoutes } = require('./routes/reconciliation');
const { registerAnalyticsRoutes } = require('./routes/analytics');
const { registerExportRoutes } = require('./routes/exports');
const { registerImportRoutes } = require('./routes/imports');
const { registerCaseRoutes } = require('./routes/cases');
const { registerCloseRoutes } = require('./routes/close');
const { registerIntakeRoutes } = require('./routes/intake');
const { registerMemoryRoutes } = require('./routes/memory');

function createApp(options = {}) {
  const config = loadServerConfig();
  const app = express();
  const routes = express.Router();
  const publicIntake = express.Router();
  const sandbox = options.agentSandbox;
  const openMode = config.auth.openMode;
  const tenant = config.tenant;
  const { dataDir, importDir, caseDir, reviewDir } = config.dirs;

  app.use(tagDemoResponses);
  app.use(cors({ origin: config.runtime.corsOrigin }));
  routes.use(createAccess());

  let pendingBootSeed = null;
  routes.use(async (req, _res, next) => {
    if (pendingBootSeed && req.path.toLowerCase().replace(/\/$/, '') !== '/health') {
      try {
        await pendingBootSeed;
      } finally {
        pendingBootSeed = null;
      }
    }
    next();
  });
  routes.use(rejectDemoWrites);
  routes.use(express.json({ limit: '16kb' }));

  const cache = createReadCache(() => config.demoMode);
  routes.use(cache.middleware);

  const origin = clientIntakeOrigin();
  const mailbox = options.caseMailbox ?? (openMode
    ? createSimulatedMailbox(tenant)
    : (config.runtime.vercel || config.demoMode ? null : createCaseMailbox()));

  let caseService = null;
  const imports = createImportService({
    directory: importDir,
    tenant,
    trustedIntakeOrigin: origin,
    evidenceReady: (...scope) => caseService?.queueLocalEvidence(...scope),
    openMode,
  });

  const reconciliation = createReconciliationService({
    config,
    imports,
    sandbox,
    getArchivedEvidence: (req, id) => caseService?.archivedEvidence(req, id),
  });

  const reviews = registerReconciliationRoutes(routes, {
    reconciliation,
    imports,
    cache,
    dataDir,
    sandbox,
  });

  caseService = createCaseService({
    findInvoice: reconciliation.findInvoice,
    localRows: req => imports.completedRows(req),
    hasStatement: reconciliation.hasStatement,
    periodInputs: (req, keys, details) => imports.periodInputs(req, keys, details),
    vendorHistory: (req, client, period, vendorGstin) => imports.vendorHistory(req, client, period, vendorGstin),
    intake: { imports, origin, tenant, publicIntake },
    dataDir,
    demoMode: () => config.demoMode,
    mailbox,
    now: options.caseNow,
    chooseCaseTool: options.chooseCaseTool,
    fixturePlanner: options.fixturePlanner ?? Boolean(sandbox),
  });
  app.locals.caseOutreach = caseService;

  const autoSeedEnabled = openMode && !options.skipAutoSeed && !sandbox && !options.seedDemo && !config.demoMode && !config.runtime.vercel;
  if (autoSeedEnabled) {
    pendingBootSeed = seedDemoWorkspace({ dataDir, importDir, caseDir, reviewDir, tenant, force: false, skipCloseBoard: false })
      .catch(err => { console.warn('[open-demo] Auto-seed failed:', err.message); });
  }
  app.locals.seedDemo = options.seedDemo || (autoSeedEnabled ? async () => {
    imports.close?.();
    caseService.close?.();
    reviews.close?.();
    return seedDemoWorkspace({ dataDir, importDir, caseDir, reviewDir, tenant, force: true, skipCloseBoard: false });
  } : null);

  app.locals.close = () => {
    imports.close?.();
    caseService.close?.();
    reviews.close?.();
  };

  registerHealthRoutes(routes, {
    config,
    reconciliation,
    cache,
    sandbox,
    mailbox,
    imports,
    caseOutreach: caseService,
    reviews,
    seedDemo: app.locals.seedDemo,
  });
  registerAnalyticsRoutes(routes, { reconciliation });
  registerExportRoutes(routes, { reconciliation, imports });
  registerImportRoutes(routes, imports);
  registerCaseRoutes(routes, caseService);
  registerCloseRoutes(routes, {
    handler: caseService.handler,
    firmClose: caseService.firmClose,
    closePack: caseService.closePack,
  });
  registerIntakeRoutes(routes, {
    publicIntake,
    handler: caseService.handler,
    clientIntake: caseService.clientIntake,
    now: options.caseNow || Date.now,
  });
  registerMemoryRoutes(routes, { handler: caseService.handler, cases: caseService });

  routes.use(errorHandler);
  app.use('/api/client-intake', publicIntake);
  app.use('/api', routes, apiNotFound);

  const { serveWeb, webRoot } = config.runtime;
  if (serveWeb) {
    app.use(express.static(webRoot, {
      redirect: false,
      dotfiles: 'deny',
      setHeaders(res, filename) {
        const bundled = path.dirname(filename) === path.join(webRoot, 'assets');
        setStaticHeaders(res, bundled);
      },
    }));
  }
  app.use((req, res, next) => (req.path.toLowerCase().replace(/\/$/, '') === '/reconciliation'
    ? routes(req, res, next) : next()));
  app.use((req, res) => {
    const dotfile = /(?:^|\/)\./.test(req.path);
    const missingAsset = /\.[a-z0-9]{1,8}$/i.test(req.path);
    if (serveWeb && ['GET', 'HEAD'].includes(req.method) && !dotfile && !missingAsset) {
      setStaticHeaders(res, false);
      return res.sendFile(path.join(webRoot, 'index.html'));
    }
    return res.status(404).type('text/plain').send('Not found.');
  });

  return app;
}

module.exports = { createApp };
