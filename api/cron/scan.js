// Vercel Serverless Function — GET /api/cron/scan
// Daily scan triggered by the Vercel cron declared in vercel.json.
// Vercel calls it with `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET
// is defined on the project. The scan is idempotent: leads are keyed by their
// OpenStreetMap id and only new ones are inserted.
const { scan } = require('../../lib/bot');
const { authenticateCron } = require('../../lib/auth');

module.exports = async (req, res) => {
  const auth = authenticateCron(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non supportée' });
    return;
  }
  try {
    const result = await scan({});
    res.status(200).json(result);
  } catch (e) {
    console.error('cron scan error:', e);
    res.status(e.statusCode || 500).json({ error: e.message || 'Erreur de scan' });
  }
};

module.exports.config = { maxDuration: 60 };
