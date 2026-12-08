function registerCaseRoutes(routes, cases) {
  const send = (res, result) => res.status(result.status).json(result.body);

  routes.post('/cases', cases.handler(async (req, res) => send(res, await cases.openOrFindCase(req))));
  routes.get('/cases', cases.handler((req, res) => send(res, cases.getCaseByReconciliation(req))));
  routes.get('/cases/:id', cases.handler((req, res) => send(res, cases.getCaseById(req, req.params.id))));
  routes.post('/cases/:id/evidence', cases.handler(async (req, res) => send(res, await cases.updateEvidence(req, req.params.id, false))));
  routes.post('/cases/:id/sign-off', cases.handler(async (req, res) => send(res, await cases.updateEvidence(req, req.params.id, true))));
  routes.post('/cases/:id/outreach', cases.handler(async (req, res) => send(res, await cases.approveOutreach(req, req.params.id))));
  routes.post('/cases/:id/outreach/withdraw', cases.handler((req, res) => send(res, cases.withdrawOutreach(req, req.params.id))));
  routes.post('/cases/:id/investigate', cases.handler(async (req, res) => send(res, await cases.runInvestigation(req, req.params.id))));
}

module.exports = { registerCaseRoutes };
