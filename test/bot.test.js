const test = require('node:test');
const assert = require('node:assert/strict');
const { validateScanOptions, validateLeadPatch, toLead, runOverpass, listLeads, geminiModel, DEFAULT_GEMINI_MODEL, phoneKindTg, buildQuery, isGoodLead, isPremiumCategory } = require('../lib/bot');

test('premium scan only targets B2B/construction categories', () => {
  assert.equal(isPremiumCategory('lawyer'), true);
  assert.equal(isPremiumCategory('building_materials'), true);
  assert.equal(isPremiumCategory('car'), true);
  assert.equal(isPremiumCategory('car_rental'), true);
  assert.equal(isPremiumCategory('estate_agent'), true);
  assert.equal(isPremiumCategory('restaurant'), false);
  assert.equal(isPremiumCategory('government'), false);
  const query = buildQuery(6.17, 1.23, 8000);
  assert.match(query, /building_materials/);
  assert.match(query, /lawyer/);
  assert.match(query, /car_rental/);
  assert.match(query, /estate_agent/);
  assert.match(query, /way\["office"/);
  assert.match(query, /way\["amenity"/);
  assert.doesNotMatch(query, /node\["shop"\]/);
});

test('isGoodLead rejects non-premium categories and accepts B2B with a phone', () => {
  const base = { name: 'Cab Exemple', phone: '+228 90 00 00 01' };
  assert.equal(isGoodLead({ tags: { ...base, office: 'accountant' } }), true);
  assert.equal(isGoodLead({ tags: { ...base, shop: 'car' } }), true);
  assert.equal(isGoodLead({ tags: { ...base, amenity: 'car_rental' } }), true);
  assert.equal(isGoodLead({ tags: { ...base, office: 'estate_agent' } }), true);
  assert.equal(isGoodLead({ tags: { ...base, shop: 'restaurant' } }), false);
  assert.equal(isGoodLead({ tags: { ...base, office: 'government', operator: 'mairie' } }), false);
});


test('Togo numbers starting with 7 or 9 are mobile, others are fixed', () => {
  assert.equal(phoneKindTg('+228 90 00 00 01'), 'mobile');
  assert.equal(phoneKindTg('00228 70 00 00 01'), 'mobile');
  assert.equal(phoneKindTg('070000001'), 'mobile');
  assert.equal(phoneKindTg('+228 22 00 00 01'), 'fixe');
  assert.equal(phoneKindTg('+228 30 00 00 01'), 'fixe');
  assert.equal(phoneKindTg('+33 6 00 00 00 01'), 'inconnue');
  assert.equal(phoneKindTg(''), 'inconnue');
});

test('gemini model defaults to the cheap model and honors GEMINI_MODEL', () => {
  const previous = process.env.GEMINI_MODEL;
  try {
    delete process.env.GEMINI_MODEL;
    assert.equal(geminiModel(), DEFAULT_GEMINI_MODEL);
    process.env.GEMINI_MODEL = 'gemini-3.5-flash';
    assert.equal(geminiModel(), 'gemini-3.5-flash');
    process.env.GEMINI_MODEL = '   ';
    assert.equal(geminiModel(), DEFAULT_GEMINI_MODEL);
  } finally {
    if (previous === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previous;
  }
});

test('scan defaults are preserved', () => {
  assert.deepEqual(validateScanOptions(), { city: 'Lomé, Togo', radius: 8000 });
});

test('city is trimmed and numeric radius strings are accepted', () => {
  assert.deepEqual(validateScanOptions({ city: '  Accra, Ghana  ', radius: '15000' }), {
    city: 'Accra, Ghana',
    radius: 15000,
  });
});

test('rejects missing, non-string, and overlong cities with HTTP 400 metadata', () => {
  for (const city of ['', '   ', null, 42, 'x'.repeat(121)]) {
    assert.throws(
      () => validateScanOptions({ city }),
      (error) => error.statusCode === 400,
    );
  }
});

test('rejects non-integer, non-finite, and out-of-range radii', () => {
  for (const radius of ['abc', NaN, Infinity, 999, 30001, 1500.5]) {
    assert.throws(
      () => validateScanOptions({ radius }),
      (error) => error.statusCode === 400,
    );
  }
});

test('rejects a non-object options payload', () => {
  for (const options of [null, [], 'Lomé']) {
    assert.throws(
      () => validateScanOptions(options),
      (error) => error.statusCode === 400,
    );
  }
});

test('allows only known lead statuses and bounded text fields', () => {
  assert.deepEqual(validateLeadPatch({ status: 'gagne', notes: 'Rappeler demain' }), {
    status: 'gagne',
    notes: 'Rappeler demain',
  });
  assert.deepEqual(validateLeadPatch({ status: 'a_verifier' }), { status: 'a_verifier' });
  assert.deepEqual(validateLeadPatch({ status: 'ferme' }), { status: 'ferme' });
  assert.throws(() => validateLeadPatch({ status: 'admin' }), (error) => error.statusCode === 400);
  assert.throws(() => validateLeadPatch({ notes: 'x'.repeat(2001) }), (error) => error.statusCode === 400);
  assert.throws(() => validateLeadPatch({ pitch: 12 }), (error) => error.statusCode === 400);
  assert.throws(() => validateLeadPatch({}), (error) => error.statusCode === 400);
});

test('uses Overpass center coordinates for ways', () => {
  const lead = toLead({
    type: 'way',
    id: 42,
    center: { lat: 6.1721, lon: 1.2314 },
    tags: { name: 'Commerce test', shop: 'supermarket', phone: '+228 90 00 00 00' },
  }, { city: 'Lomé', lat: 6, lon: 1 });

  assert.equal(lead.lat, 6.1721);
  assert.equal(lead.lon, 1.2314);
});

test('Overpass retries stop at the scan deadline', async () => {
  const originalFetch = global.fetch;
  const keepEventLoopAlive = setTimeout(() => {}, 100);
  let calls = 0;
  global.fetch = (_url, { signal }) => {
    calls += 1;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  };

  try {
    await assert.rejects(
      runOverpass('query', Date.now() + 25),
      (error) => error.statusCode === 504,
    );
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
    clearTimeout(keepEventLoopAlive);
  }
});

test('listLeads pages through rows beyond Supabase’s default row cap', async () => {
  const previousUrl = process.env.SUPABASE_URL;
  const previousKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const originalFetch = global.fetch;
  const ranges = [];
  process.env.SUPABASE_URL = 'https://test.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  global.fetch = async (_url, options) => {
    const [start, end] = options.headers.Range.split('-').map(Number);
    ranges.push([start, end]);
    const total = 501;
    const rows = Array.from({ length: total }, (_, index) => ({ id: `lead-${index}`, category: 'accountant' }));
    return new Response(JSON.stringify(rows.slice(start, end + 1)), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const rows = await listLeads();
    assert.equal(rows.length, 501);
    assert.deepEqual(ranges, [[0, 499], [500, 999]]);
  } finally {
    global.fetch = originalFetch;
    if (previousUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousUrl;
    if (previousKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousKey;
  }
});
