function registerMemoryRoutes(routes, { handler, cases }) {
  routes.post('/cases/:id/memory', handler((req, res) => {
    const result = cases.recordMemory(req, req.params.id);
    return res.status(result.status).json(result.body);
  }));
}

module.exports = { registerMemoryRoutes };
