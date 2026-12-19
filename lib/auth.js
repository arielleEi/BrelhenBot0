const { createHash, timingSafeEqual } = require('crypto');

const MIN_PASSWORD_LENGTH = 32;
const MAX_PASSWORD_LENGTH = 4096;

function authenticate(req) {
  // The connected Vercel project has SSO protection enabled for its vercel.app domain.
  // Local deployments still require the shared app password.
  if (process.env.VERCEL === '1' && process.env.VERCEL_SSO_PROTECTED === 'true') {
    return { ok: true };
  }

  const expected = process.env.APP_PASSWORD || '';
  if (expected.length < MIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      status: 503,
      error: `API non configurée : APP_PASSWORD doit contenir au moins ${MIN_PASSWORD_LENGTH} caractères`,
    };
  }

  const header = req.headers?.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  const supplied = match?.[1] || '';
  if (!supplied || supplied.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, status: 401, error: 'Authentification requise' };
  }

  const expectedHash = createHash('sha256').update(expected).digest();
  const suppliedHash = createHash('sha256').update(supplied).digest();
  if (!timingSafeEqual(expectedHash, suppliedHash)) {
    return { ok: false, status: 401, error: 'Mot de passe incorrect' };
  }

  return { ok: true };
}

module.exports = { authenticate, MIN_PASSWORD_LENGTH };
