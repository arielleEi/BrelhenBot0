// Vercel Serverless Function — GET/PATCH /api/leads
const { listLeads, updateLead } = require('../lib/bot');

module.exports = async (req, res) => {
  try {
    if (req.method === 'GET') {
      res.status(200).json({ leads: await listLeads() });
      return;
    }
    if (req.method === 'PATCH') {
      const body = req.body || {};
      if (!body.id) {
        res.status(400).json({ error: 'id requis' });
        return;
      }
      const lead = await updateLead(body.id, body);
      res.status(200).json({ lead });
      return;
    }
    res.status(405).json({ error: 'Méthode non supportée' });
  } catch (e) {
    console.error('leads error:', e);
    res.status(500).json({ error: e.message || 'Erreur serveur' });
  }
};
