function registerImportRoutes(routes, imports) {
  routes.post('/purchase-register/upload', imports.enabled, imports.handle((req, res) => imports.stageUpload(req, res, 'pr'), true));
  routes.post('/gstr2b/upload', imports.enabled, imports.handle((req, res) => imports.stageUpload(req, res, 'gstr2b'), true));
  routes.post('/purchase-register/save-mapping', imports.enabled, imports.handle((req, res) => imports.saveMapping(req, res)));
  routes.post('/purchase-register/ingest', imports.enabled, imports.handle((req, res) => imports.ingest(req, res), true));
  routes.get('/imports/:id', imports.enabled, imports.handle((req, res) => imports.getImport(req, res)));
  routes.get('/import-exceptions', imports.enabled, imports.handle((req, res) => imports.getExceptions(req, res)));
  routes.get('/imports/:id/results', imports.enabled, imports.handle((req, res) => imports.getResults(req, res)));
}

module.exports = { registerImportRoutes };
