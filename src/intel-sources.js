const axios = require('axios');
const Parser = require('rss-parser');
const { formatDateTime } = require('./config');
const { getFinanceSnapshot, saveFinanceSnapshot } = require('./database');
const { scoreIndicators, buildMacroEmbed, buildIntelEmbeds, detectCriticalAlerts, formatMacroMessage, formatIntelMessage } = require('./intel-interpreter');

const gdacsParser = new Parser({
  customFields: {
    item: [
      ['gdacs:alertlevel', 'alertLevel'],
      ['gdacs:eventtype', 'eventType'],
      ['gdacs:country', 'country'],
    ],
  },
});

const http = axios.create({
  timeout: 8000,
  headers: { 'User-Agent': 'HumanityWatch/2.0 (Discord OSINT Bot)' },
});

const BASELINES = {
  doomsdayClock: '85 giây trước nửa đêm (BAS 2026)',
  hunger: {
    hungry: '645 triệu',
    pct: '7.8%',
    insecure: '2.1 tỷ (25.8%)',
    ghi: '18.1',
    hotspots: 'Nigeria (30.6M), DRC (27.7M), Sudan (24.6M)',
  },
  aiWatch: 'Theo dõi AGI & P(doom) (Metaculus / FLI AI Safety 2026)',
  nuclear: {
    total: '~12,187',
    deployed: '~4,012',
    highAlert: '~2,100',
    breakdown: 'Nga ~5,420 (1,796 triển khai) · Mỹ ~5,042 (1,770) · TQ ~620 (34) · Triều Tiên ~60',
    source: 'SIPRI 2026',
  },
};

const POP_START_2026 = 8266245291;
const POP_END_2026 = 8335111500;

function getWorldPopulation() {
  const start = Date.UTC(2026, 0, 1, 0, 0, 0);
  const end = Date.UTC(2026, 11, 31, 23, 59, 59);
  const now = Date.now();
  const ratePerMs = (POP_END_2026 - POP_START_2026) / (end - start);
  const count = Math.round(POP_START_2026 + (now - start) * ratePerMs);
  return { count, perSec: (ratePerMs * 1000).toFixed(2) };
}

async function fetchVIX() {
  try {
    const res = await http.get('https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?range=5d&interval=1d');
    const meta = res.data?.chart?.result?.[0]?.meta;
    if (typeof meta?.regularMarketPrice !== 'number') return null;
    return {
      price: meta.regularMarketPrice,
      prevClose: Number(meta.chartPreviousClose ?? meta.regularMarketPrice),
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy VIX:', e.message);
    return null;
  }
}

async function fetchUSGS() {
  const [usgsRes, emscRes] = await Promise.allSettled([
    http.get('https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=5.5&limit=15'),
    http.get('https://www.seismicportal.eu/fdsnws/event/1/query?format=json&minmagnitude=5.5&limit=15'),
  ]);

  const usgsList = usgsRes.status === 'fulfilled'
    ? (usgsRes.value.data?.features || []).map(f => ({
      id: `usgs:${f.id || f.properties?.code || ''}`,
      source: 'USGS',
      mag: Number(f.properties?.mag),
      place: f.properties?.place || 'Unknown',
      timeMs: Number(f.properties?.time || 0),
      lat: typeof f.geometry?.coordinates?.[1] === 'number' ? f.geometry.coordinates[1] : null,
      lon: typeof f.geometry?.coordinates?.[0] === 'number' ? f.geometry.coordinates[0] : null,
      depthKm: typeof f.geometry?.coordinates?.[2] === 'number' ? Math.round(f.geometry.coordinates[2]) : null,
      tsunami: Boolean(f.properties?.tsunami),
      url: f.properties?.url || null,
    }))
    : [];

  const emscList = emscRes.status === 'fulfilled'
    ? (emscRes.value.data?.features || []).map(f => {
      const p = f.properties || {};
      const tMs = p.time ? new Date(p.time).getTime() : 0;
      return {
        id: `emsc:${p.unid || f.id || ''}`,
        source: 'EMSC',
        mag: Number(p.mag),
        place: p.flynn_region || 'Unknown',
        timeMs: isNaN(tMs) ? 0 : tMs,
        lat: typeof p.lat === 'number' ? p.lat : (typeof f.geometry?.coordinates?.[1] === 'number' ? f.geometry.coordinates[1] : null),
        lon: typeof p.lon === 'number' ? p.lon : (typeof f.geometry?.coordinates?.[0] === 'number' ? f.geometry.coordinates[0] : null),
        depthKm: typeof p.depth === 'number' ? Math.round(p.depth) : null,
        tsunami: false,
        url: p.unid ? `https://www.seismicportal.eu/eventdetails.html?unid=${p.unid}` : null,
      };
    })
    : [];

  const primary = usgsList.length > 0 ? usgsList : emscList;
  const secondary = usgsList.length > 0 ? emscList : [];
  if (primary.length === 0) {
    console.error('⚠️ Lỗi lấy cả USGS và EMSC');
    return null;
  }

  const major = primary.filter(e => e.mag >= 6.0);
  const now = Date.now();
  const count24h = major.filter(e => e.timeMs >= now - 86400000).length;
  const count7d = major.filter(e => e.timeMs >= now - 7 * 86400000).length;
  const first = major[0] || primary[0];

  const isMatch = (a, b) => (
    a.timeMs && b.timeMs &&
    Math.abs(a.timeMs - b.timeMs) <= 30 * 60 * 1000 &&
    typeof a.lat === 'number' && typeof b.lat === 'number' &&
    Math.abs(a.lat - b.lat) <= 2.0 && Math.abs(a.lon - b.lon) <= 2.0
  );
  const matched = first && secondary.find(s => isMatch(first, s));
  const sources = matched ? [first.source, matched.source] : [first.source];

  return {
    count24h,
    count7d,
    fallbackUsed: usgsList.length === 0,
    latest: first ? {
      eventId: first.id,
      mag: first.mag.toFixed(1),
      place: first.place,
      timeMs: first.timeMs || null,
      timeText: first.timeMs ? formatDateTime(first.timeMs) : null,
      lat: first.lat,
      lon: first.lon,
      depthKm: first.depthKm,
      tsunami: first.tsunami,
      url: first.url,
      verified: Boolean(matched),
      sources,
    } : null,
  };
}

async function fetchNOAAKp() {
  try {
    const [kpRes, scalesRes] = await Promise.allSettled([
      http.get('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json'),
      http.get('https://services.swpc.noaa.gov/products/noaa-scales.json'),
    ]);
    if (kpRes.status !== 'fulfilled') return null;
    const rows = Array.isArray(kpRes.value.data) ? kpRes.value.data : [];
    const latest = rows[rows.length - 1];
    if (!latest || latest.Kp === undefined) return null;
    const sc = scalesRes.status === 'fulfilled' ? scalesRes.value.data?.['0'] : null;
    return {
      value: Number(latest.Kp),
      timeTag: latest.time_tag,
      scales: sc ? {
        r: Number(sc.R?.Scale ?? 0),
        s: Number(sc.S?.Scale ?? 0),
        g: Number(sc.G?.Scale ?? 0),
      } : null,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy NOAA Kp:', e.message);
    return null;
  }
}

async function fetchISS() {
  try {
    const res = await http.get('https://api.wheretheiss.at/v1/satellites/25544');
    const d = res.data;
    if (typeof d?.latitude === 'number') {
      return {
        lat: d.latitude,
        lon: d.longitude,
        alt: Number(d.altitude || 420),
        vel: Number(d.velocity || 27600),
        visibility: d.visibility === 'daylight' ? 'Ban ngày ☀️' : 'Vùng tối 🌑',
      };
    }
  } catch (e) {
    console.error('⚠️ Lỗi lấy ISS (wheretheiss.at):', e.message);
  }
  try {
    const res = await http.get('http://api.open-notify.org/iss-now.json');
    const pos = res.data?.iss_position;
    if (pos?.latitude && pos?.longitude) {
      return {
        lat: Number(pos.latitude),
        lon: Number(pos.longitude),
        alt: 420,
        vel: 27600,
        visibility: 'Fallback Open-Notify',
      };
    }
  } catch (e2) {
    console.error('⚠️ Lỗi lấy ISS fallback (open-notify):', e2.message);
  }
  return null;
}

async function fetchE4B() {
  try {
    const res = await http.get('https://api.adsb.lol/v2/hex/adfeb3,adfeb4,adfeb5,adfeb6');
    const ac = Array.isArray(res.data?.ac) ? res.data.ac : [];
    const aircraft = ac
      .map(a => {
        const hex = String(a.hex || '').trim().toLowerCase();
        const flight = String(a.flight || '').trim();
        return {
          hex,
          label: flight || hex,
          lat: typeof a.lat === 'number' ? a.lat : null,
          lon: typeof a.lon === 'number' ? a.lon : null,
        };
      })
      .filter(a => a.label);
    return { count: ac.length, callsigns: aircraft.map(a => a.label), aircraft };
  } catch (e) {
    console.error('⚠️ Lỗi lấy E-4B Nightwatch:', e.message);
    return null;
  }
}

async function fetchFRED() {
  const key = process.env.FRED_API_KEY;
  if (!key) return null;
  try {
    const getSeries = (id, limit = 2) =>
      http.get(`https://api.stlouisfed.org/fred/series/observations?series_id=${id}&api_key=${key}&file_type=json&sort_order=desc&limit=${limit}`);
    const [nfpRes, cpiRes, unrateRes, fedRes, dgs10Res] = await Promise.all([
      getSeries('PAYEMS', 2),
      getSeries('CPIAUCSL', 13),
      getSeries('UNRATE', 1),
      getSeries('FEDFUNDS', 1),
      getSeries('DGS10', 5),
    ]);
    const nfpObs = nfpRes.data?.observations || [];
    const cpiObs = cpiRes.data?.observations || [];
    const unrateObs = unrateRes.data?.observations || [];
    const fedObs = fedRes.data?.observations || [];
    const dgs10Obs = (dgs10Res.data?.observations || []).find(o => o.value && o.value !== '.');
    if (nfpObs.length < 2 || cpiObs.length < 13 || unrateObs.length < 1) return null;

    const nfpNow = parseFloat(nfpObs[0].value);
    const nfpPrev = parseFloat(nfpObs[1].value);
    const cpiNow = parseFloat(cpiObs[0].value);
    const cpiYearAgo = parseFloat(cpiObs[12].value);
    const unrate = parseFloat(unrateObs[0].value);
    const fedFunds = fedObs[0]?.value ? Number(parseFloat(fedObs[0].value).toFixed(2)) : null;
    const us10y = dgs10Obs?.value ? Number(parseFloat(dgs10Obs.value).toFixed(2)) : null;

    return {
      nfpTotalK: Math.round(nfpNow),
      nfpChangeK: Math.round(nfpNow - nfpPrev),
      cpiYoY: ((cpiNow - cpiYearAgo) / cpiYearAgo) * 100,
      unrate: Number(unrate.toFixed(1)),
      fedFunds,
      us10y,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy FRED:', e.message);
    return null;
  }
}

async function fetchCloudflareOutages() {
  const token = process.env.CLOUDFLARE_RADAR_TOKEN;
  if (!token) return null;
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const [globalRes, vnRes] = await Promise.all([
      http.get('https://api.cloudflare.com/client/v4/radar/annotations/outages?dateRange=1d&limit=5', { headers }),
      http.get('https://api.cloudflare.com/client/v4/radar/annotations/outages?dateRange=7d&location=VN&limit=3', { headers }).catch(() => null),
    ]);
    const list = globalRes.data?.result?.annotations || [];
    const vnList = vnRes?.data?.result?.annotations || [];
    return { count: list.length, vnCount7d: vnList.length };
  } catch (e) {
    console.error('⚠️ Lỗi lấy Cloudflare Radar:', e.message);
    return null;
  }
}

async function fetchCSG() {
  try {
    const res = await http.get('http://www.gonavy.jp/CVLocation.html', { responseType: 'text' });
    const rows = [...String(res.data || '').matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
    const deployed = [];
    const seenShips = new Set();

    for (const row of rows) {
      const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(c =>
        c[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
      );
      if (cells.length < 4) continue;
      const [ship, , remarks] = cells;
      if (!/USS\s+.+\(CVN\s*\d+\)/i.test(ship)) continue;

      const lower = remarks.toLowerCase();
      if (/rcoh|shipyard|dpia|deactivated|return to service/.test(lower)) continue;

      // Check the latest movement segment (before "-------[ Schedule ]")
      const mainText = remarks.split('-------')[0].trim();
      if (/returned to\s+[a-z\s,]+$/i.test(mainText) || /arrived at new homeport/i.test(mainText)) continue;

      const shortName = ship.replace(/^USS\s+/i, '').trim();
      if (seenShips.has(shortName)) continue;
      seenShips.add(shortName);

      // Extract last location phrase after last date token (e.g. 16Nov-14Dec2026, North Arabian Sea ...)
      const segments = mainText.split(/\d{2}[A-Za-z]{3}(?:-\d{2}[A-Za-z]{3})?\d{4},?\s*/);
      const lastLoc = (segments[segments.length - 1] || '').split(/\s+in support of|\s+while underway/i)[0].trim();
      deployed.push({ ship: shortName, location: lastLoc.slice(0, 45) || 'Đang triển khai' });
    }

    return { count: deployed.length, deployed: deployed.slice(0, 4) };
  } catch (e) {
    console.error('⚠️ Lỗi lấy CSG (GoNavy):', e.message);
    return null;
  }
}

async function fetchGPSJam() {
  try {
    const res = await http.get('https://gpsjam.org/data/manifest.csv', { responseType: 'text' });
    const lines = String(res.data || '').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return null;
    const parseRow = (line) => {
      const [date, , count] = line.split(',');
      return { date: (date || '').trim(), count: parseInt(count, 10) };
    };
    const latest = parseRow(lines[lines.length - 1]);
    const prev = parseRow(lines[lines.length - 2]);
    if (!latest.date || isNaN(latest.count)) return null;
    const delta = !isNaN(prev.count) ? latest.count - prev.count : 0;
    return { date: latest.date, count: latest.count, delta };
  } catch (e) {
    console.error('⚠️ Lỗi lấy GPSJam:', e.message);
    return null;
  }
}

async function fetchFIRMS() {
  const key = process.env.FIRMS_MAP_KEY;
  if (!key) return null;
  try {
    for (const source of ['VIIRS_NOAA20_NRT', 'MODIS_NRT']) {
      const res = await http.get(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/${key}/${source}/world/1`, {
        responseType: 'text',
        timeout: 12000,
      });
      const lines = String(res.data || '').trim().split(/\r?\n/);
      const total = Math.max(0, lines.length - 1);
      if (total > 0) return { count24h: total, source };
    }
    return { count24h: 0, source: 'VIIRS_NOAA20_NRT' };
  } catch (e) {
    console.error('⚠️ Lỗi lấy NASA FIRMS:', e.message);
    return null;
  }
}

function getFlightPhase(onGround, vRate) {
  if (onGround) return 'Đã hạ cánh';
  if (typeof vRate === 'number') {
    if (vRate <= -3) return 'Đang hạ độ cao';
    if (vRate >= 3) return 'Đang lấy độ cao';
  }
  return 'Đang bay bằng';
}

async function fetchOpenSky() {
  const clientId = process.env.OPENSKY_CLIENT_ID;
  const clientSecret = process.env.OPENSKY_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  try {
    const tokenRes = await http.post(
      'https://auth.opensky-network.org/auth/realms/opensky-network/protocol/openid-connect/token',
      new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );
    const token = tokenRes.data?.access_token;
    if (!token) return null;
    const statesRes = await http.get('https://opensky-network.org/api/states/all', {
      headers: { Authorization: `Bearer ${token}` },
      timeout: 12000,
    });
    const states = Array.isArray(statesRes.data?.states) ? statesRes.data.states : [];
    const nowSec = statesRes.data?.time || Math.floor(Date.now() / 1000);

    const prevTracked = (await getFinanceSnapshot('alerts:emergency_flights').catch(() => null)) || {};
    const byIcao = new Map();
    const squawkAlerts = [];
    const staleList = [];

    for (const s of states) {
      const icao24 = String(s[0] || '').trim().toLowerCase();
      const callsign = String(s[1] || icao24).trim();
      const country = String(s[2] || '').trim();
      const lastContact = Number(s[4] || 0);
      const lon = typeof s[5] === 'number' ? Number(s[5].toFixed(2)) : null;
      const lat = typeof s[6] === 'number' ? Number(s[6].toFixed(2)) : null;
      const altM = typeof s[7] === 'number' ? Math.round(s[7]) : null;
      const onGround = Boolean(s[8]);
      const speedKmh = typeof s[9] === 'number' ? Math.round(s[9] * 3.6) : null;
      const vRate = typeof s[11] === 'number' ? Number(s[11].toFixed(1)) : null;
      const squawk = String(s[14] || '').trim();

      if (icao24) {
        byIcao.set(icao24, { icao24, callsign, country, altM, onGround, speedKmh, vRate, squawk, lat, lon });
      }

      if (!onGround && (nowSec - lastContact) < 60 && (squawk === '7500' || squawk === '7600' || squawk === '7700')) {
        squawkAlerts.push({
          icao24,
          callsign,
          country,
          squawk,
          altM,
          onGround,
          speedKmh,
          vRate,
          lat,
          lon,
          phase: getFlightPhase(onGround, vRate),
        });
      }
      if (!onGround && lastContact > 0) {
        const ageSec = nowSec - lastContact;
        if (ageSec >= 180) {
          staleList.push({ callsign, country, ageSec });
        }
      }
    }

    // Cross-check candidate squawk alerts with adsb.lol to filter OpenSky stale/dial-twist false positives
    let verifiedAlerts = squawkAlerts;
    if (squawkAlerts.length > 0) {
      try {
        const hexParam = squawkAlerts.map(a => a.icao24).filter(Boolean).join(',');
        if (hexParam) {
          const adsbRes = await http.get(`https://api.adsb.lol/v2/hex/${hexParam}`, { timeout: 6000 });
          const adsbMap = new Map(
            (Array.isArray(adsbRes.data?.ac) ? adsbRes.data.ac : [])
              .map(x => [String(x.hex || '').toLowerCase(), x])
          );
          verifiedAlerts = squawkAlerts.filter(a => {
            const live = adsbMap.get(a.icao24);
            if (!live) return true; // Keep if outside adsb.lol coverage
            const liveSq = String(live.squawk || '').trim();
            return liveSq === '7500' || liveSq === '7600' || liveSq === '7700';
          });
        }
      } catch (_) {
        // Keep OpenSky candidates if adsb.lol check fails
      }
    }

    // Track status updates & resolutions for previously alerted emergency flights
    const emergencyUpdates = [];
    const nextTracked = {};

    for (const f of verifiedAlerts) {
      const prev = prevTracked[f.icao24];
      nextTracked[f.icao24] = {
        icao24: f.icao24,
        callsign: f.callsign,
        country: f.country,
        squawk: f.squawk,
        phase: f.phase,
        altM: f.altM,
        onGround: f.onGround,
      };
      if (prev && prev.squawk === f.squawk && prev.phase !== f.phase) {
        emergencyUpdates.push({
          type: 'phase',
          ...f,
          prevPhase: prev.phase,
        });
      }
    }

    for (const [icao24, prev] of Object.entries(prevTracked)) {
      if (nextTracked[icao24]) continue;
      const current = byIcao.get(icao24);
      if (current) {
        emergencyUpdates.push({
          type: current.onGround ? 'landed' : 'cleared',
          icao24,
          callsign: current.callsign || prev.callsign,
          country: current.country || prev.country,
          prevSquawk: prev.squawk,
          newSquawk: current.squawk,
          altM: current.altM,
          onGround: current.onGround,
        });
      } else {
        emergencyUpdates.push({
          type: 'off_radar',
          icao24,
          callsign: prev.callsign,
          country: prev.country,
          prevSquawk: prev.squawk,
          lastAltM: prev.altM,
        });
      }
    }

    await saveFinanceSnapshot('alerts:emergency_flights', nextTracked).catch(() => {});

    staleList.sort((a, b) => b.ageSec - a.ageSec);
    return {
      airborne: states.length,
      squawkAlerts: verifiedAlerts.slice(0, 5),
      emergencyUpdates: emergencyUpdates.slice(0, 5),
      staleCount: staleList.length,
      staleSample: staleList.slice(0, 3),
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy OpenSky:', e.message);
    return null;
  }
}

async function fetchAIWatch() {
  try {
    const [agiRes, riskRes] = await Promise.all([
      http.get('https://api.manifold.markets/v0/search-markets?term=AGI&filter=open&contractType=BINARY&sort=liquidity&limit=10', { timeout: 6000 }),
      http.get('https://api.manifold.markets/v0/search-markets?term=AI+extinction+risk&filter=open&contractType=BINARY&sort=liquidity&limit=10', { timeout: 6000 }),
    ]);
    const pickBest = (arr, kw, exclude) => {
      const list = Array.isArray(arr) ? arr : [];
      return list.find(m => {
        const q = String(m?.question || '');
        return typeof m?.probability === 'number' && kw.test(q) && (!exclude || !exclude.test(q));
      }) || list.find(m => typeof m?.probability === 'number' && kw.test(String(m?.question || '')));
    };

    const agi = pickBest(
      agiRes.data,
      /will.*AGI.*(before|by)\s+20\d\d/i,
      /I am an|personally|API/i
    ) || pickBest(agiRes.data, /\bAGI\b/i, /I am an|personally/i);
    const risk = pickBest(
      riskRes.data,
      /\bAI\b.*(extinction|doom|existential|catastroph|wipe)/i,
      /prediction market|reward|LessWrong|Yudkowsky/i
    );
    const cleanTitle = (q) => String(q || '').replace(/\s+/g, ' ').trim();
    return {
      agi: agi ? { prob: Math.round(agi.probability * 100), q: cleanTitle(agi.question), url: agi.url || null } : null,
      risk: risk ? { prob: Math.round(risk.probability * 100), q: cleanTitle(risk.question), url: risk.url || null } : null,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy AI Watch (Manifold):', e.message);
    return null;
  }
}

async function fetchMilAir() {
  try {
    const res = await http.get('https://api.adsb.lol/v2/mil', { timeout: 8000 });
    const ac = Array.isArray(res.data?.ac) ? res.data.ac : [];
    const e6bHex = new Set(['ae0410','ae0411','ae0412','ae0413','ae0414','ae0415','ae0416','ae0417','ae0418','ae0419','ae041a','ae041b','ae041c','ae041d','ae041e','ae041f']);
    const cobraBallHex = new Set(['ae01d7']);
    let e6b = 0;
    let rc135 = 0;
    let cobraBall = 0;
    let rq4 = 0;
    let tankers = 0;
    const e6bCallsigns = [];
    const cobraBallCallsigns = [];
    const e6bAircraft = [];
    const cobraBallAircraft = [];

    for (const a of ac) {
      const t = String(a.t || '').toUpperCase();
      const desc = String(a.desc || '').toUpperCase();
      const hex = String(a.hex || '').trim().toLowerCase();
      const cs = String(a.flight || '').trim() || hex;
      if (e6bHex.has(hex) || t === 'E6' || t === 'E6B' || desc.includes('E-6B')) {
        e6b++;
        if (cs) {
          e6bCallsigns.push(cs);
          e6bAircraft.push({ hex, label: cs });
        }
      } else if (cobraBallHex.has(hex) || t === 'R135S' || desc.includes('COBRA BALL') || desc.includes('RC-135S')) {
        rc135++;
        cobraBall++;
        if (cs) {
          cobraBallCallsigns.push(cs);
          cobraBallAircraft.push({ hex, label: cs });
        }
      } else if (t === 'R135' || t === 'RC135' || desc.includes('RC-135')) {
        rc135++;
      } else if (t === 'RQ4' || t === 'Q4' || desc.includes('GLOBAL HAWK')) {
        rq4++;
      } else if (/^(K35|KC|A330|K46)/.test(t)) {
        tankers++;
      }
    }
    return { total: ac.length, e6b, e6bCallsigns, e6bAircraft, rc135, cobraBall, cobraBallCallsigns, cobraBallAircraft, rq4, tankers };
  } catch (e) {
    console.error('⚠️ Lỗi lấy MilAir (adsb.lol):', e.message);
    return null;
  }
}

const rssParser = new Parser();

async function fetchMissileWatch() {
  try {
    const url = 'https://news.google.com/rss/search?q=(%22ballistic+missile%22+OR+%22ICBM%22+OR+%22SLBM%22+OR+%22nuclear+test%22)+when:3d&hl=en-US&gl=US&ceid=US:en';
    const res = await http.get(url, { timeout: 8000, responseType: 'text' });
    const feed = await rssParser.parseString(res.data);
    const items = (Array.isArray(feed.items) ? feed.items : [])
      .filter(i => i?.title && !/game|movie|anime|trailer/i.test(i.title))
      .map(i => {
        const cleanTitle = String(i.title).replace(/\s+/g, ' ').trim();
        return {
          title: cleanTitle.length > 82 ? cleanTitle.slice(0, 79) + '...' : cleanTitle,
        };
      });
    return {
      count72h: items.length,
      topItems: items.slice(0, 2),
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy Missile Watch (RSS):', e.message);
    return null;
  }
}

function extractCvss(cveData) {
  const containers = [cveData?.containers?.cna, ...(cveData?.containers?.adp || [])].filter(Boolean);
  for (const c of containers) {
    for (const m of (c.metrics || [])) {
      const v = m.cvssV4_0 || m.cvssV3_1 || m.cvssV3_0 || m.cvssV2_0;
      if (v && typeof v.baseScore === 'number') {
        return {
          score: v.baseScore,
          severity: String(v.baseSeverity || '').toUpperCase(),
        };
      }
    }
  }
  return null;
}

function summarizePatchStatus(requiredAction, dueDate) {
  const act = String(requiredAction || '').toLowerCase();
  let status = 'Xem khuyến cáo từ hãng';
  if (/apply\s+(?:the\s+)?(?:updates|mitigations|patches)/i.test(act) || /vendor instructions/i.test(act)) {
    status = 'Đã có bản vá / hướng dẫn khắc phục';
  } else if (/discontinue/i.test(act)) {
    status = 'Chưa có bản vá — khuyến cáo ngừng dùng';
  }
  return dueDate ? `${status} (hạn \`${dueDate}\`)` : status;
}

function extractVulnType(vulnName, cwes) {
  const name = String(vulnName || '');
  if (/command injection/i.test(name)) return 'OS Command Injection';
  if (/remote code execution|\bRCE\b/i.test(name)) return 'RCE';
  if (/authentication bypass|improper authentication/i.test(name)) return 'Auth Bypass';
  if (/privilege escalation/i.test(name)) return 'Privilege Escalation';
  if (/sql injection/i.test(name)) return 'SQL Injection';
  if (/buffer overflow|heap|use-after-free|memory corruption|out-of-bounds/i.test(name)) return 'Memory Corruption';
  if (/path traversal|directory traversal/i.test(name)) return 'Path Traversal';
  if (/deserialization/i.test(name)) return 'Insecure Deserialization';
  if (Array.isArray(cwes) && cwes.length > 0) return cwes[0];
  return null;
}

async function fetchCISAKEV() {
  try {
    const res = await http.get('https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json', { timeout: 8000 });
    const list = Array.isArray(res.data?.vulnerabilities) ? res.data.vulnerabilities : [];
    const cutoff = Date.now() - 7 * 86400000;
    const recent = list.filter(v => v.dateAdded && new Date(v.dateAdded).getTime() >= cutoff);
    const latest = list[0];

    let cvss = null;
    if (latest?.cveID) {
      try {
        const cveRes = await http.get(`https://cveawg.mitre.org/api/cve/${encodeURIComponent(latest.cveID)}`, { timeout: 4500 });
        cvss = extractCvss(cveRes.data);
      } catch (_) {}
    }

    return {
      total: list.length,
      recent7d: recent.length,
      latestId: latest?.cveID || null,
      latestDate: latest?.dateAdded || null,
      vendor: latest?.vendorProject || null,
      product: latest?.product || null,
      vulnType: latest ? extractVulnType(latest.vulnerabilityName, latest.cwes) : null,
      cvss,
      patchStatus: latest ? summarizePatchStatus(latest.requiredAction, latest.dueDate) : null,
      ransomware: latest?.knownRansomwareCampaignUse === 'Known',
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy CISA KEV:', e.message);
    return null;
  }
}

async function fetchLaunches() {
  try {
    const res = await http.get('https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=3', { timeout: 8000 });
    const list = Array.isArray(res.data?.results) ? res.data.results : [];
    if (list.length === 0) return null;
    const next = list[0];
    return {
      name: String(next.name || 'Unknown').slice(0, 55),
      netText: next.net ? formatDateTime(next.net) : 'N/A',
      provider: next.launch_service_provider?.name || '',
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy Launch Library:', e.message);
    return null;
  }
}

const GDACS_TYPE_LABELS = {
  TC: 'Bão lớn',
  FL: 'Lũ lụt',
  VO: 'Núi lửa',
  EQ: 'Động đất',
  WF: 'Cháy rừng',
  DR: 'Hạn hán',
};

async function fetchGDACS() {
  try {
    const res = await http.get('https://www.gdacs.org/xml/rss.xml', {
      timeout: 8000,
      responseType: 'text',
    });
    const feed = await gdacsParser.parseString(res.data);
    const items = Array.isArray(feed.items) ? feed.items : [];
    const severe = items
      .filter(i => i.alertLevel === 'Red' || i.alertLevel === 'Orange')
      .map(i => ({
        level: i.alertLevel,
        type: GDACS_TYPE_LABELS[i.eventType] || i.eventType || 'Thảm họa',
        country: String(i.country || '').trim(),
        title: String(i.title || '').replace(/\s+/g, ' ').trim().slice(0, 80),
        link: String(i.link || '').trim(),
      }));
    const red = severe.filter(i => i.level === 'Red');
    const orange = severe.filter(i => i.level === 'Orange');
    return {
      redCount: red.length,
      orangeCount: orange.length,
      topEvents: [...red, ...orange].slice(0, 5),
      redEvents: red.slice(0, 3),
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy UN GDACS:', e.message);
    return null;
  }
}

async function fetchSocialOSINT() {
  const handles = (process.env.OSINT_BSKY_HANDLES || 'reuters.com,apnews.com,bloomberg.com,financialtimes.com')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const rssUrls = (process.env.OSINT_RSS_FEEDS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  const items = [];
  const tasks = [
    ...handles.map(async handle => {
      try {
        const res = await http.get(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(handle)}&limit=3`, { timeout: 6000 });
        const feed = Array.isArray(res.data?.feed) ? res.data.feed : [];
        for (const entry of feed) {
          if (entry.reason) continue; // skip reposts
          const post = entry.post;
          const text = String(post?.record?.text || '').replace(/\s+/g, ' ').trim();
          const createdAt = post?.record?.createdAt ? new Date(post.record.createdAt).getTime() : 0;
          const rkey = String(post?.uri || '').split('/').pop();
          if (!text || !createdAt) continue;
          items.push({
            source: `@${handle}`,
            text: text.length > 150 ? text.slice(0, 147) + '...' : text,
            url: rkey ? `https://bsky.app/profile/${handle}/post/${rkey}` : null,
            ts: createdAt,
          });
        }
      } catch (_) {}
    }),
    ...rssUrls.map(async url => {
      try {
        const res = await http.get(url, { timeout: 7000, responseType: 'text' });
        const feed = await rssParser.parseString(res.data);
        const feedTitle = String(feed.title || 'X/RSS').replace(/\s+/g, ' ').trim().slice(0, 24);
        for (const entry of (feed.items || []).slice(0, 4)) {
          const text = String(entry.title || entry.contentSnippet || '').replace(/\s+/g, ' ').trim();
          const ts = entry.isoDate ? new Date(entry.isoDate).getTime() : (entry.pubDate ? new Date(entry.pubDate).getTime() : Date.now());
          if (!text) continue;
          items.push({
            source: feedTitle,
            text: text.length > 150 ? text.slice(0, 147) + '...' : text,
            url: entry.link || null,
            ts: isNaN(ts) ? Date.now() : ts,
          });
        }
      } catch (_) {}
    }),
  ];

  await Promise.allSettled(tasks);
  items.sort((a, b) => b.ts - a.ts);
  const seen = new Set();
  const deduped = [];
  for (const it of items) {
    const key = it.text.slice(0, 55).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(it);
    if (deduped.length >= 8) break;
  }
  return deduped.length > 0 ? { items: deduped, sourcesCount: handles.length + rssUrls.length } : null;
}

const DEFCON_NAMES = {
  1: 'COCKED PISTOL',
  2: 'FAST PACE',
  3: 'ROUND HOUSE',
  4: 'DOUBLE TAKE',
  5: 'FADE OUT',
};

async function fetchDEFCON() {
  try {
    const res = await http.get('https://www.defconlevel.com/current-level.php', {
      timeout: 8000,
      responseType: 'text',
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    });
    const text = String(res.data || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const m = text.match(/OSINT Estimate\s+DEFCON\s*([1-5])\s+([A-Z\s]+?)\s+LIVE/i)
      || text.match(/DEFCON\s*([1-5])\s*\(([^)]+)\)/i)
      || text.match(/DEFCON\s*([1-5])/i);
    if (!m) return null;
    const level = Number(m[1]);
    const codeName = (m[2] || DEFCON_NAMES[level] || '').trim();
    const descMatch = text.match(new RegExp(`DEFCON\\s*${level}\\s*\\([^)]+\\):\\s*([^.]+)`, 'i'));
    const driverMatch = text.match(/Primary driver:\s*([^<\n]+?)(?:\s+Market signals:|\s+Rapid Alerts|$)/i);
    const decodeEnt = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&#039;/g, "'").replace(/&quot;/g, '"').trim();
    const driver = driverMatch ? decodeEnt(driverMatch[1]).slice(0, 140) : null;
    return {
      level,
      codeName: codeName || DEFCON_NAMES[level] || '',
      summary: descMatch ? descMatch[1].trim() : null,
      driver,
      url: 'https://www.defconlevel.com/current-level.php',
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy DEFCON (OSINT):', e.message);
    return null;
  }
}

async function fetchClimate() {
  try {
    const [co2Res, tempRes, arcticRes] = await Promise.allSettled([
      http.get('https://global-warming.org/api/co2-api', { timeout: 8000 }),
      http.get('https://global-warming.org/api/temperature-api', { timeout: 8000 }),
      http.get('https://global-warming.org/api/arctic-api', { timeout: 8000 }),
    ]);
    const co2 = co2Res.status === 'fulfilled' ? co2Res.value.data?.co2?.slice(-1)[0] : null;
    const temp = tempRes.status === 'fulfilled' ? tempRes.value.data?.result?.slice(-1)[0] : null;
    const arcticObj = arcticRes.status === 'fulfilled' && arcticRes.value.data?.arcticData?.data
      ? Object.values(arcticRes.value.data.arcticData.data).slice(-1)[0]
      : null;
    if (!co2 && !temp && !arcticObj) return null;
    return {
      co2Ppm: co2?.cycle ? Number(co2.cycle).toFixed(2) : null,
      co2Date: co2 ? `${co2.day}/${co2.month}/${co2.year}` : null,
      tempAnomaly: temp?.station ? Number(temp.station).toFixed(2) : (temp?.land ? Number(temp.land).toFixed(2) : null),
      arcticAreaM: typeof arcticObj?.value === 'number' ? arcticObj.value.toFixed(2) : null,
      arcticAnom: typeof arcticObj?.anom === 'number' ? arcticObj.anom.toFixed(2) : null,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy Climate (global-warming):', e.message);
    return null;
  }
}

async function fetchUNHCR() {
  try {
    const year = new Date().getUTCFullYear() - 1;
    const res = await http.get(`https://api.unhcr.org/population/v1/population/?limit=1&year=${year}`, { timeout: 8000 });
    const item = res.data?.items?.[0];
    if (!item) return null;
    return {
      year: item.year || year,
      refugeesM: (Number(item.refugees || 0) / 1e6).toFixed(2),
      idpsM: (Number(item.idps || 0) / 1e6).toFixed(2),
      asylumM: (Number(item.asylum_seekers || 0) / 1e6).toFixed(2),
      statelessM: (Number(item.stateless || 0) / 1e6).toFixed(2),
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy UNHCR:', e.message);
    return null;
  }
}

async function fetchWHO() {
  try {
    const res = await http.get('https://www.who.int/api/news/diseaseoutbreaknews?sf_culture=en', { timeout: 8000 });
    const list = Array.isArray(res.data?.value) ? res.data.value : [];
    const sorted = list
      .filter(v => v?.Title && v?.PublicationDate)
      .sort((a, b) => new Date(b.PublicationDate) - new Date(a.PublicationDate));
    const latest = sorted[0];
    if (!latest) return null;
    return {
      title: String(latest.Title).trim(),
      timeMs: new Date(latest.PublicationDate).getTime() || null,
      url: latest.UrlName ? `https://www.who.int/emergencies/disease-outbreak-news/item/${latest.UrlName}` : null,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy WHO DONs:', e.message);
    return null;
  }
}

async function fetchVolcanoes() {
  try {
    const res = await http.get('https://volcanoes.usgs.gov/hans-public/api/volcano/getElevatedVolcanoes', { timeout: 8000 });
    const list = Array.isArray(res.data) ? res.data : [];
    const top = list.slice(0, 3).map(v => ({
      name: v.volcano_name || 'Unknown',
      alert: v.alert_level || 'ADVISORY',
      color: v.color_code || 'YELLOW',
    }));
    return {
      count: list.length,
      hasWarning: list.some(v => /WARNING/i.test(String(v.alert_level || ''))),
      top,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy USGS Volcanoes:', e.message);
    return null;
  }
}

async function fetchNEO() {
  try {
    const res = await http.get('https://ssd-api.jpl.nasa.gov/cad.api?dist-max=0.05&date-min=now&sort=date&limit=3', { timeout: 8000 });
    const rows = Array.isArray(res.data?.data) ? res.data.data : [];
    const first = rows[0];
    const distAu = first ? Number(first[4]) : null;
    return {
      count: Number(res.data?.count || rows.length),
      closest: first ? {
        name: String(first[0] || '').trim(),
        date: String(first[3] || '').trim(),
        distLd: typeof distAu === 'number' && !isNaN(distAu) ? Number((distAu * 389.17).toFixed(1)) : null,
        velKms: first[7] ? Number(first[7]).toFixed(1) : null,
      } : null,
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy NASA JPL NEO:', e.message);
    return null;
  }
}

async function fetchVNAirQuality() {
  try {
    const res = await http.get('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=10.8231,21.0285&longitude=106.6297,105.8542&current=us_aqi,pm2_5', { timeout: 8000 });
    const arr = Array.isArray(res.data) ? res.data : [];
    if (arr.length < 2) return null;
    return {
      hcm: {
        aqi: Math.round(Number(arr[0]?.current?.us_aqi ?? 0)),
        pm25: Number(arr[0]?.current?.pm2_5 ?? 0).toFixed(1),
      },
      hn: {
        aqi: Math.round(Number(arr[1]?.current?.us_aqi ?? 0)),
        pm25: Number(arr[1]?.current?.pm2_5 ?? 0).toFixed(1),
      },
    };
  } catch (e) {
    console.error('⚠️ Lỗi lấy Open-Meteo AQI:', e.message);
    return null;
  }
}

async function fetchCloudStatus() {
  const targets = [
    { name: 'OpenAI', url: 'https://status.openai.com/api/v2/status.json', page: 'https://status.openai.com/' },
    { name: 'Claude', url: 'https://status.anthropic.com/api/v2/status.json', page: 'https://status.anthropic.com/' },
    { name: 'GitHub', url: 'https://www.githubstatus.com/api/v2/status.json', page: 'https://www.githubstatus.com/' },
    { name: 'Cloudflare', url: 'https://www.cloudflarestatus.com/api/v2/status.json', page: 'https://www.cloudflarestatus.com/' },
  ];
  const results = await Promise.allSettled(
    targets.map(t => http.get(t.url, { timeout: 6000 }).then(r => ({
      name: t.name,
      page: t.page,
      indicator: String(r.data?.status?.indicator || 'none').toLowerCase(),
      description: String(r.data?.status?.description || 'Operational'),
    })))
  );
  const services = results
    .filter(r => r.status === 'fulfilled')
    .map(r => r.value);
  if (services.length === 0) return null;
  const incidents = services.filter(s => s.indicator !== 'none');
  return {
    total: services.length,
    okCount: services.length - incidents.length,
    incidents,
    services,
  };
}

async function fetchPolymarket() {
  try {
    const [geoRes, finRes] = await Promise.allSettled([
      http.get('https://gamma-api.polymarket.com/events?tag_slug=geopolitics&active=true&closed=false&order=volume24hr&ascending=false&limit=6', { timeout: 8000 }),
      http.get('https://gamma-api.polymarket.com/events?tag_slug=finance&active=true&closed=false&order=volume24hr&ascending=false&limit=6', { timeout: 8000 }),
    ]);
    const rawList = [
      ...(geoRes.status === 'fulfilled' && Array.isArray(geoRes.value.data) ? geoRes.value.data : []),
      ...(finRes.status === 'fulfilled' && Array.isArray(finRes.value.data) ? finRes.value.data : []),
    ];
    const picked = [];
    const seen = new Set();
    for (const ev of rawList) {
      if (!ev?.title || !ev?.slug || seen.has(ev.slug)) continue;
      const m = Array.isArray(ev.markets) && ev.markets.length === 1 ? ev.markets[0] : null;
      if (!m || !m.outcomePrices) continue;
      let yesProb = null;
      try {
        const prices = typeof m.outcomePrices === 'string' ? JSON.parse(m.outcomePrices) : m.outcomePrices;
        if (Array.isArray(prices) && prices.length > 0) {
          yesProb = Math.round(Number(prices[0]) * 1000) / 10;
        }
      } catch (_) {}
      if (yesProb === null || isNaN(yesProb)) continue;
      seen.add(ev.slug);
      picked.push({
        title: String(ev.title).trim(),
        prob: yesProb,
        vol24h: Math.round(Number(ev.volume24hr || 0)),
        url: `https://polymarket.com/event/${ev.slug}`,
      });
    }
    picked.sort((a, b) => b.vol24h - a.vol24h);
    return picked.length > 0 ? { top: picked.slice(0, 3) } : null;
  } catch (e) {
    console.error('⚠️ Lỗi lấy Polymarket:', e.message);
    return null;
  }
}

async function collectMacroAndIntel() {
  const [vix, usgs, kp, iss, e4b, milAir, csg, gpsjam, aiWatch, cisaKev, launches, missileWatch, gdacs, fred, outages, firms, opensky, osintFeed, defcon, climate, unhcr, who, volcanoes, neo, vnAqi, cloudStatus, polymarket] = await Promise.all([
    fetchVIX(),
    fetchUSGS(),
    fetchNOAAKp(),
    fetchISS(),
    fetchE4B(),
    fetchMilAir(),
    fetchCSG(),
    fetchGPSJam(),
    fetchAIWatch(),
    fetchCISAKEV(),
    fetchLaunches(),
    fetchMissileWatch(),
    fetchGDACS(),
    fetchFRED(),
    fetchCloudflareOutages(),
    fetchFIRMS(),
    fetchOpenSky(),
    fetchSocialOSINT(),
    fetchDEFCON(),
    fetchClimate(),
    fetchUNHCR(),
    fetchWHO(),
    fetchVolcanoes(),
    fetchNEO(),
    fetchVNAirQuality(),
    fetchCloudStatus(),
    fetchPolymarket(),
  ]);

  const raw = {
    population: getWorldPopulation(),
    baselines: BASELINES,
    vix,
    usgs,
    kp,
    iss,
    e4b,
    milAir,
    csg,
    gpsjam,
    aiWatch,
    cisaKev,
    launches,
    missileWatch,
    gdacs,
    fred,
    outages,
    firms,
    opensky,
    osintFeed,
    defcon,
    climate,
    unhcr,
    who,
    volcanoes,
    neo,
    vnAqi,
    cloudStatus,
    polymarket,
  };

  const assessment = scoreIndicators(raw);
  return {
    macroText: formatMacroMessage(raw, assessment),
    intelText: formatIntelMessage(raw, assessment),
    macroEmbeds: [buildMacroEmbed(raw, assessment)],
    intelEmbeds: buildIntelEmbeds(raw, assessment),
    alerts: detectCriticalAlerts(raw, assessment),
    raw,
    assessment,
  };
}

module.exports = {
  getWorldPopulation,
  fetchVIX,
  fetchUSGS,
  fetchNOAAKp,
  fetchISS,
  fetchE4B,
  fetchMilAir,
  fetchCSG,
  fetchGPSJam,
  fetchCISAKEV,
  fetchLaunches,
  fetchMissileWatch,
  fetchGDACS,
  fetchFRED,
  fetchCloudflareOutages,
  fetchFIRMS,
  fetchOpenSky,
  fetchAIWatch,
  fetchSocialOSINT,
  fetchDEFCON,
  fetchClimate,
  fetchUNHCR,
  fetchWHO,
  fetchVolcanoes,
  fetchNEO,
  fetchVNAirQuality,
  fetchCloudStatus,
  fetchPolymarket,
  collectMacroAndIntel,
};
