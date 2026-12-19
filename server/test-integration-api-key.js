// Standalone check for the X-Integration-Api-Key bypass in middleware/session.js.
// Run with: node test-integration-api-key.js
process.env.INTEGRATION_API_KEY = 'test-key-123';
const { createSessionMiddleware } = require('./middleware/session');
const middleware = createSessionMiddleware({ query: async () => { throw new Error('should not query the DB'); } });

function run(headers) {
  const req = { path: '/api/it-kanban/issues', originalUrl: '/api/it-kanban/issues', method: 'GET', headers };
  let status = 200, body = null;
  const res = { status(s) { status = s; return this; }, json(b) { body = b; return this; } };
  let called = false;
  return middleware(req, res, () => { called = true; }).then(() => ({ called, status, body, user: req.user }));
}

(async () => {
  let failures = 0;
  const assert = (cond, msg) => { if (!cond) { console.error('FAIL:', msg); failures++; } else { console.log('ok:', msg); } };

  const valid = await run({ 'x-integration-api-key': 'test-key-123' });
  assert(valid.called && valid.user?.isAdmin === true, 'valid key is accepted and grants admin access');

  const invalid = await run({ 'x-integration-api-key': 'wrong' });
  assert(!invalid.called && invalid.status === 401, 'wrong key is rejected with 401');

  const noKey = await run({});
  assert(!noKey.called && noKey.status === 401, 'no key at all falls through to the normal login check (still 401, no token)');

  process.exit(failures ? 1 : 0);
})();
