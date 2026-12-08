function registerIntakeRoutes(routes, { publicIntake, handler, clientIntake, now }) {
  const send = (res, result) => res.status(result.status).json(result.body);

  publicIntake.use((req, res, next) => {
    res.set('Cache-Control', 'no-store').set('Referrer-Policy', 'no-referrer');
    if (clientIntake.limitPublicIntake(req.socket.remoteAddress || 'unknown', res, 'Too many upload requests. Try again shortly.', now())) {
      return;
    }
    return next();
  });

  publicIntake.get('/', (req, res) => {
    try {
      const request = clientIntake.authorize(req, res);
      if (!request) return;
      const { client, period, kinds, expires_at } = request;
      return res.json({ client, period, kinds, expires_at, receipts: clientIntake.intakeReceipts(request) });
    } catch {
      return res.status(503).json({ error: 'Client upload links are unavailable in this deployment.' });
    }
  });
  publicIntake.post('/:kind', clientIntake.receivePublicUpload());
  publicIntake.use((_req, res) => res.status(404).json({ error: 'This upload link is invalid, expired, or revoked.' }));

  routes.get('/close-periods/:id/intake-requests', handler((req, res) => send(res, clientIntake.listRequests(req, req.params.id))));
  routes.post('/close-periods/:id/intake-requests', handler((req, res) =>
    send(res, clientIntake.createRequest(req, req.params.id, req.body?.kinds))));
  routes.post('/close-periods/:id/intake-requests/:requestId/revoke', handler((req, res) =>
    send(res, clientIntake.revokeRequest(req, req.params.id, req.params.requestId))));
}

module.exports = { registerIntakeRoutes };
