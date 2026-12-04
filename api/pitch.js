// Vercel Serverless Function — POST /api/pitch
const { generatePitch } = require('../lib/bot');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Méthode non supportée' });
    return;
  }
  try {
    const { lead } = req.body || {};
    if (!lead || !lead.id) {
      res.status(400).json({ error: 'lead requis' });
      return;
    }
    res.status(200).json(await generatePitch(lead));
  } catch (e) {
    console.error('pitch error:', e);
    res.status(500).json({ error: e.message || 'Erreur de génération' });
  }
};
