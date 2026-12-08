function registerCloseRoutes(routes, { handler, firmClose, closePack }) {
  const send = (res, result) => res.status(result.status).json(result.body);

  routes.get('/close-periods', handler((req, res) => send(res, firmClose.listClosePeriods(req, req.query.offset))));
  routes.get('/close-members/:client', handler((req, res) => send(res, firmClose.listMembers(req, req.params.client))));
  routes.post('/close-periods', handler((req, res) => send(res, firmClose.assignPeriod(req))));
  routes.post('/cases/:id/handoff', handler((req, res) => send(res, firmClose.handoffCase(req, req.params.id))));

  routes.get('/close-periods/:id/pack', handler((req, res) => send(res, closePack.previewPack(req, req.params.id))));
  routes.post('/close-periods/:id/pack/sign', handler((req, res) => send(res, closePack.signPack(req, req.params.id))));
  routes.get('/close-periods/:id/pack/:version', handler((req, res) => {
    const result = closePack.readPackVersion(req, req.params.id, req.params.version);
    if (result.attachment) res.attachment(result.attachment);
    return send(res, result);
  }));
}

module.exports = { registerCloseRoutes };
