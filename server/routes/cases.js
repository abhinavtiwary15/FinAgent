function createCaseHandlers(cases) {
  const send = (res, result) => res.status(result.status).json(result.body);

  return {
    openCase: cases.handler(async (req, res) => send(res, await cases.openOrFindCase(req))),
    getCaseByReconciliation: cases.handler((req, res) => send(res, cases.getCaseByReconciliation(req))),
    getCaseById: cases.handler((req, res) => send(res, cases.getCaseById(req, req.params.id))),
    updateCaseEvidence: cases.handler(async (req, res) => send(res, await cases.updateEvidence(req, req.params.id, false))),
    signOffCase: cases.handler(async (req, res) => send(res, await cases.updateEvidence(req, req.params.id, true))),
    approveOutreach: cases.handler(async (req, res) => send(res, await cases.approveOutreach(req, req.params.id))),
    withdrawOutreach: cases.handler((req, res) => send(res, cases.withdrawOutreach(req, req.params.id))),
    investigateCase: cases.handler(async (req, res) => send(res, await cases.runInvestigation(req, req.params.id))),
  };
}

function registerCaseRoutes(routes, cases) {
  const handlers = createCaseHandlers(cases);
  routes.post('/cases', handlers.openCase);
  routes.get('/cases', handlers.getCaseByReconciliation);
  routes.get('/cases/:id', handlers.getCaseById);
  routes.post('/cases/:id/evidence', handlers.updateCaseEvidence);
  routes.post('/cases/:id/sign-off', handlers.signOffCase);
  routes.post('/cases/:id/outreach', handlers.approveOutreach);
  routes.post('/cases/:id/outreach/withdraw', handlers.withdrawOutreach);
  routes.post('/cases/:id/investigate', handlers.investigateCase);
}

module.exports = { createCaseHandlers, registerCaseRoutes };
