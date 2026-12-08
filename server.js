const { createApp } = require('./server/app');
const { getRuntimeConfig } = require('./server/config/env');

function installGracefulShutdown(listener, app, interval, exit = code => process.exit(code)) {
  let closing = false;
  function shutdown() {
    if (closing) return;
    closing = true;
    process.removeListener('SIGTERM', shutdown);
    process.removeListener('SIGINT', shutdown);
    clearInterval(interval);
    const forceExit = setTimeout(() => {
      try { app.locals.close?.(); } catch { /* best-effort cleanup */ }
      exit(1);
    }, 10000);
    forceExit.unref();
    listener.close(() => {
      clearTimeout(forceExit);
      try {
        app.locals.close?.();
        exit(0);
      } catch {
        exit(1);
      }
    });
    listener.closeIdleConnections?.();
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return shutdown;
}

const app = createApp();
app.locals.installGracefulShutdown = installGracefulShutdown;
if (require.main === module) {
  const { port, bindHost: host } = getRuntimeConfig();
  const listener = app.listen(port, host, () => console.log(`FinAgent backend listening at ${host}:${listener.address().port}`));
  const interval = setInterval(() => app.locals.caseOutreach.tick().catch(() => {
    console.warn('[case-outreach] Worker tick failed.');
  }), 5000);
  interval.unref();
  installGracefulShutdown(listener, app, interval);
}

module.exports = app;
