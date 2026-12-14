const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const CODE = 'synthetic-access-code-for-test-only-123456';
process.env.VITAFIX_ACCESS_CODE = CODE;
process.env.NODE_ENV = 'production';
const app = require('../app');
const { createAccess } = require('../middleware/access');

test('production API gates every business route before calling its handler', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body = {}, headers = {}) => fetch(origin + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-Id': 'synthetic-device', ...headers },
    body: JSON.stringify(body),
  });

  assert.equal((await fetch(origin + '/api/health')).status, 200);
  for (const path of ['/api/jd', '/api/jd/ocr', '/api/resume', '/api/resume/upload', '/api/analysis', '/api/agent-sessions']) {
    const response = await post(path);
    assert.equal(response.status, 401, path);
    assert.equal((await response.json()).error.code, 'ACCESS_REQUIRED');
  }
  assert.equal((await post('/api/access', { code: 'incorrect' })).status, 401);

  const login = await post('/api/access', { code: CODE });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /SameSite=Strict/i);
  assert.ok(!setCookie.includes(CODE));

  const cookie = setCookie.split(';')[0];
  const authorized = await post('/api/jd', {}, { Cookie: cookie });
  assert.equal(authorized.status, 400);
  assert.equal((await authorized.json()).error.code, 'JD_TEXT_REQUIRED');
  assert.match(authorized.headers.get('cache-control'), /no-store/i);

  const changed = await post('/api/jd', {}, { Cookie: cookie + 'x' });
  assert.equal(changed.status, 401);
});

test('missing config, expiry and secret rotation all fail closed', () => {
  function response() {
    return {
      statusCode: 200, value: null,
      set() {},
      status(code) { this.statusCode = code; return this; },
      json(value) { this.value = value; return this; },
      cookie(name, value) { this.cookieValue = `${name}=${value}`; },
    };
  }
  const next = () => assert.fail('request was allowed');
  const unavailable = createAccess({ code: '', secure: true });
  const missing = response();
  unavailable.requireAccess({ headers: {} }, missing, next);
  assert.equal(missing.statusCode, 503);

  let time = 0;
  const original = createAccess({ code: CODE, secure: true, now: () => time });
  const login = response();
  original.login({ body: { code: CODE } }, login);
  const request = { headers: { cookie: login.cookieValue } };
  const rotated = createAccess({ code: CODE + '-rotated', secure: true, now: () => time });
  const stale = response();
  rotated.requireAccess(request, stale, next);
  assert.equal(stale.statusCode, 401);

  time += 12 * 60 * 60 * 1000;
  const expired = response();
  original.requireAccess(request, expired, next);
  assert.equal(expired.statusCode, 401);
});
