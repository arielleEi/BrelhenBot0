const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate, MIN_PASSWORD_LENGTH } = require('../lib/auth');

async function withAppPassword(value, fn) {
  const previous = process.env.APP_PASSWORD;
  if (value === undefined) delete process.env.APP_PASSWORD;
  else process.env.APP_PASSWORD = value;
  try {
    await fn();
  } finally {
    if (previous === undefined) delete process.env.APP_PASSWORD;
    else process.env.APP_PASSWORD = previous;
  }
}

function mockResponse() {
  return {
    statusCode: 0,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('trusts Vercel only when the deployment-protection marker is set', () => {
  const previousVercel = process.env.VERCEL;
  const previousProtection = process.env.VERCEL_SSO_PROTECTED;
  try {
    process.env.VERCEL = '1';
    process.env.VERCEL_SSO_PROTECTED = 'true';
    assert.deepEqual(authenticate({ headers: {} }), { ok: true });
    process.env.VERCEL_SSO_PROTECTED = 'false';
    assert.equal(authenticate({ headers: {} }).status, 503);
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    if (previousProtection === undefined) delete process.env.VERCEL_SSO_PROTECTED;
    else process.env.VERCEL_SSO_PROTECTED = previousProtection;
  }
});

test('fails closed when APP_PASSWORD is missing or too short', async () => {
  await withAppPassword(undefined, () => {
    assert.deepEqual(authenticate({ headers: {} }), {
      ok: false,
      status: 503,
      error: `API non configurée : APP_PASSWORD doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`,
    });
  });
  await withAppPassword('short', () => {
    assert.equal(authenticate({ headers: {} }).status, 503);
  });
});

test('requires the configured password as a Bearer token', async () => {
  const password = 'test-only-secret-0123456789-abcdef';
  await withAppPassword(password, () => {
    assert.equal(authenticate({ headers: {} }).status, 401);
    assert.equal(authenticate({ headers: { authorization: 'Basic abc' } }).status, 401);
    assert.equal(authenticate({ headers: { authorization: 'Bearer wrong-password' } }).status, 401);
    assert.deepEqual(authenticate({ headers: { authorization: `Bearer ${password}` } }), { ok: true });
  });
});

test('rejects oversized credentials', async () => {
  await withAppPassword('test-only-secret-0123456789-abcdef', () => {
    const authorization = `Bearer ${'x'.repeat(4097)}`;
    assert.equal(authenticate({ headers: { authorization } }).status, 401);
  });
});

test('all Vercel API routes reject anonymous calls before doing work', async () => {
  const routes = [require('../api/leads'), require('../api/scan'), require('../api/pitch')];
  await withAppPassword('test-only-secret-0123456789-abcdef', async () => {
    for (const handler of routes) {
      const res = mockResponse();
      await handler({ method: 'POST', headers: {}, body: {} }, res);
      assert.equal(res.statusCode, 401);
      assert.match(res.body.error, /Authentification requise/);
    }
  });
});
