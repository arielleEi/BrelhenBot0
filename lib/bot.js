// BrelhenBot0 — moteur de veille de prospects (OpenStreetMap → Supabase)
// Utilisé par le serveur local (server.js) et les fonctions Vercel (api/*).

const UA = 'BrelhenBot0/1.0 (pharelffoligan@gmail.com)';

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://z.overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const DEFAULT_REQUEST_TIMEOUT_MS = 8000;
const SCAN_BUDGET_MS = 55000;
const OVERPASS_BUDGET_MS = 30000;
const PAGE_SIZE = 500;

function requestSignal(deadline, maxMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  const remaining = deadline ? Math.min(maxMs, deadline - Date.now()) : maxMs;
  if (remaining <= 0) {
    const error = new Error('Délai maximal du scan dépassé');
    error.statusCode = 504;
    throw error;
  }
  return AbortSignal.timeout(Math.max(1, remaining));
}

function markTimeout(error, label) {
  if (error.name === 'TimeoutError' || error.name === 'AbortError') {
    const timeout = new Error(`Délai dépassé pendant ${label}`);
    timeout.statusCode = 504;
    return timeout;
  }
  return error;
}

// ---------- Supabase REST ----------

async function sb(pathname, { method = 'GET', body, headers = {}, deadline } = {}) {
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    const error = new Error('Configuration manquante : définissez SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY côté serveur');
    error.statusCode = 503;
    throw error;
  }

  let r;
  try {
    r = await fetch(`${supabaseUrl}/rest/v1/${pathname}`, {
      method,
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: requestSignal(deadline),
    });
  } catch (e) {
    throw markTimeout(e, 'Supabase');
  }

  let text;
  try {
    text = await r.text();
  } catch (e) {
    throw markTimeout(e, 'Supabase');
  }
  if (!r.ok) throw new Error(`Supabase ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function sbAll(pathname, { headers = {}, deadline } = {}) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const page = await sb(pathname, {
      headers: {
        ...headers,
        'Range-Unit': 'items',
        Range: `${offset}-${offset + PAGE_SIZE - 1}`,
      },
      deadline,
    });
    if (!Array.isArray(page)) throw new Error('Réponse Supabase invalide : liste attendue');
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

// ---------- Géocodage ----------

async function geocode(city, deadline) {
  const q = encodeURIComponent(city.trim());
  let r;
  try {
    r = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${q}`,
      { headers: { 'User-Agent': UA }, signal: requestSignal(deadline) },
    );
  } catch (e) {
    throw markTimeout(e, 'géocodage');
  }
  if (!r.ok) throw new Error(`Géocodage HTTP ${r.status}`);
  let arr;
  try {
    arr = await r.json();
  } catch (e) {
    throw markTimeout(e, 'géocodage');
  }
  if (!arr.length) throw new Error(`Ville introuvable : « ${city} »`);
  return { lat: Number(arr[0].lat), lon: Number(arr[0].lon), display: arr[0].display_name };
}

// ---------- Premium targeting: B2B / construction / professions libérales ----------

const PREMIUM_CATEGORIES = new Set([
  // auto : vente et location de voitures
  'car', 'used_car', 'car_rental', 'vehicle_rental', 'car_hire', 'vehicle_hire',
  // immobilier
  'estate_agent', 'property_management', 'real_estate_agency',
  // professions libérales & conseil
  'lawyer', 'notary', 'accountant', 'architect', 'engineer', 'insurance',
  // logistique / import-export
  'logistics', 'freight_forwarder', 'freight_forwarding', 'import_export', 'customs_agent',
  // construction & matériaux
  'construction', 'building_materials', 'building_material', 'construction_materials',
  'hardware', 'timber', 'paint', 'tiles', 'tile', 'glass', 'electrical', 'plumbing',
  // entreprises de travaux
  'builder', 'carpenter', 'electrician', 'plumber', 'roofer', 'painter',
  'bricklayer', 'mason', 'hvac', 'locksmith', 'metal_construction', 'concrete_construction',
]);

function isPremiumCategory(category) {
  return PREMIUM_CATEGORIES.has(String(category || ''));
}

const SHOP_RE = '^(building_materials|building_material|construction_materials|hardware|timber|paint|tiles?|glass|electrical|plumbing|car|used_car|estate_agent|real_estate_agency)$';
const CRAFT_RE = '^(builder|carpenter|electrician|plumber|roofer|painter|bricklayer|mason|hvac|locksmith|metal_construction|concrete_construction)$';
const AMENITY_RE = '^(car_rental|vehicle_rental|car_hire|vehicle_hire)$';
const OFFICE_RE = '^(lawyer|notary|accountant|architect|engineer|insurance|logistics|freight_forwarder|freight_forwarding|import_export|customs_agent|construction|car_rental|vehicle_rental|car_hire|vehicle_hire|estate_agent|property_management|real_estate_agency)$';

function buildQuery(lat, lon, radius) {
  const a = `around:${radius},${lat},${lon}`;
  return `[out:json][timeout:25];
(
  node["shop"~"${SHOP_RE}"](${a});
  way["shop"~"${SHOP_RE}"](${a});
  node["craft"~"${CRAFT_RE}"](${a});
  way["craft"~"${CRAFT_RE}"](${a});
  node["amenity"~"${AMENITY_RE}"](${a});
  way["amenity"~"${AMENITY_RE}"](${a});
  node["office"~"${OFFICE_RE}"](${a});
  way["office"~"${OFFICE_RE}"](${a});
);
out tags center 1500;`;
}

async function runOverpass(query, scanDeadline = Date.now() + OVERPASS_BUDGET_MS) {
  const deadline = Math.min(scanDeadline, Date.now() + OVERPASS_BUDGET_MS);
  let lastErr = new Error('Overpass indisponible');
  for (const mirror of MIRRORS) {
    if (Date.now() >= deadline) break;
    try {
      const r = await fetch(mirror, {
        method: 'POST',
        headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: `data=${encodeURIComponent(query)}`,
        signal: requestSignal(deadline, 12000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const ct = r.headers.get('content-type') || '';
      if (!ct.includes('json')) throw new Error(`Réponse non-JSON (${ct})`);
      const data = await r.json();
      if (data.remark) throw new Error(data.remark);
      return data.elements || [];
    } catch (e) {
      lastErr = markTimeout(e, 'OpenStreetMap');
    }
  }
  const error = new Error(
    `Les serveurs OpenStreetMap sont temporairement saturés (${lastErr.message}). Réessayez dans 1-2 minutes — vos prospects déjà trouvés restent affichés.`,
  );
  if (lastErr.statusCode) error.statusCode = lastErr.statusCode;
  throw error;
}

// ---------- Qualification & scoring ----------

const CLOSED_RE = /(ferm[ée]|closed|abandoned|defunct|disused)/i;
const CONTACT_KEYS = ['phone', 'contact:phone', 'contact:whatsapp', 'whatsapp', 'mobile', 'contact:mobile', 'email', 'contact:email', 'facebook', 'contact:facebook', 'instagram', 'contact:instagram'];

function categoryOf(t) {
  return t.shop || t.tourism || t.amenity || t.office || t.craft || t.leisure || 'commerce';
}

function contactOf(t) {
  return {
    phone: t.phone || t['contact:phone'] || t.mobile || t['contact:mobile'] || '',
    whatsapp: t['contact:whatsapp'] || t.whatsapp || '',
    email: t.email || t['contact:email'] || '',
    facebook: t.facebook || t['contact:facebook'] || '',
    instagram: t.instagram || t['contact:instagram'] || '',
  };
}

function phoneKindTg(phoneRaw) {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  if (!digits) return 'inconnue';
  let local = digits;
  if (local.startsWith('00228')) local = local.slice(5);
  else if (local.startsWith('228')) local = local.slice(3);
  if (local.startsWith('0') && local.length >= 9) local = local.slice(1);
  if (/^[79]\d{7}$/.test(local)) return 'mobile';
  if (/^\d{8}$/.test(local)) return 'fixe';
  return 'inconnue';
}

function isMobileTg(phoneRaw) {
  return phoneKindTg(phoneRaw) === 'mobile';
}

function scoreOf(t) {
  const c = contactOf(t);
  let s = 40; // pas de site = besoin avéré
  const phoneRaw = c.phone || '';
  const whatsappRaw = c.whatsapp || '';
  const bestReach = whatsappRaw || phoneRaw;
  if (phoneKindTg(bestReach) === 'mobile') s += 25; // mobile → quasi sûr WhatsApp
  else if (whatsappRaw || phoneRaw) s += 10; // fixe/inconnu → moins fiable pour WhatsApp
  if (c.email) s += 10;
  if (c.facebook || c.instagram) s += 10;
  if (t['addr:street'] || t['addr:city']) s += 5;
  if (isPremiumCategory(categoryOf(t))) s += 15;
  if (t.opening_hours) s += 5;
  return Math.min(100, s);
}

function toLead(e, { city, lat, lon }) {
  const t = e.tags || {};
  const id = `${e.type}/${e.id}`;
  const c = contactOf(t);
  let image = t.image || t['contact:image'] || t['photo'] || t['contact:photo'] || '';
  if (!image && t['wikimedia_commons']) {
    const file = String(t['wikimedia_commons']).replace(/^File:/i, '').trim();
    if (file) image = `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=200`;
  }
  return {
    id,
    osm_type: e.type,
    osm_id: e.id,
    name: t.name,
    category: categoryOf(t),
    city,
    address: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') || t['addr:full'] || '',
    phone: c.phone,
    whatsapp: c.whatsapp,
    email: c.email,
    image,
    lat: e.lat ?? e.center?.lat ?? lat,
    lon: e.lon ?? e.center?.lon ?? lon,
    tags: t,
    score: scoreOf(t),
  };
}

function isGoodLead(e) {
  const t = e.tags || {};
  if (!t.name || t.name.length < 2) return false;
  if (!PREMIUM_CATEGORIES.has(categoryOf(t))) return false;
  if (t.website || t['contact:website'] || t.url) return false;
  const blob = `${t.operator || ''} ${t.note || ''} ${t.description || ''} ${t['operator:type'] || ''}`;
  if (CLOSED_RE.test(blob)) return false;
  if (/(government|mairie|minist[èe]re|préfecture|public|état|etat)/i.test(blob)) return false;
  return CONTACT_KEYS.some((k) => t[k]);
}

// ---------- Scan principal ----------

function validateScanOptions(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    const error = new Error('Paramètres de scan invalides');
    error.statusCode = 400;
    throw error;
  }

  const rawCity = options.city === undefined ? 'Lomé, Togo' : options.city;
  const city = typeof rawCity === 'string' ? rawCity.trim() : '';
  const radius = options.radius === undefined ? 8000 : Number(options.radius);

  if (!city || city.length > 120) {
    const error = new Error('La ville doit contenir entre 1 et 120 caractères');
    error.statusCode = 400;
    throw error;
  }
  if (!Number.isInteger(radius) || radius < 1000 || radius > 30000) {
    const error = new Error('Le rayon doit être un nombre entier entre 1 000 et 30 000 mètres');
    error.statusCode = 400;
    throw error;
  }

  return { city, radius };
}

async function scan(options = {}) {
  const { city, radius } = validateScanOptions(options);
  const deadline = Date.now() + SCAN_BUDGET_MS;
  const geo = await geocode(city, deadline);
  const elements = await runOverpass(buildQuery(geo.lat, geo.lon, radius), deadline);
  const fresh = elements.filter(isGoodLead).map((e) => toLead(e, { city: city.trim(), lat: geo.lat, lon: geo.lon }));

  const existing = new Set((await sbAll('leads?select=id&order=id.asc', { deadline })).map((r) => r.id));
  const toInsert = fresh.filter((l) => !existing.has(l.id));

  if (toInsert.length) {
    await sb('leads?on_conflict=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: toInsert,
      deadline,
    });
  }
  // Rafraîchir last_seen sur les déjà connus
  const known = fresh.filter((l) => existing.has(l.id)).map((l) => l.id);
  if (known.length) {
    await sb(`leads?id=in.(${known.map(encodeURIComponent).join(',')})`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: { last_seen: new Date().toISOString() },
      deadline,
    });
  }

  return {
    scanned: elements.length,
    found: fresh.length,
    added: toInsert.length,
    location: geo.display,
    leads: await listLeads(deadline),
  };
}

// ---------- Leads ----------

async function listLeads(deadline) {
  const requestDeadline = deadline || Date.now() + SCAN_BUDGET_MS;
  const rows = await sbAll('leads?select=*&order=score.desc.nullslast,first_seen.desc,id.asc', { deadline: requestDeadline });
  return rows.filter((lead) => isPremiumCategory(lead.category));
}

const LEAD_STATUSES = new Set(['nouveau', 'contacte', 'gagne', 'perdu', 'nowa', 'a_verifier', 'ferme']);

function validateLeadPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    const error = new Error('Modification de prospect invalide');
    error.statusCode = 400;
    throw error;
  }

  const allowed = {};
  for (const key of ['status', 'notes', 'pitch']) {
    if (!(key in patch)) continue;
    if (key === 'status' && !LEAD_STATUSES.has(patch.status)) {
      const error = new Error('Statut de prospect invalide');
      error.statusCode = 400;
      throw error;
    }
    const maxLength = key === 'notes' ? 2000 : key === 'pitch' ? 5000 : Infinity;
    if (key !== 'status' && (typeof patch[key] !== 'string' || patch[key].length > maxLength)) {
      const error = new Error(`${key} doit être un texte de ${maxLength} caractères maximum`);
      error.statusCode = 400;
      throw error;
    }
    allowed[key] = patch[key];
  }

  if (!Object.keys(allowed).length) {
    const error = new Error('Aucune modification valide');
    error.statusCode = 400;
    throw error;
  }
  if (patch.status === 'contacte') allowed.contacted_at = new Date().toISOString();
  return allowed;
}

async function updateLead(id, patch) {
  if (typeof id !== 'string' || !id.trim() || id.length > 200) {
    const error = new Error('Identifiant de prospect invalide');
    error.statusCode = 400;
    throw error;
  }
  const rows = await sb(`leads?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: validateLeadPatch(patch),
  });
  if (!rows || !rows.length) {
    const error = new Error('Prospect introuvable');
    error.statusCode = 404;
    throw error;
  }
  return rows[0];
}

// ---------- Messages (IA si clé Gemini, sinon modèle local) ----------

const CAT_FR = {
  hotel: 'hôtel', guest_house: 'maison d’hôtes', motel: 'motel', hostel: 'auberge',
  restaurant: 'restaurant', cafe: 'café', bar: 'bar', pub: 'bar',
  supermarket: 'supermarché', convenience: 'épicerie', grocery: 'alimentation',
  boutique: 'boutique', shop: 'commerce', pharmacy: 'pharmacie',
  clinic: 'clinique', doctors: 'cabinet médical', hospital: 'hôpital',
  veterinary: 'vétérinaire', hairdresser: 'salon de coiffure',
  beauty: 'salon de beauté', spa: 'spa', massage: 'cabinet de massage',
  office: 'entreprise', company: 'entreprise', insurance: 'cabinet d’assurance',
  car: 'vente automobile', used_car: 'vente de voitures d’occasion',
  car_rental: 'location de voitures', vehicle_rental: 'location de véhicules',
  car_hire: 'location de voitures', vehicle_hire: 'location de véhicules',
  estate_agent: 'agence immobilière', property_management: 'gestion immobilière', real_estate_agency: 'agence immobilière',
  lawyer: 'cabinet d’avocat', notary: 'notaire', accountant: 'cabinet comptable',
  architect: 'architecte', engineer: 'bureau d’études', logistics: 'logistique / import-export',
  freight_forwarder: 'transitaire', freight_forwarding: 'transitaire', import_export: 'import-export',
  customs_agent: 'transitaire en douane', construction: 'entreprise de construction',
  building_materials: 'matériaux de construction', building_material: 'matériaux de construction',
  construction_materials: 'matériaux de construction', hardware: 'quincaillerie', timber: 'bois et menuiserie',
  builder: 'entreprise de bâtiment', carpenter: 'menuiserie', electrician: 'électricité', plumber: 'plomberie',
  roofer: 'couverture', painter: 'peinture', bricklayer: 'maçonnerie', mason: 'maçonnerie',
  hvac: 'climatisation / froid', locksmith: 'serrurerie', metal_construction: 'construction métallique',
  concrete_construction: 'construction béton', tiles: 'carrelage', tile: 'carrelage',
  glass: 'vitrerie', electrical: 'électricité', plumbing: 'plomberie', paint: 'peinture',
  craft: 'atelier', fast_food: 'restauration rapide',
  fitness_centre: 'salle de sport', sports_centre: 'club sportif',
  bus_station: 'agence de voyage', alcohol: 'cave',
};

function pitchBullets(category) {
  const c = String(category || '');
  if (['car', 'used_car'].includes(c)) {
    return [
      'Photos et fiches des véhicules disponibles',
      'Prise de rendez-vous essai',
      'Reprise, financement et livraison',
      'Plan d’accès et contact WhatsApp',
    ];
  }
  if (['car_rental', 'vehicle_rental', 'car_hire', 'vehicle_hire'].includes(c)) {
    return [
      'Flotte disponible et tarifs clairs',
      'Réservation express par WhatsApp',
      'Conditions, caution et assurance',
      'Plan d’accès et contact rapide',
    ];
  }
  if (['estate_agent', 'property_management', 'real_estate_agency'].includes(c)) {
    return [
      'Liste des biens avec photos et prix',
      'Contact WhatsApp pour les visites',
      'Formulaire d’estimation en ligne',
      'Plan d’accès et coordonnées de l’agence',
    ];
  }
  if (['lawyer', 'notary', 'accountant', 'architect', 'engineer', 'insurance'].includes(c)) {
    return [
      'Présentation claire de vos services et de votre équipe',
      'Coordonnées, horaires et prise de rendez-vous',
      'Formulaire de contact pour les demandes',
      'Références et image professionnelle sur Google',
    ];
  }
  if (['logistics', 'freight_forwarder', 'freight_forwarding', 'import_export', 'customs_agent'].includes(c)) {
    return [
      'Services fret, import-export et zones desservies',
      'Demande de devis rapide en ligne',
      'Coordonnées et formulaire de contact',
      'Crédibilité sur Google pour vos clients B2B',
    ];
  }
  if (['construction', 'building_materials', 'building_material', 'construction_materials', 'hardware', 'timber', 'paint', 'tiles', 'tile', 'glass', 'electrical', 'plumbing', 'builder', 'carpenter', 'electrician', 'plumber', 'roofer', 'painter', 'bricklayer', 'mason', 'hvac', 'locksmith', 'metal_construction', 'concrete_construction'].includes(c)) {
    return [
      'Chantiers et références réalisés',
      'Devis en ligne ou par WhatsApp',
      'Liste de vos services/matériaux',
      'Plan d’accès et contact rapide',
    ];
  }
  if (['hotel', 'guest_house', 'motel', 'hostel', 'apartment', 'chalet', 'camp_site'].includes(c)) {
    return [
      'Présentation des chambres et tarifs',
      'Réservation directe par WhatsApp',
      'Photos des espaces et équipements',
      'Avis clients et plan d’accès',
    ];
  }
  if (['restaurant', 'cafe', 'bar', 'pub', 'fast_food', 'food_court', 'ice_cream'].includes(c)) {
    return [
      'Menu en ligne toujours à jour',
      'Photos des plats et de la salle',
      'Horaires + plan d’accès',
      'Commande ou réservation par WhatsApp',
    ];
  }
  if (['pharmacy', 'clinic', 'doctors', 'hospital', 'veterinary'].includes(c)) {
    return [
      'Horaires et coordonnées claires',
      'Présentation des soins et équipe',
      'Prise de rendez-vous par WhatsApp',
      'Plan d’accès pour vos patients',
    ];
  }
  if (['supermarket', 'convenience', 'grocery', 'butcher', 'bakery', 'cheese', 'deli', 'frozen_food', 'health_food'].includes(c) || c.startsWith('shop')) {
    return [
      'Vos produits et rayons en ligne',
      'Horaires et plan d’accès',
      'Contact rapide par WhatsApp',
      'Photos de la boutique',
    ];
  }
  if (['hairdresser', 'beauty', 'spa', 'massage', 'fitness_centre', 'sports_centre'].includes(c)) {
    return [
      'Liste des prestations et tarifs',
      'Photos des réalisations',
      'Prise de rendez-vous par WhatsApp',
      'Horaires et plan d’accès',
    ];
  }
  if (['office', 'company', 'insurance', 'lawyer', 'accountant', 'estate_agent', 'travel_agent', 'coworking', 'telecom'].includes(c) || c.startsWith('office')) {
    return [
      'Présentation de vos services',
      'Coordonnées et formulaire de contact',
      'Horaires d’ouverture',
      'Image professionnelle sur Google',
    ];
  }
  return [
    'Présentation de votre activité',
    'Photos de vos produits',
    'Horaires et plan d’accès',
    'Contact WhatsApp intégré',
  ];
}

const CAT_PLURAL = {
  car: 'concessions / vendeurs automobiles', used_car: 'vendeurs de voitures d’occasion',
  car_rental: 'locations de voitures', vehicle_rental: 'locations de véhicules',
  car_hire: 'locations de voitures', vehicle_hire: 'locations de véhicules',
  estate_agent: 'agences immobilières', property_management: 'gestions immobilières', real_estate_agency: 'agences immobilières',
  lawyer: 'cabinets d’avocats', notary: 'notaires', accountant: 'cabinets comptables',
  architect: 'architectes', engineer: 'bureaux d’études', insurance: 'cabinets d’assurance',
  logistics: 'entreprises de logistique', freight_forwarder: 'transitaires', freight_forwarding: 'transitaires',
  import_export: 'entreprises d’import-export', customs_agent: 'transitaires en douane', construction: 'entreprises de construction',
  building_materials: 'magasins de matériaux de construction', building_material: 'magasins de matériaux de construction',
  construction_materials: 'magasins de matériaux de construction', hardware: 'quincailleries', timber: 'bois et menuiseries',
  builder: 'entreprises de bâtiment', carpenter: 'menuiseries', electrician: 'entreprises d’électricité', plumber: 'plombiers',
  roofer: 'couvreurs', painter: 'peintres', bricklayer: 'maçons', mason: 'maçons', hvac: 'climaticiens',
  locksmith: 'serrureries', metal_construction: 'constructions métalliques',
  hairdresser: 'salons de coiffure',
  beauty: 'salons de beauté',
  clinic: 'cliniques',
  doctors: 'cabinets médicaux',
  pharmacy: 'pharmacies',
  supermarket: 'supermarchés',
  restaurant: 'restaurants',
  hotel: 'hôtels',
  bar: 'bars',
  cafe: 'cafés',
  spa: 'spas',
  office: 'entreprises',
  company: 'entreprises',
  insurance: 'cabinets d’assurance',
  craft: 'ateliers',
  fast_food: 'restaurations rapides',
  massage: 'cabinets de massage',
  fitness_centre: 'salles de sport',
  sports_centre: 'clubs sportifs',
  bus_station: 'agences de voyage',
  veterinary: 'vétérinaires',
  hospital: 'hôpitaux',
};

function templatePitch(lead) {
  const cat = CAT_FR[lead.category] || lead.category;
  const who = lead.name.replace(/\s+/g, ' ').trim();
  const catPluralFinal = CAT_PLURAL[lead.category] || (cat.endsWith('s') ? cat : `${cat}s`);
  const bullets = pitchBullets(lead.category)
    .map((b) => `- ${b}`)
    .join('\n');
  return `Bonjour ${who}

Je suis Pharel, développeur web à Lomé. En cherchant des ${catPluralFinal} à ${lead.city}, j’ai remarqué que vous n’avez pas encore de site internet — alors que vos clients vous cherchent déjà en ligne (Google, WhatsApp, réseaux sociaux).

Je peux vous créer un site vitrine professionnel adapté à votre activité :
${bullets}

Aperçu de mes réalisations : https://pharel-portfolio.netlify.app

Je peux vous montrer une démo gratuite, sans engagement. Cela vous intéresserait ?`;
}

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

// The model is configuration, not code: change GEMINI_MODEL in the environment
// to move between the cheap and the quality model without a redeploy of logic.
function geminiModel() {
  return String(process.env.GEMINI_MODEL || '').trim() || DEFAULT_GEMINI_MODEL;
}

async function geminiPitch(lead, key) {
  const prompt = `Tu es un assistant de prospection. Rédige en français un message WhatsApp court (120 mots max), chaleureux et non agressif, envoyé par Pharel, étudiant en IA et développeur web basé à Lomé (Togo).
Destinataire : ${lead.name}, ${lead.category} à ${lead.city}${lead.address ? `, ${lead.address}` : ''}.
Contexte : ce prospect B2B/construction n'a pas de site internet mais est présent sur OpenStreetMap avec un téléphone. Pharel propose des sites vitrines (mobile, plan d'accès, bouton WhatsApp, galerie/références, formulaire de devis) et référence son portfolio https://pharel-portfolio.netlify.app.
Le message doit mentionner une observation concrète sur son secteur (chantiers/références, confiance, crédibilité, demandes de devis/contact), lister uniquement des fonctionnalités adaptées à CE type de prospect (construction/matériaux, logistique/import-export, professions libérales — jamais mélanger ces secteurs), proposer une démo gratuite, et se terminer par une question simple. Pas d'emojis. Réponds uniquement par le texte du message.`;
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent?key=${encodeURIComponent(key)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(60000),
    },
  );
  if (!r.ok) throw new Error(`Gemini HTTP ${r.status}`);
  const data = await r.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('Réponse Gemini vide');
  return text.trim();
}

async function generatePitch(lead) {
  const key = process.env.GEMINI_API_KEY;
  if (key) {
    try {
      const text = await geminiPitch(lead, key);
      await updateLead(lead.id, { pitch: text });
      return { text, source: 'gemini' };
    } catch (e) {
      console.error('gemini fallback:', e.message);
    }
  }
  const text = templatePitch(lead);
  return { text, source: 'template' };
}

module.exports = {
  scan,
  listLeads,
  updateLead,
  generatePitch,
  geocode,
  validateScanOptions,
  validateLeadPatch,
  toLead,
  runOverpass,
  phoneKindTg,
  isMobileTg,
  buildQuery,
  isGoodLead,
  isPremiumCategory,
  geminiModel,
  DEFAULT_GEMINI_MODEL,
};
