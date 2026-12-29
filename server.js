// BrelhenBot0 — serveur local (zéro dépendance)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { scan, listLeads, updateLead, generatePitch } = require('./lib/bot');
const { authenticate, authenticateCron } = require('./lib/auth');

const PORT = process.env.PORT || 3000;
const PUB = path.join(__dirname, 'public');

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error('JSON invalide')); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const isCron = url.pathname.startsWith('/api/cron/');
  if (url.pathname.startsWith('/api/') && !isCron) {
    const auth = authenticate(req);
    if (!auth.ok) return json(res, auth.status, { error: auth.error });
  }
  try {
    if (isCron && url.pathname === '/api/cron/scan' && (req.method === 'GET' || req.method === 'POST')) {
      const auth = authenticateCron(req);
      if (!auth.ok) return json(res, auth.status, { error: auth.error });
      return json(res, 200, await scan({}));
    }
    if (url.pathname === '/api/scan' && req.method === 'POST') {
      const { city, radius } = await readBody(req);
      return json(res, 200, await scan({ city, radius }));
    }
    if (url.pathname === '/api/leads' && req.method === 'GET') {
      return json(res, 200, { leads: await listLeads() });
    }
    if (url.pathname === '/api/leads' && req.method === 'PATCH') {
      const body = await readBody(req);
      if (!body.id) return json(res, 400, { error: 'id requis' });
      const lead = await updateLead(body.id, body);
      return json(res, 200, { lead });
    }
    if (url.pathname === '/api/pitch' && req.method === 'POST') {
      const { lead } = await readBody(req);
      if (!lead || !lead.id) return json(res, 400, { error: 'lead requis' });
      return json(res, 200, await generatePitch(lead));
    }
    // statiques
    let file = url.pathname === '/' ? '/index.html' : url.pathname;
    file = path.normalize(file).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(PUB, file);
    if (!full.startsWith(PUB)) { res.writeHead(403); return res.end(); }
    fs.readFile(full, (err, buf) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
      const ext = path.extname(full);
      const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      res.end(buf);
    });
  } catch (e) {
    console.error(e);
    json(res, e.statusCode || 500, { error: e.message || 'Erreur serveur' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`BrelhenBot0 → http://localhost:${PORT}`);
});
