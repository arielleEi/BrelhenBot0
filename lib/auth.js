const { createHash, timingSafeEqual } = require('crypto');

const MIN_PASSWORD_LENGTH = 32;
const MAX_PASSWORD_LENGTH = 4096;
const MIN_CRON_SECRET_LENGTH = 32;
const MAX_CRON_SECRET_LENGTH = 4096;

// Compare two secrets in constant time (hash first so lengths match).
function safeEqual(expected, supplied) {
  const expectedHash = createHash('sha256').update(String(expected)).digest();
  const suppliedHash = createHash('sha256').update(String(supplied)).digest();
  return timingSafeEqual(expectedHash, suppliedHash);
}

function bearerToken(req) {
  const header = req?.headers?.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] || '';
}

// Every API route — including the production *.vercel.app domain — requires the
// application password. Vercel's deployment protection only covers preview URLs,
// so there is deliberately no SSO shortcut here.
function authenticate(req) {
  const expected = process.env.APP_PASSWORD || '';
  if (expected.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: `API non configurée : APP_PASSWORD doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`,
    };
  }

  const supplied = bearerToken(req);
  if (!supplied || supplied.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, status: 401, error: 'Authentification requise' };
  }
  if (!safeEqual(expected, supplied)) {
    return { ok: false, status: 401, error: 'Mot de passe incorrect' };
  }

  return { ok: true };
}

// Cron routes use their own secret, never the user password. Vercel sends
// `Authorization: Bearer <CRON_SECRET>` automatically when the variable exists.
function authenticateCron(req) {
  const expected = process.env.CRON_SECRET || '';
  if (expected.length < MIN_CRON_SECRET_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: `Cron non configuré : CRON_SECRET doit contenir au moins ${MIN_CRON_SECRET_LENGTH} caractères`,
    };
  }

  const supplied = bearerToken(req);
  if (!supplied || supplied.length > MAX_CRON_SECRET_LENGTH) {
    return { ok: false, status: 401, error: 'Authentification requise' };
  }
  if (!safeEqual(expected, supplied)) {
    return { ok: false, status: 401, error: 'Secret cron incorrect' };
  }

  return { ok: true };
}

module.exports = {
  authenticate,
  authenticateCron,
  MIN_PASSWORD_LENGTH,
  MIN_CRON_SECRET_LENGTH,
};
