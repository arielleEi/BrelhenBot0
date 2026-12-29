const test = require('node:test');
const assert = require('node:assert/strict');
const { authenticate, authenticateCron, MIN_PASSWORD_LENGTH, MIN_CRON_SECRET_LENGTH } = require('../lib/auth');

async function withEnv(overrides, fn) {
  const keys = ['APP_PASSWORD', 'CRON_SECRET', ...Object.keys(overrides)];
  const previous = {};
  for (const key of keys) previous[key] = process.env[key];
  for (const key of keys) delete process.env[key];
  Object.assign(process.env, Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined)));
  try {
    await fn();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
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

const TEST_PASSWORD = 'test-only-secret-0123456789-abcdef';
const TEST_CRON_SECRET = 'test-only-cron-secret-0123456789-abcdef';

test('no SSO shortcut: even on Vercel the password is required', async () => {
  const previousVercel = process.env.VERCEL;
  const previousProtection = process.env.VERCEL_SSO_PROTECTED;
  process.env.VERCEL = '1';
  process.env.VERCEL_SSO_PROTECTED = 'true';
  try {
    await withEnv({ APP_PASSWORD: TEST_PASSWORD }, () => {
      assert.equal(authenticate({ headers: {} }).status, 401);
      assert.deepEqual(
        authenticate({ headers: { authorization: `Bearer ${TEST_PASSWORD}` } }),
        { ok: true },
      );
    });
  } finally {
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
    if (previousProtection === undefined) delete process.env.VERCEL_SSO_PROTECTED;
    else process.env.VERCEL_SSO_PROTECTED = previousProtection;
  }
});

test('fails closed when APP_PASSWORD is missing or too short', async () => {
  await withEnv({}, () => {
    assert.deepEqual(authenticate({ headers: {} }), {
      ok: false,
      status: 503,
      error: `API non configurée : APP_PASSWORD doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`,
    });
  });
  await withEnv({ APP_PASSWORD: 'short' }, () => {
    assert.equal(authenticate({ headers: {} }).status, 503);
  });
});

test('requires the configured password as a Bearer token', async () => {
  await withEnv({ APP_PASSWORD: TEST_PASSWORD }, () => {
    assert.equal(authenticate({ headers: {} }).status, 401);
    assert.equal(authenticate({ headers: { authorization: 'Basic abc' } }).status, 401);
    assert.equal(authenticate({ headers: { authorization: 'Bearer wrong-password' } }).status, 401);
    assert.deepEqual(authenticate({ headers: { authorization: `Bearer ${TEST_PASSWORD}` } }), { ok: true });
  });
});

test('rejects oversized credentials', async () => {
  await withEnv({ APP_PASSWORD: TEST_PASSWORD }, () => {
    const authorization = `Bearer ${'x'.repeat(4097)}`;
    assert.equal(authenticate({ headers: { authorization } }).status, 401);
  });
});

test('cron auth fails closed when CRON_SECRET is missing or too short', async () => {
  await withEnv({}, () => {
    assert.deepEqual(authenticateCron({ headers: {} }), {
      ok: false,
      status: 503,
      error: `Cron non configuré : CRON_SECRET doit contenir au moins ${MIN_CRON_SECRET_LENGTH} caractères`,
    });
  });
  await withEnv({ CRON_SECRET: 'short' }, () => {
    assert.equal(authenticateCron({ headers: {} }).status, 503);
  });
});

test('cron auth requires the configured secret and never the user password', async () => {
  await withEnv({ APP_PASSWORD: TEST_PASSWORD, CRON_SECRET: TEST_CRON_SECRET }, () => {
    assert.equal(authenticateCron({ headers: {} }).status, 401);
    assert.equal(
      authenticateCron({ headers: { authorization: `Bearer ${TEST_PASSWORD}` } }).status,
      401,
    );
    assert.equal(
      authenticateCron({ headers: { authorization: 'Bearer wrong' } }).status,
      401,
    );
    assert.deepEqual(
      authenticateCron({ headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } }),
      { ok: true },
    );
  });
});

test('all Vercel API routes reject anonymous calls before doing work', async () => {
  const routes = [require('../api/leads'), require('../api/scan'), require('../api/pitch')];
  await withEnv({ APP_PASSWORD: TEST_PASSWORD }, async () => {
    for (const handler of routes) {
      const res = mockResponse();
      await handler({ method: 'POST', headers: {}, body: {} }, res);
      assert.equal(res.statusCode, 401);
      assert.match(res.body.error, /Authentification requise/);
    }
  });
});

test('cron route rejects anonymous calls and the user password before doing work', async () => {
  const handler = require('../api/cron/scan');
  await withEnv({ APP_PASSWORD: TEST_PASSWORD, CRON_SECRET: TEST_CRON_SECRET }, async () => {
    for (const headers of [{}, { authorization: `Bearer ${TEST_PASSWORD}` }]) {
      const res = mockResponse();
      await handler({ method: 'GET', headers }, res);
      assert.equal(res.statusCode, 401);
    }
  });
});

test('cron route reports 503 when CRON_SECRET is not configured', async () => {
  const handler = require('../api/cron/scan');
  await withEnv({}, async () => {
    const res = mockResponse();
    await handler({ method: 'GET', headers: {} }, res);
    assert.equal(res.statusCode, 503);
  });
});
