// Vercel Serverless Function — POST /api/scan
const { scan } = require('../lib/bot');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non supportée' });
    return;
  }
  try {
    const { city, radius } = req.body || {};
    const result = await scan({ city, radius });
    res.status(200).json(result);
  } catch (e) {
    console.error('scan error:', e);
    res.status(500).json({ error: e.message || 'Erreur de scan' });
  }
};

module.exports.config = { maxDuration: 60 };
