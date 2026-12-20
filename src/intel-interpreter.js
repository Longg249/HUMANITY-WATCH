const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { CHANNELS, formatDateTime } = require('./config');
const { getLang, t } = require('./i18n');

const GLOSSARY_TEXT =
  `📖 **TỪ ĐIỂN NHANH CHỈ SỐ VĨ MÔ & OSINT**\n\n` +
  `• **VIX (Chỉ số Sợ hãi):** Đo biến động kỳ vọng S&P 500. \`<15\` êm ả, \`15–25\` thận trọng, \`>25\` hoảng loạn (USD/Vàng thường tăng, Crypto/CK dễ giảm).\n` +
  `• **NFP (Bảng lương phi nông nghiệp Mỹ):** Việc làm mới tháng trước. Cao hơn dự báo nhiều → Fed khó hạ lãi suất → USD tăng, Vàng/Crypto chịu áp lực.\n` +
  `• **CPI (Lạm phát Mỹ YoY):** \`>=3.0%\` là nóng (giữ lãi suất cao); \`<3.0%\` và giảm là hạ nhiệt (tích cực cho tài sản rủi ro).\n` +
  `• **E-4B Nightwatch:** 4 máy bay chỉ huy hạt nhân ("Doomsday Plane") của Mỹ. \`>=2\` chiếc bay hoặc callsign bất thường là tín hiệu cảnh giác quân sự.\n` +
  `• **Kp-index (Bão từ NOAA):** Thang \`0–9\`. \`>=5\` là bão từ, có thể nhiễu GPS, vệ tinh và lưới điện.\n` +
  `• **USGS >=6.0M:** Động đất mạnh toàn cầu trong 24h có nguy cơ ảnh hưởng chuỗi cung ứng hoặc cáp quang biển.\n` +
  `• **Doomsday Clock:** Đồng hồ Tận thế của BAS (mức 2026: **85 giây** trước nửa đêm).`;

const GLOSSARY_TEXT_EN =
  `📖 **QUICK GLOSSARY: MACRO & OSINT INDICATORS**\n\n` +
  `• **VIX (Fear Index):** Expected S&P 500 volatility. \`<15\` calm, \`15–25\` cautious, \`>25\` panic (USD/Gold up, Crypto/Equities pressured).\n` +
  `• **NFP (US Non-Farm Payrolls):** Monthly US job additions. Hotter than expected → Fed holds rates higher → USD ↑, Gold/Crypto ↓.\n` +
  `• **CPI (US Inflation YoY):** \`>=3.0%\` hot (hawkish Fed); \`<3.0%\` cooling (risk-on positive).\n` +
  `• **E-4B Nightwatch:** 4 US nuclear command ("Doomsday") aircraft. \`>=2\` airborne simultaneously signals elevated military readiness.\n` +
  `• **Kp-index (NOAA Geomagnetic):** \`0–9\` scale. \`>=5\` geomagnetic storm (GPS/satellite/grid interference).\n` +
  `• **USGS >=6.0M:** Major global earthquakes in 24h risking supply chains or subsea cables.\n` +
  `• **Doomsday Clock:** BAS existential risk clock (2026: **85 seconds** to midnight).`;

function getGlossaryText(lang = getLang()) {
  return lang === 'en' ? GLOSSARY_TEXT_EN : GLOSSARY_TEXT;
}

function scoreIndicators(data, lang = getLang()) {
  let score = 0;
  const signals = [];

  if (typeof data.vix?.price === 'number') {
    const v = data.vix.price;
    if (v > 25) {
      score += 2;
      signals.push({ name: 'VIX', status: '🔴', pts: 2, note: `${v.toFixed(2)} (>25: Hoảng loạn — USD/Vàng ↑, Crypto/CK ↓)` });
    } else if (v >= 15) {
      score += 1;
      signals.push({ name: 'VIX', status: '🟡', pts: 1, note: `${v.toFixed(2)} (15–25: Thận trọng)` });
    } else {
      signals.push({ name: 'VIX', status: '🟢', pts: 0, note: `${v.toFixed(2)} (<15: Ổn định)` });
    }
  }

  if (typeof data.fred?.cpiYoY === 'number') {
    const cpi = data.fred.cpiYoY;
    if (cpi >= 3.0) {
      score += 1;
      signals.push({ name: 'CPI', status: '🔴', pts: 1, note: `${cpi.toFixed(2)}% (>=3%: Lạm phát dai dẳng, Fed khó hạ lãi suất)` });
    } else {
      signals.push({ name: 'CPI', status: '🟢', pts: 0, note: `${cpi.toFixed(2)}% (<3%: Hạ nhiệt)` });
    }
  }

  if (typeof data.fred?.nfpChangeK === 'number') {
    const nfp = data.fred.nfpChangeK;
    if (nfp > 200) {
      score += 1;
      signals.push({ name: 'NFP', status: '🔴', pts: 1, note: `+${nfp}K (Nóng — USD ↑, Vàng/Crypto chịu áp lực)` });
    } else {
      signals.push({ name: 'NFP', status: '🟢', pts: 0, note: `${nfp >= 0 ? '+' : ''}${nfp}K (Ổn định/Mát)` });
    }
  }

  if (typeof data.e4b?.count === 'number') {
    const c = data.e4b.count;
    if (c >= 2) {
      score += 2;
      signals.push({ name: 'E-4B', status: '🔴', pts: 2, note: `${c}/4 chiếc đang bay (Cảnh giác cao)` });
    } else if (c === 1) {
      score += 1;
      signals.push({ name: 'E-4B', status: '🟡', pts: 1, note: `1/4 chiếc đang bay (Theo dõi)` });
    } else {
      signals.push({ name: 'E-4B', status: '🟢', pts: 0, note: `0/4 chiếc trên không` });
    }
  }

  if (typeof data.usgs?.count24h === 'number') {
    if (data.usgs.count24h >= 1) {
      score += 1;
      signals.push({ name: 'USGS', status: '🔴', pts: 1, note: `${data.usgs.count24h} trận >=6.0M trong 24h` });
    } else {
      signals.push({ name: 'USGS', status: '🟢', pts: 0, note: `Không có động đất >=6.0M trong 24h` });
    }
  }

  if (typeof data.kp?.value === 'number') {
    const kp = data.kp.value;
    if (kp >= 5) {
      score += 1;
      signals.push({ name: 'Bão từ', status: '🔴', pts: 1, note: `Kp ${kp} (>=5: Bão từ — rủi ro GPS/vệ tinh)` });
    } else if (kp >= 4) {
      signals.push({ name: 'Bão từ', status: '🟡', pts: 0, note: `Kp ${kp} (4.0–4.9: Nhiễu nhẹ)` });
    } else {
      signals.push({ name: 'Bão từ', status: '🟢', pts: 0, note: `Kp ${kp} (<4: Yên tĩnh)` });
    }
  }

  if (typeof data.outages?.count === 'number') {
    if (data.outages.count >= 1) {
      score += 1;
      signals.push({ name: 'Radar', status: '🔴', pts: 1, note: `${data.outages.count} sự cố mạng lớn` });
    } else {
      signals.push({ name: 'Radar', status: '🟢', pts: 0, note: `Hạ tầng mạng ổn định` });
    }
  }

  if (typeof data.cisaKev?.recent7d === 'number') {
    if (data.cisaKev.recent7d >= 15) {
      score += 1;
      signals.push({ name: 'CISA KEV', status: '🔴', pts: 1, note: `${data.cisaKev.recent7d} lỗ hổng KEV/7 ngày (tăng cao)` });
    } else {
      signals.push({ name: 'CISA KEV', status: '🟢', pts: 0, note: `${data.cisaKev.recent7d} KEV/7 ngày` });
    }
  }

  if (data.opensky) {
    const sqCount = (data.opensky.squawkAlerts || []).length;
    if (sqCount > 0) {
      score += 1;
      signals.push({ name: 'Squawk', status: '🔴', pts: 1, note: `${sqCount} chuyến bay 7500/7600/7700` });
    } else {
      signals.push({ name: 'Squawk', status: '🟢', pts: 0, note: `0 chuyến bay khẩn cấp` });
    }
  }

  if (typeof data.gpsjam?.delta === 'number') {
    if (data.gpsjam.delta >= 50 || data.gpsjam.count >= 700) {
      score += 1;
      signals.push({ name: 'GPSJam', status: '🟡', pts: 1, note: `${data.gpsjam.count} vùng (+${data.gpsjam.delta})` });
    } else {
      signals.push({ name: 'GPSJam', status: '🟢', pts: 0, note: `${data.gpsjam.count} vùng` });
    }
  }
  if (typeof data.defcon?.level === 'number') {
    const lv = data.defcon.level;
    if (lv <= 2) {
      score += 2;
      signals.push({ name: 'DEFCON', status: '🔴', pts: 2, note: `DEFCON ${lv}` });
    } else if (lv === 3) {
      score += 1;
      signals.push({ name: 'DEFCON', status: '🟡', pts: 1, note: `DEFCON ${lv}` });
    } else {
      signals.push({ name: 'DEFCON', status: '🟢', pts: 0, note: `DEFCON ${lv}` });
    }
  }

  let level = t('🟢 BÌNH THƯỜNG', '🟢 NORMAL', lang);
  let color = 0x2ecc71;
  let impact = t(
    'Rủi ro hệ thống thấp — thị trường vận động theo cung cầu bình thường.',
    'Low systemic risk — markets moving on normal supply and demand.',
    lang
  );
  if (score >= 6) {
    level = t('🔴 BÁO ĐỘNG ĐỎ', '🔴 RED ALERT', lang);
    color = 0xe74c3c;
    impact = t(
      'Nhiều tín hiệu căng thẳng đồng thời — ưu tiên phòng thủ (USD, Vàng), thận trọng tài sản rủi ro.',
      'Multiple simultaneous stress signals — favor defensive assets (USD, Gold), cautious on risk.',
      lang
    );
  } else if (score >= 3) {
    level = t('🟡 CẢNH GIÁC', '🟡 ELEVATED', lang);
    color = 0xf1c40f;
    impact = t(
      'Biến động gia tăng — theo dõi sát tỷ giá USD/VND, Vàng và Crypto.',
      'Volatility rising — monitor USD, Gold, and Crypto closely.',
      lang
    );
  }

  return { score, level, color, impact, signals };
}

function getStatusActionButtons(lang = getLang()) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('intel_lang_toggle')
        .setLabel(lang === 'en' ? '🌐 Ngôn ngữ: English → Tiếng Việt' : '🌐 Language: Tiếng Việt → English')
        .setStyle(ButtonStyle.Primary),
    ),
  ];
}

function getActionButtons(scope = 'summary', lang = getLang()) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('intel_glossary')
        .setLabel(t('📖 Từ điển nhanh', '📖 Quick Glossary', lang))
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`intel_ai_summary:${scope}`)
        .setLabel(t('🤖 AI Tóm tắt tác động', '🤖 AI Impact Summary', lang))
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId('intel_lang_toggle')
        .setLabel(lang === 'en' ? '🌐 Tiếng Việt' : '🌐 English')
        .setStyle(ButtonStyle.Secondary),
    ),
  ];
}

function buildAiSummaryPrompt(scope, snap, lang = getLang()) {
  if (lang === 'en') {
    const scopeFocusEn = {
      strategic: 'focusing on Strategic Security, Military Air (E-4B, E-6B, Cobra Ball, CSG), DEFCON, GPSJam, Squawk, and CISA KEV',
      geo: 'focusing on Geology, Space & Infrastructure (USGS/EMSC, UN GDACS, NOAA Kp, Volcanoes, JPL NEO, Cloudflare Radar, NASA FIRMS)',
      osint_feed: 'focusing on the latest X / Bluesky OSINT breaking news and geopolitical/market impact',
      finance: 'focusing on FX, Crypto, Gold, Crude Oil, and Equities',
      macro: 'focusing on US Macro (VIX, NFP, CPI, Unemployment, Fed Funds, US 10Y)',
      summary: 'covering overall Macro, OSINT, Systemic Risk, and Markets',
    }[scope] || 'covering overall Macro, OSINT, and Markets';

    return (
      `Summarize concisely in 3-4 bullet points in English (${scopeFocusEn}) explaining direct impact on USD, Gold, Crypto, and daily life based on this latest snapshot:\n` +
      JSON.stringify(snap).slice(0, 3500)
    );
  }

  const scopeFocus = {
    strategic: 'trọng tâm là An ninh Chiến lược, Không quân (E-4B, E-6B, Cobra Ball, CSG), DEFCON, GPSJam, Squawk và lỗ hổng CISA KEV',
    geo: 'trọng tâm là Địa chất, Không gian & Hạ tầng (USGS/EMSC, UN GDACS, NOAA Kp, Núi lửa, Tiểu hành tinh, Cloudflare Radar, NASA FIRMS)',
    osint_feed: 'trọng tâm là các tin nóng X / Bluesky OSINT mới nhất và tác động địa chính trị / thị trường',
    finance: 'trọng tâm là Tỷ giá, Crypto, Giá vàng, Xăng dầu và Chứng khoán VN',
    macro: 'trọng tâm là Vĩ mô Mỹ (VIX, NFP, CPI, Thất nghiệp, Fed Funds, US 10Y)',
    summary: 'tổng hợp toàn cảnh Vĩ mô, OSINT, Rủi ro hệ thống và Thị trường',
  }[scope] || 'tổng hợp toàn cảnh Vĩ mô, OSINT và Thị trường';

  return (
    `Hãy tóm tắt ngắn gọn trong 3-4 gạch đầu dòng bằng tiếng Việt (${scopeFocus}) nêu rõ tác động trực tiếp đến USD, Vàng, Crypto và đời sống dựa trên dữ liệu mới nhất sau:\n` +
    JSON.stringify(snap).slice(0, 3500)
  );
}

const DIVIDER = '────────────────────────';

function buildMacroEmbed(data, assessment, lang = getLang()) {
  const sections = [];

  if (data.vix) {
    const diff = data.vix.price - data.vix.prevClose;
    const pct = data.vix.prevClose ? (diff / data.vix.prevClose) * 100 : 0;
    const sign = diff >= 0 ? '+' : '';
    const icon = data.vix.price > 25 ? '🔴' : data.vix.price >= 15 ? '🟡' : '🟢';
    const state = data.vix.price > 25
      ? 'Hoảng loạn (`>25`) → USD/Vàng tăng, Crypto/CK chịu áp lực'
      : data.vix.price >= 15
        ? 'Thận trọng (`15–25`) → Dòng tiền phòng thủ nhẹ'
        : 'Êm ả (`<15`) → Ưu tiên tài sản rủi ro';
    sections.push([
      `### ${icon} [CHỈ SỐ SỢ HÃI (VIX)](https://finance.yahoo.com/quote/%5EVIX)`,
      `• **Giá:** \`${data.vix.price.toFixed(2)}\` (${sign}${diff.toFixed(2)} / ${sign}${pct.toFixed(2)}%)`,
      `• **Trạng thái:** ${state}`,
    ].join('\n\n'));
  } else {
    sections.push(`### ⚪ [CHỈ SỐ SỢ HÃI (VIX)](https://finance.yahoo.com/quote/%5EVIX)\n\n*Chưa có dữ liệu*`);
  }

  if (data.fred) {
    const cpiIcon = data.fred.cpiYoY >= 3.0 ? '🔴' : '🟢';
    const nfpIcon = data.fred.nfpChangeK > 200 ? '🔴' : '🟢';
    const rateParts = [];
    if (typeof data.fred.fedFunds === 'number') rateParts.push(`**Lãi suất Fed:** \`${data.fred.fedFunds.toFixed(2)}%\``);
    if (typeof data.fred.us10y === 'number') rateParts.push(`**US 10Y:** \`${data.fred.us10y.toFixed(2)}%\``);
    sections.push([
      `### 💼 [VIỆC LÀM, LÃI SUẤT & LẠM PHÁT MỸ (FRED)](https://fred.stlouisfed.org/)`,
      `${nfpIcon} **NFP:** \`${data.fred.nfpTotalK.toLocaleString()}K\` (${data.fred.nfpChangeK >= 0 ? '+' : ''}${data.fred.nfpChangeK}K/tháng) | **Thất nghiệp:** \`${data.fred.unrate}%\``,
      `${cpiIcon} **CPI (YoY):** \`${data.fred.cpiYoY.toFixed(2)}%\` *(ngưỡng nóng >=3.0%)*${rateParts.length ? ` | ${rateParts.join(' | ')}` : ''}`,
    ].join('\n\n'));
  } else {
    sections.push([
      `### 💼 [VIỆC LÀM & LẠM PHÁT MỸ (FRED)](https://fred.stlouisfed.org/)`,
      `• *Chưa cấu hình \`FRED_API_KEY\`*`,
      `• **Ngưỡng theo dõi:** NFP \`>+200K\` hoặc CPI \`>=3.0%\` → Fed giữ lãi suất cao, USD ↑`,
    ].join('\n\n'));
  }

  if (data.polymarket?.top?.length > 0) {
    const pLines = data.polymarket.top.map(p => {
      const q = p.title.length > 52 ? p.title.slice(0, 49) + '...' : p.title;
      return `• [${q}](${p.url}): \`${p.prob}%\` *(Vol 24h: $${p.vol24h.toLocaleString('en-US')})*`;
    });
    sections.push([
      `### 🎲 [DỰ ĐOÁN TIỀN THẬT (POLYMARKET)](https://polymarket.com/)`,
      ...pLines,
    ].join('\n\n'));
  }

  sections.push([
    `### 🎯 ĐIỂM RỦI RO TỔNG HỢP: ${assessment.level} (${assessment.score} điểm)`,
    `> 💡 ${assessment.impact}`,
  ].join('\n\n'));

  return new EmbedBuilder()
    .setColor(assessment.color)
    .setTitle(t('🌐 KINH TẾ VĨ MÔ (#macro-economy)', '🌐 MACROECONOMY (#macro-economy)', lang))
    .setDescription(sections.join(`\n${DIVIDER}\n`))
    .setFooter({ text: `HUMANITY-WATCH • ${t('Cập nhật', 'Updated', lang)} ${formatDateTime()}` })
    .setTimestamp();
}

function buildStaticMapUrl(lat, lon, zoom = 5) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) return null;
  const la = Number(lat).toFixed(4);
  const lo = Number(lon).toFixed(4);
  return `https://static-maps.yandex.ru/1.x/?ll=${lo},${la}&z=${zoom}&l=map&size=600,300&pt=${lo},${la},pm2rdm&lang=en_US`;
}

function fmtDiscordTime(msOrIso) {
  if (!msOrIso) return null;
  const ms = typeof msOrIso === 'number' ? msOrIso : new Date(msOrIso).getTime();
  if (!ms || isNaN(ms)) return null;
  const unix = Math.floor(ms / 1000);
  return `<t:${unix}:f> (<t:${unix}:R>)`;
}

function fmtAircraftLinks(aircraft, callsigns, limit = 3) {
  if (Array.isArray(aircraft) && aircraft.length > 0) {
    return aircraft.slice(0, limit)
      .map(a => (a.hex ? `[${a.label}](https://globe.adsb.lol/?icao=${a.hex})` : `\`${a.label}\``))
      .join(', ');
  }
  if (Array.isArray(callsigns) && callsigns.length > 0) {
    return callsigns.slice(0, limit).join(', ');
  }
  return '';
}

function buildIntelEmbeds(data, assessment, lang = getLang()) {
  const sections = [];

  const eIcon = !data.e4b ? '⚪' : data.e4b.count >= 2 ? '🔴' : data.e4b.count === 1 ? '🟡' : '🟢';
  const eNote = !data.e4b
    ? '*Không lấy được dữ liệu*'
    : data.e4b.count >= 2
      ? 'Cảnh giác quân sự cao'
      : data.e4b.count === 1
        ? '1 chiếc đang hoạt động'
        : 'Bình thường *(ngưỡng >=2 chiếc)*';
  const eLinks = fmtAircraftLinks(data.e4b?.aircraft, data.e4b?.callsigns, 4);
  const eCountText = data.e4b ? `\`${data.e4b.count}/4\` đang bay${eLinks ? ` (${eLinks})` : ''} — ${eNote}` : eNote;
  const strategicLines = [
    '### ☢️ AN NINH CHIẾN LƯỢC & AI',
    `${eIcon} **[E-4B Nightwatch](https://globe.adsb.lol/):** ${eCountText}`,
  ];
  if (data.defcon) {
    const d = data.defcon;
    const dIcon = d.level <= 2 ? '🔴' : d.level === 3 ? '🟡' : '🟢';
    const dInfo = [d.codeName ? `*${d.codeName}*` : null, d.summary || null].filter(Boolean).join(' — ');
    const driverLine = d.driver ? `\n> ${t('Nguyên nhân', 'Primary driver', lang)}: **${d.driver}**` : '';
    strategicLines.push(`${dIcon} **[DEFCON (OSINT Estimate)](${d.url}):** \`DEFCON ${d.level}\`${dInfo ? ` (${dInfo})` : ''}${driverLine}`);
  }
  if (data.milAir) {
    const e6Links = fmtAircraftLinks(data.milAir.e6bAircraft, data.milAir.e6bCallsigns, 2);
    const cbLinks = fmtAircraftLinks(data.milAir.cobraBallAircraft, data.milAir.cobraBallCallsigns, 2);
    const e6Note = e6Links ? ` (${e6Links})` : '';
    const cbNote = cbLinks ? ` (${cbLinks})` : '';
    strategicLines.push(
      `🛩️ **[Không quân Chiến lược (adsb.lol)](https://globe.adsb.lol/):** \`${data.milAir.total}\` máy bay quân sự | ` +
      `E-6B TACAMO \`${data.milAir.e6b}\`${e6Note} · RC-135 \`${data.milAir.rc135}\` (Cobra Ball \`${data.milAir.cobraBall || 0}\`${cbNote}) · RQ-4 \`${data.milAir.rq4}\` · Tiếp dầu \`${data.milAir.tankers}\``
    );
  }
  if (data.csg) {
    const csgSummary = data.csg.deployed.length > 0
      ? data.csg.deployed.map(c => `\`${c.ship}\` (${c.location})`).join(' · ')
      : 'Không có tàu triển khai xa';
    strategicLines.push(`🚢 **[Tàu sân bay Mỹ (CSG)](http://www.gonavy.jp/CVLocation.html):** \`${data.csg.count}\` nhóm đang triển khai\n> ${csgSummary}`);
  }
  if (data.gpsjam) {
    const dSign = data.gpsjam.delta > 0 ? '+' : '';
    strategicLines.push(`📡 **[Nhiễu GPS (GPSJam)](https://gpsjam.org/):** \`${data.gpsjam.count}\` vùng (${dSign}${data.gpsjam.delta}) · ngày \`${data.gpsjam.date}\``);
  }
  if (data.opensky) {
    const staleSample = (data.opensky.staleSample || [])
      .map(s => `\`${s.callsign}\` (${Math.floor(s.ageSec / 60)}p)`)
      .join(', ');
    const staleNote = staleSample ? ` *(vd: ${staleSample})*` : '';
    strategicLines.push(`✈️ **[OpenSky Network](https://opensky-network.org/network/explorer):** \`${data.opensky.airborne.toLocaleString('en-US')}\` chuyến bay | Mất tín hiệu ADS-B (>=3p): \`${data.opensky.staleCount || 0}\`${staleNote}`);

    const alerts = data.opensky.squawkAlerts || [];
    const squawkLabel = (code) => (code === '7600' ? 'Mất liên lạc' : code === '7700' ? 'Khẩn cấp' : 'Không tặc/Cảnh báo');
    if (alerts.length > 0) {
      const alertText = alerts.map(a => {
        const alt = typeof a.altM === 'number' ? ` · ${a.altM.toLocaleString('en-US')}m` : '';
        const csTxt = a.icao24 ? `[${a.callsign}](https://globe.adsb.lol/?icao=${a.icao24})` : `\`${a.callsign}\``;
        return `${csTxt} (**${a.squawk}** · ${squawkLabel(a.squawk)}${alt} · ${a.phase || ''})`;
      }).join(' · ');
      strategicLines.push(`🆘 **[Squawk 7500/7600/7700](https://globe.adsb.lol/):** ${alertText}`);
    } else {
      strategicLines.push(`🟢 **[Squawk 7500/7600/7700](https://globe.adsb.lol/):** \`0\` chuyến bay khẩn cấp / mất liên lạc`);
    }
  }
  if (data.cisaKev) {
    const k = data.cisaKev;
    let detailLine = '';
    if (k.latestId) {
      const target = [k.vendor, k.product].filter(Boolean).join(' — ');
      const cvssTxt = k.cvss
        ? `CVSS \`${k.cvss.score}\`${k.cvss.severity ? ` (${k.cvss.severity})` : ''}`
        : null;
      const rwTxt = k.ransomware ? '⚠️ Ransomware' : null;
      const parts = [
        `[${k.latestId}](https://www.cve.org/CVERecord?id=${k.latestId}) (${k.latestDate})`,
        cvssTxt,
        k.vulnType ? `Loại: **${k.vulnType}**` : null,
        target ? `Ảnh hưởng: **${target}**` : null,
        k.patchStatus ? `Vá: ${k.patchStatus}` : null,
        rwTxt,
      ].filter(Boolean);
      detailLine = `\n> ${parts.join(' · ')}`;
    }
    strategicLines.push(`🛡️ **[An ninh mạng (CISA KEV)](https://www.cisa.gov/known-exploited-vulnerabilities-catalog):** \`${k.recent7d}\` lỗ hổng khai thác thực tế (KEV / 7 ngày)${detailLine}`);
  }
  if (data.launches) {
    strategicLines.push(`🚀 **[Phóng tên lửa sắp tới](https://rocketlaunch.live/):** *${data.launches.name}* (${data.launches.netText})`);
  }
  strategicLines.push(`☢️ **[Doomsday Clock](https://thebulletin.org/doomsday-clock/):** \`${data.baselines.doomsdayClock}\``);
  const nuc = data.baselines.nuclear;
  if (nuc) {
    strategicLines.push(`💣 **[Kho hạt nhân (${nuc.source})](https://www.sipri.org/yearbook):** \`${nuc.total}\` đầu đạn (\`${nuc.deployed}\` triển khai · \`${nuc.highAlert}\` báo động cao)\n> ${nuc.breakdown}`);
  }
  if (data.missileWatch && data.missileWatch.topItems?.length > 0) {
    const itemsTxt = data.missileWatch.topItems
      .map(m => `• *${m.title}*`)
      .join('\n> ');
    strategicLines.push(`🚀 **[Theo dõi Tên lửa / Hạt nhân (72h)](https://news.google.com/search?q=ballistic+missile+OR+ICBM+OR+nuclear+test):** \`${data.missileWatch.count72h}\` tin mới\n> ${itemsTxt}`);
  }
  if (data.aiWatch && (data.aiWatch.agi || data.aiWatch.risk)) {
    const fmtMarket = (label, item) => {
      const shortQ = item.q.length > 52 ? item.q.slice(0, 49) + '...' : item.q;
      return item.url ? `${label}: \`${item.prob}%\` ([${shortQ}](${item.url}))` : `${label}: \`${item.prob}%\` (*${shortQ}*)`;
    };
    const parts = [];
    if (data.aiWatch.agi) parts.push(fmtMarket('AGI', data.aiWatch.agi));
    if (data.aiWatch.risk) parts.push(fmtMarket('Rủi ro AI', data.aiWatch.risk));
    strategicLines.push(`🤖 **[AI / AGI Watch (Manifold + FLI 2026)](https://futureoflife.org/ai-safety-index/):**\n> ${parts.join('\n> ')}`);
  } else {
    strategicLines.push(`🤖 **[AI / AGI Watch](https://futureoflife.org/ai-safety-index/):** ${data.baselines.aiWatch}`);
  }
  sections.push(strategicLines.join('\n\n'));

  const geoLines = ['### 🌍 ĐỊA CHẤT, KHÔNG GIAN & HẠ TẦNG'];
  if (data.usgs) {
    const uIcon = data.usgs.count24h >= 1 ? '🔴' : '🟢';
    let detail = 'Không có trận >=6.0M gần đây';
    if (data.usgs.latest) {
      const l = data.usgs.latest;
      const vBadge = l.verified ? `✅ CONFIRMED (${(l.sources || ['USGS', 'EMSC']).join(' + ')})` : `⚠️ UNVERIFIED (${(l.sources || ['USGS']).join('')})`;
      const timeStr = l.timeMs ? fmtDiscordTime(l.timeMs) : l.timeText;
      const meta = [
        l.depthKm !== null ? `sâu ${l.depthKm} km` : null,
        timeStr || null,
        vBadge,
        l.tsunami ? '⚠️ Sóng thần' : null,
      ].filter(Boolean).join(' · ');
      const magTxt = l.url ? `[M${l.mag}](${l.url})` : `\`M${l.mag}\``;
      detail = `Mới nhất ${magTxt} tại *${l.place}*${meta ? ` (${meta})` : ''}`;
    }
    const srcTag = data.usgs.fallbackUsed ? 'EMSC (Fallback)' : 'USGS + EMSC';
    geoLines.push(`${uIcon} **[Động đất ${srcTag} (>=6.0M)](https://earthquake.usgs.gov/earthquakes/map/):** \`${data.usgs.count24h}\` trận/24h · \`${data.usgs.count7d}\` trận/7 ngày\n> ${detail}`);
  }
  if (data.gdacs) {
    const gIcon = data.gdacs.redCount > 0 ? '🔴' : data.gdacs.orangeCount > 0 ? '🟠' : '🟢';
    const totalSevere = data.gdacs.redCount + data.gdacs.orangeCount;
    const shownNote = totalSevere > data.gdacs.topEvents.length
      ? ` *(hiển thị ${data.gdacs.topEvents.length}/${totalSevere})*`
      : '';
    const topTxt = data.gdacs.topEvents.length > 0
      ? `\n> ${data.gdacs.topEvents.map(e => {
        const ctry = e.country && e.country.length > 32 ? e.country.slice(0, 29) + '...' : (e.country || 'N/A');
        const titleTxt = e.link ? `[${e.title}](${e.link})` : `*${e.title}*`;
        return `${e.level === 'Red' ? '🔴' : '🟠'} **${e.type}** (${ctry}): ${titleTxt}`;
      }).join('\n> ')}`
      : ' — Không có cảnh báo Cam/Đỏ';
    geoLines.push(`${gIcon} **[Thảm họa Toàn cầu (UN GDACS)](https://www.gdacs.org/):** 🔴 \`${data.gdacs.redCount}\` Đỏ · 🟠 \`${data.gdacs.orangeCount}\` Cam${shownNote}${topTxt}`);
  }
  if (data.kp) {
    const kIcon = data.kp.value >= 5 ? '🔴' : data.kp.value >= 4 ? '🟡' : '🟢';
    const kState = data.kp.value >= 5
      ? 'Bão từ (`>=5`) — rủi ro GPS, vệ tinh, lưới điện'
      : data.kp.value >= 4
        ? 'Nhiễu từ nhẹ (`4.0–4.9`)'
        : 'Yên tĩnh (`<4`) — tín hiệu vệ tinh/GPS ổn định';
    const scaleTxt = data.kp.scales
      ? ` | NOAA \`R${data.kp.scales.r}·S${data.kp.scales.s}·G${data.kp.scales.g}\``
      : '';
    geoLines.push(`${kIcon} **[Bão từ NOAA](https://www.swpc.noaa.gov/):** \`Kp ${data.kp.value}\`${scaleTxt} — ${kState}`);
  }
  if (data.volcanoes) {
    const v = data.volcanoes;
    const vIcon = v.hasWarning ? '🔴' : v.count > 0 ? '🟠' : '🟢';
    const vList = v.top.length > 0
      ? `\n> ${v.top.map(x => `\`${x.name}\` (${x.alert} · ${x.color})`).join(' · ')}`
      : '';
    geoLines.push(`${vIcon} **[Núi lửa (USGS)](https://volcanoes.usgs.gov/):** \`${v.count}\` núi lửa đang báo động${vList}`);
  }
  if (data.neo) {
    const n = data.neo;
    const c = n.closest;
    const detail = c
      ? `Gần nhất: \`${c.name}\` (${c.distLd !== null ? `\`${c.distLd} LD\`` : 'N/A'} · \`${c.velKms} km/s\` · ${c.date})`
      : 'Không có tiểu hành tinh gần';
    geoLines.push(`☄️ **[Tiểu hành tinh (NASA JPL)](https://cneos.jpl.nasa.gov/ca/):** \`${n.count}\` vật thể (<0.05 AU)\n> ${detail}`);
  }
  if (data.iss) {
    geoLines.push(`🛸 **[Trạm ISS](https://www.astroviewer.net/iss/en/):** \`${data.iss.lat.toFixed(2)}°, ${data.iss.lon.toFixed(2)}°\` | Cao \`${Math.round(data.iss.alt)} km\` | \`${Math.round(data.iss.vel).toLocaleString()} km/h\` · ${data.iss.visibility}`);
  }
  if (data.outages) {
    const vnNote = typeof data.outages.vnCount7d === 'number' ? ` · Việt Nam (7 ngày): \`${data.outages.vnCount7d}\`` : '';
    geoLines.push(`${data.outages.count > 0 || data.outages.vnCount7d > 0 ? '🔴' : '🟢'} **[Cloudflare Radar (Sự cố mạng)](https://radar.cloudflare.com/):** Toàn cầu (24h): \`${data.outages.count}\`${vnNote}`);
  }
  if (data.cloudStatus) {
    const cs = data.cloudStatus;
    const cIcon = cs.incidents.length > 0 ? '🟡' : '🟢';
    const detail = cs.incidents.length > 0
      ? cs.incidents.map(i => `[${i.name}](${i.page}) (${i.indicator})`).join(' · ')
      : `${cs.okCount}/${cs.total} ổn định (OpenAI · Claude · GitHub · Cloudflare)`;
    geoLines.push(`${cIcon} **[Hạ tầng AI & Cloud](https://www.githubstatus.com/):** ${detail}`);
  }
  if (data.firms) {
    geoLines.push(`🔥 **[Điểm nóng nhiệt (NASA FIRMS 24h)](https://firms.modaps.eosdis.nasa.gov/map/):** \`${data.firms.count24h.toLocaleString('en-US')}\` điểm`);
  }
  if (data.vnAqi) {
    const { hcm, hn } = data.vnAqi;
    const maxAqi = Math.max(hcm.aqi, hn.aqi);
    const aIcon = maxAqi >= 150 ? '🔴' : maxAqi >= 100 ? '🟡' : '🟢';
    geoLines.push(`${aIcon} **[Không khí VN (Open-Meteo)](https://air-quality-api.open-meteo.com/):** TP.HCM \`AQI ${hcm.aqi}\` (PM2.5 \`${hcm.pm25}\`) · Hà Nội \`AQI ${hn.aqi}\` (PM2.5 \`${hn.pm25}\`)`);
  }
  sections.push(geoLines.join('\n\n'));

  // Slow-moving humanity indicators
  const popLines = ['### 📊 CHỈ SỐ NHÂN LOẠI *(Dân số · Lương thực · Khí hậu · Di cư · Dịch bệnh)*'];
  if (data.population) {
    const perDay = Math.round(Number(data.population.perSec) * 86400).toLocaleString('en-US');
    popLines.push(`• **[Dân số thế giới](https://www.worldometers.info/world-population/):** \`${data.population.count.toLocaleString('en-US')}\` *(+${data.population.perSec}/giây · ~+${perDay}/ngày)*`);
  }
  const h = data.baselines.hunger;
  popLines.push(`• **[Thiếu đói (FAO & GHI 2026)](https://www.globalhungerindex.org/):** \`${h.hungry}\` (\`${h.pct}\`) | Mất ANLT: \`${h.insecure}\` | GHI \`${h.ghi}\` · Điểm nóng: ${h.hotspots}`);
  if (data.climate) {
    const c = data.climate;
    const parts = [
      c.co2Ppm ? `CO₂ \`${c.co2Ppm} ppm\`` : null,
      c.tempAnomaly ? `Nhiệt độ \`+${c.tempAnomaly}°C\`` : null,
      c.arcticAreaM ? `Băng Bắc Cực \`${c.arcticAreaM}M km²\` (${Number(c.arcticAnom) >= 0 ? '+' : ''}${c.arcticAnom})` : null,
      c.co2Date ? `*(${c.co2Date})*` : null,
    ].filter(Boolean).join(' · ');
    popLines.push(`• **[Khí hậu (NOAA/NASA)](https://climate.nasa.gov/):** ${parts}`);
  }
  if (data.unhcr) {
    const u = data.unhcr;
    popLines.push(`• **[Tị nạn & Di dời (UNHCR ${u.year})](https://www.unhcr.org/refugee-statistics/):** \`${u.refugeesM}M\` tị nạn · \`${u.idpsM}M\` di dời nội địa · \`${u.asylumM}M\` xin tị nạn`);
  }
  if (data.who) {
    const w = data.who;
    const titleTxt = w.url ? `[${w.title}](${w.url})` : `*${w.title}*`;
    const ts = w.timeMs ? ` (<t:${Math.floor(w.timeMs / 1000)}:R>)` : '';
    popLines.push(`• **[Dịch bệnh WHO (DONs)](https://www.who.int/emergencies/disease-outbreak-news):** ${titleTxt}${ts}`);
  }
  const makeEmbed = (title, bodyLines) => {
    let desc = bodyLines.join('\n\n') || '*Chưa có dữ liệu*';
    if (desc.length > 4096) {
      desc = desc.slice(0, 4090) + '\n...';
    }
    return new EmbedBuilder()
      .setColor(assessment.color)
      .setTitle(title)
      .setDescription(desc)
      .setFooter({ text: `HUMANITY-WATCH • Cập nhật ${formatDateTime()}` })
      .setTimestamp();
  };

  const breakdown = assessment.signals.map(s => `${s.status} ${s.name} (+${s.pts})`).join('  ·  ');
  const strategicEmbed = makeEmbed(t('☢️ AN NINH CHIẾN LƯỢC, KHÔNG QUÂN & AI', '☢️ STRATEGIC SECURITY, AIR & AI', lang), strategicLines.slice(1));
  const geoEmbed = makeEmbed(t('🌍 ĐỊA CHẤT, KHÔNG GIAN & HẠ TẦNG', '🌍 GEOLOGY, SPACE & INFRASTRUCTURE', lang), geoLines.slice(1));
  const summaryLines = [
    ...popLines,
    DIVIDER,
    `### 🎯 ${t('CẢNH BÁO HỆ THỐNG', 'SYSTEM ALERT')}: ${assessment.level} (${assessment.score} ${t('điểm', 'pts', lang)})`,
    `> 💡 ${assessment.impact}`,
    breakdown ? `📋 **${t('Chi tiết', 'Breakdown', lang)}:** ${breakdown}` : null,
    `🔗 **${t('Đối chiếu nhanh', 'Quick Links', lang)}:** <#${CHANNELS.INTEL_STRATEGIC}> · <#${CHANNELS.INTEL_GEO}> · <#${CHANNELS.FINANCE_PUSH}> · <#${CHANNELS.MACRO_PUSH}> · <#${CHANNELS.ALERTS}>`,
  ].filter(Boolean);
  const summaryEmbed = makeEmbed(t('🛰️ GIÁM SÁT NHÂN LOẠI • TỔNG HỢP', '🛰️ HUMANITY-WATCH • OVERVIEW', lang), summaryLines);

  return [strategicEmbed, geoEmbed, summaryEmbed];
}

function buildIntelEmbed(data, assessment) {
  return buildIntelEmbeds(data, assessment)[0];
}

function formatMacroMessage(data, assessment) {
  const lines = ['🌐 **KINH TẾ VĨ MÔ (#macro-economy)**'];
  if (data.vix) lines.push(`• VIX: ${data.vix.price.toFixed(2)}`);
  lines.push(`• Rủi ro: ${assessment.level} (${assessment.score} điểm)`);
  return lines.join('\n');
}

function formatIntelMessage(data, assessment) {
  const lines = ['🛰️ **GIÁM SÁT NHÂN LOẠI (#global-intel)**'];
  if (data.population) lines.push(`• Dân số: ${data.population.count.toLocaleString('en-US')}`);
  lines.push(`• Rủi ro: ${assessment.level} (${assessment.score} điểm)`);
  return lines.join('\n');
}

function detectCriticalAlerts(data, assessment) {
  const alerts = [];
  const dayKey = new Date().toISOString().slice(0, 10);

  if (assessment?.score >= 6) {
    const active = (assessment.signals || []).filter(s => s.pts > 0);
    const activeLines = active.map(s => `${s.status} **${s.name} (+${s.pts}đ):** ${s.note}`).join('\n> ');
    alerts.push({
      eventId: `score-red:${dayKey}`,
      key: `score-red:${dayKey}:${assessment.score}:${active.map(s => s.name).join(',')}`,
      category: 'system_risk',
      severity: 3,
      verified: 'CONFIRMED',
      title: `Sự kiện đáng chú ý (${assessment.score} điểm)`,
      text: `🔴 **[LEVEL 3 • CRITICAL]** **SỰ KIỆN ĐÁNG CHÚ Ý (${assessment.score} điểm):** ${assessment.impact}${activeLines ? `\n> ${activeLines}` : ''}`,
    });
  }
  if (typeof data.vix?.price === 'number' && data.vix.price > 25) {
    alerts.push({
      eventId: `vix-panic:${dayKey}`,
      key: `vix-panic:${dayKey}:${data.vix.price.toFixed(1)}`,
      category: 'macro',
      severity: 2,
      verified: 'CONFIRMED',
      title: `VIX hoảng loạn (${data.vix.price.toFixed(2)})`,
      text: `📈 **[LEVEL 2 • WARNING]** **VIX hoảng loạn (${data.vix.price.toFixed(2)}):** Biến động thị trường tăng vọt (>25).`,
    });
  }
  if (typeof data.defcon?.level === 'number' && data.defcon.level <= 3) {
    const d = data.defcon;
    const sev = d.level <= 2 ? 3 : 2;
    const driverNote = d.driver ? `\n> Nguyên nhân: **${d.driver}**` : '';
    alerts.push({
      eventId: 'defcon:osint',
      key: `defcon:osint:${d.level}:${d.driver || ''}`,
      category: 'military',
      severity: sev,
      verified: 'OSINT Estimate (defconlevel.com)',
      title: `DEFCON ${d.level} (${d.codeName || 'OSINT'})${d.driver ? ` — ${d.driver}` : ''}`,
      text: `${sev === 3 ? '🔴 **[LEVEL 3 • CRITICAL]**' : '🟡 **[LEVEL 2 • WARNING]**'} **[DEFCON (OSINT Estimate)](${d.url}):** \`DEFCON ${d.level}\`${d.codeName ? ` (*${d.codeName}*)` : ''}${d.summary ? ` — ${d.summary}` : ''}${driverNote}`,
    });
  }
  if (typeof data.e4b?.count === 'number' && data.e4b.count >= 2) {
    const cs = fmtAircraftLinks(data.e4b.aircraft, data.e4b.callsigns, 4) || 'Không rõ callsign';
    const firstPos = (data.e4b.aircraft || []).find(a => typeof a.lat === 'number' && typeof a.lon === 'number');
    alerts.push({
      eventId: `e4b:${dayKey}`,
      key: `e4b:${dayKey}:${data.e4b.count}:${(data.e4b.callsigns || []).join(',')}`,
      category: 'military',
      severity: 3,
      verified: 'CONFIRMED (adsb.lol)',
      title: `E-4B Nightwatch (${data.e4b.count}/4 đang bay)`,
      lat: firstPos?.lat ?? null,
      lon: firstPos?.lon ?? null,
      mapUrl: firstPos ? buildStaticMapUrl(firstPos.lat, firstPos.lon, 4) : null,
      text: `✈️ **[LEVEL 3 • CRITICAL]** **E-4B Nightwatch (${data.e4b.count}/4 đang bay):** ${cs}`,
    });
  }
  if (typeof data.milAir?.cobraBall === 'number' && data.milAir.cobraBall >= 1) {
    const cs = fmtAircraftLinks(data.milAir.cobraBallAircraft, data.milAir.cobraBallCallsigns, 3) || 'Không rõ callsign';
    alerts.push({
      eventId: `cobrall:${dayKey}`,
      key: `cobrall:${dayKey}:${data.milAir.cobraBall}:${(data.milAir.cobraBallCallsigns || []).join(',')}`,
      category: 'military',
      severity: 3,
      verified: 'CONFIRMED (adsb.lol)',
      title: `RC-135S Cobra Ball (${data.milAir.cobraBall} chiếc)`,
      text: `🚀 **[LEVEL 3 • CRITICAL]** **RC-135S Cobra Ball (${data.milAir.cobraBall} chiếc đang bay):** ${cs} — máy bay đo đạc quỹ đạo tên lửa đạn đạo.`,
    });
  }
  if (typeof data.milAir?.e6b === 'number' && data.milAir.e6b >= 2) {
    const cs = fmtAircraftLinks(data.milAir.e6bAircraft, data.milAir.e6bCallsigns, 4) || 'Không rõ callsign';
    alerts.push({
      eventId: `e6b:${dayKey}`,
      key: `e6b:${dayKey}:${data.milAir.e6b}:${(data.milAir.e6bCallsigns || []).join(',')}`,
      category: 'military',
      severity: 3,
      verified: 'CONFIRMED (adsb.lol)',
      title: `E-6B Mercury TACAMO (${data.milAir.e6b} chiếc)`,
      text: `☢️ **[LEVEL 3 • CRITICAL]** **E-6B Mercury TACAMO (${data.milAir.e6b} chiếc đang bay):** ${cs} — máy bay chuyển tiếp lệnh hạt nhân.`,
    });
  }
  if (typeof data.usgs?.count24h === 'number' && data.usgs.count24h >= 1 && data.usgs.latest) {
    const l = data.usgs.latest;
    const magNum = Number(l.mag);
    const sev = (magNum >= 7.0 || l.tsunami) ? 3 : 2;
    const sevTag = sev === 3 ? '[LEVEL 3 • CRITICAL]' : '[LEVEL 2 • WARNING]';
    const vStatus = l.verified ? `CONFIRMED (${(l.sources || ['USGS', 'EMSC']).join(' + ')})` : `UNVERIFIED (${(l.sources || ['USGS']).join('')})`;
    const vBadge = l.verified ? `✅ **${vStatus}**` : `⚠️ **${vStatus}**`;
    const magTxt = l.url ? `[M${l.mag}](${l.url})` : `M${l.mag}`;
    const timeStr = l.timeMs ? fmtDiscordTime(l.timeMs) : (l.timeText || '');
    alerts.push({
      eventId: `eq:${l.eventId || `${l.place}:${dayKey}`}`,
      key: `eq:${l.eventId || l.place}:${l.mag}:${l.verified ? 1 : 0}:${l.tsunami ? 1 : 0}`,
      category: 'earthquake',
      severity: sev,
      verified: vStatus,
      title: `Động đất M${l.mag} tại ${l.place}`,
      lat: l.lat ?? null,
      lon: l.lon ?? null,
      mapUrl: buildStaticMapUrl(l.lat, l.lon, 5),
      text: `🌋 **${sevTag}** **Động đất mạnh ${magTxt}** tại *${l.place}*${l.tsunami ? ' (⚠️ Cảnh báo sóng thần)' : ''}\n> ${vBadge}${l.depthKm !== null ? ` · Sâu \`${l.depthKm} km\`` : ''}${timeStr ? ` · ${timeStr}` : ''}`,
    });
  }
  if (typeof data.kp?.value === 'number' && data.kp.value >= 5) {
    alerts.push({
      eventId: `kp:${dayKey}`,
      key: `kp:${dayKey}:${Math.floor(data.kp.value)}`,
      category: 'space_weather',
      severity: data.kp.value >= 7 ? 3 : 2,
      verified: 'CONFIRMED (NOAA)',
      title: `Bão từ NOAA Kp ${data.kp.value}`,
      text: `☀️ **[LEVEL ${data.kp.value >= 7 ? '3 • CRITICAL' : '2 • WARNING'}]** **Bão từ NOAA (Kp ${data.kp.value}):** Nguy cơ nhiễu GPS, vệ tinh và lưới điện.`,
    });
  }
  if (typeof data.outages?.count === 'number' && data.outages.count > 0) {
    alerts.push({
      eventId: `radar:${dayKey}`,
      key: `radar:${dayKey}:${data.outages.count}`,
      category: 'infra',
      severity: 2,
      verified: 'CONFIRMED (Cloudflare)',
      title: `Cloudflare Radar (${data.outages.count} sự cố mạng)`,
      text: `🌐 **[LEVEL 2 • WARNING]** **Cloudflare Radar:** Phát hiện \`${data.outages.count}\` sự cố mạng lớn.`,
    });
  }
  for (const inc of (data.cloudStatus?.incidents || [])) {
    alerts.push({
      eventId: `cloud:${inc.name.toLowerCase()}:${dayKey}`,
      key: `cloud:${inc.name.toLowerCase()}:${inc.indicator}:${dayKey}`,
      category: 'infra',
      severity: inc.indicator === 'critical' || inc.indicator === 'major' ? 3 : 2,
      verified: 'CONFIRMED (Statuspage)',
      title: `Sự cố ${inc.name} (${inc.indicator})`,
      text: `⚠️ **[LEVEL ${inc.indicator === 'critical' || inc.indicator === 'major' ? '3 • CRITICAL' : '2 • WARNING'}]** **[Hạ tầng ${inc.name}](${inc.page}):** \`${inc.indicator.toUpperCase()}\` — ${inc.description}`,
    });
  }
  for (const e of (data.gdacs?.redEvents || [])) {
    alerts.push({
      eventId: `gdacs:${e.link || e.title}`,
      key: `gdacs:${e.link || e.title}`,
      category: 'disaster',
      severity: 3,
      verified: 'CONFIRMED (UN GDACS)',
      title: `Thảm họa CẤP ĐỎ (${e.type}): ${e.title}`,
      text: `🌪️ **[LEVEL 3 • CRITICAL]** **Thảm họa CẤP ĐỎ (UN GDACS — ${e.type}):** *${e.title}*${e.link ? ` ([Chi tiết](${e.link}))` : ''}`,
    });
  }

  for (const a of (data.opensky?.squawkAlerts || [])) {
    const label = a.squawk === '7600' ? 'Mất liên lạc' : a.squawk === '7700' ? 'Khẩn cấp' : 'Không tặc / Cảnh báo';
    const sev = a.squawk === '7600' ? 2 : 3;
    const meta = [
      typeof a.altM === 'number' ? `Độ cao \`${a.altM.toLocaleString('en-US')} m\`` : null,
      typeof a.speedKmh === 'number' ? `Tốc độ \`${a.speedKmh} km/h\`` : null,
      a.phase || null,
      a.icao24 ? `[Theo dõi ADS-B](https://globe.adsb.lol/?icao=${a.icao24})` : null,
    ].filter(Boolean).join(' · ');
    alerts.push({
      eventId: `squawk:${a.icao24 || a.callsign}:${a.squawk}:${dayKey}`,
      key: `squawk:${a.icao24 || a.callsign}:${a.squawk}:${a.phase || ''}:${dayKey}`,
      category: 'aviation',
      severity: sev,
      verified: 'CONFIRMED (OpenSky)',
      title: `Squawk ${a.squawk} — ${a.callsign}`,
      lat: a.lat ?? null,
      lon: a.lon ?? null,
      mapUrl: buildStaticMapUrl(a.lat, a.lon, 6),
      text: `🆘 **[LEVEL ${sev === 3 ? '3 • CRITICAL' : '2 • WARNING'}]** **Chuyến bay \`${a.callsign}\` phát mã ${a.squawk}** (${label}${a.country ? ` · ${a.country}` : ''})${meta ? `\n> ${meta}` : ''}`,
    });
  }

  for (const u of (data.opensky?.emergencyUpdates || [])) {
    if (u.type === 'phase') {
      const alt = typeof u.altM === 'number' ? ` · độ cao \`${u.altM.toLocaleString('en-US')} m\`` : '';
      alerts.push({
        eventId: `squawk:${u.icao24}:${u.squawk}:${dayKey}`,
        key: `squawk-upd:${u.icao24}:${u.squawk}:${u.phase}:${dayKey}`,
        category: 'aviation',
        severity: 1,
        verified: 'CONFIRMED (OpenSky)',
        title: `Cập nhật ${u.callsign} (${u.squawk})`,
        text: `📡 **[LEVEL 1 • INFO]** **Cập nhật \`${u.callsign}\` (${u.squawk}):** ${u.prevPhase} → **${u.phase}**${alt}`,
      });
    } else if (u.type === 'landed') {
      alerts.push({
        eventId: `squawk:${u.icao24}:${u.prevSquawk}:${dayKey}`,
        key: `squawk-clr:${u.icao24}:${u.prevSquawk}:landed:${dayKey}`,
        category: 'aviation',
        severity: 1,
        verified: 'CONFIRMED (OpenSky)',
        title: `${u.callsign} đã hạ cánh`,
        text: `🛬 **[LEVEL 1 • INFO]** **Cập nhật \`${u.callsign}\` (từng phát ${u.prevSquawk}):** Đã hạ cánh an toàn trên mặt đất.`,
      });
    } else if (u.type === 'cleared') {
      const alt = typeof u.altM === 'number' ? ` · độ cao \`${u.altM.toLocaleString('en-US')} m\`` : '';
      alerts.push({
        eventId: `squawk:${u.icao24}:${u.prevSquawk}:${dayKey}`,
        key: `squawk-clr:${u.icao24}:${u.prevSquawk}:cleared:${dayKey}`,
        category: 'aviation',
        severity: 1,
        verified: 'CONFIRMED (OpenSky)',
        title: `${u.callsign} đã tắt mã khẩn cấp`,
        text: `✅ **[LEVEL 1 • INFO]** **Cập nhật \`${u.callsign}\` (từng phát ${u.prevSquawk}):** Đã tắt mã khẩn cấp (Squawk hiện tại: \`${u.newSquawk || 'bình thường'}\`${alt}).`,
      });
    } else if (u.type === 'off_radar') {
      const alt = typeof u.lastAltM === 'number' ? ` (độ cao cuối \`${u.lastAltM.toLocaleString('en-US')} m\`)` : '';
      alerts.push({
        eventId: `squawk:${u.icao24}:${u.prevSquawk}:${dayKey}`,
        key: `squawk-clr:${u.icao24}:${u.prevSquawk}:off:${dayKey}`,
        category: 'aviation',
        severity: 1,
        verified: 'CONFIRMED (OpenSky)',
        title: `${u.callsign} rời vùng phủ radar`,
        text: `⚪ **[LEVEL 1 • INFO]** **Cập nhật \`${u.callsign}\` (từng phát ${u.prevSquawk}):** Đã rời khỏi vùng phủ radar OpenSky${alt}.`,
      });
    }
  }

  return alerts;
}

function buildAlertEmbed(alerts, opts = {}) {
  const maxSev = Math.max(1, ...alerts.map(a => Number(a.severity || 2)));
  const color = maxSev >= 3 ? 0xe74c3c : maxSev === 2 ? 0xf1c40f : 0x3498db;
  const sevTitle = maxSev >= 3
    ? '🚨 CẢNH BÁO CRITICAL (#alerts)'
    : maxSev === 2
      ? '⚠️ CẢNH BÁO WARNING (#alerts)'
      : 'ℹ️ THÔNG TIN CẬP NHẬT (#alerts)';

  const parts = alerts.map(a => `• ${a.text}`);
  if (opts.aiSummary) {
    parts.push(`🤖 **AI Tóm tắt bối cảnh:**\n> ${String(opts.aiSummary).replace(/\n+/g, '\n> ')}`);
  }

  let desc = parts.join('\n\n');
  if (desc.length > 4096) desc = desc.slice(0, 4090) + '\n...';

  const eb = new EmbedBuilder()
    .setColor(color)
    .setTitle(sevTitle)
    .setDescription(desc)
    .setFooter({ text: `HUMANITY-WATCH • Cập nhật ${formatDateTime()}` })
    .setTimestamp();

  const mapUrl = opts.mapUrl || alerts.find(a => a.mapUrl)?.mapUrl;
  if (mapUrl) eb.setImage(mapUrl);
  return eb;
}

function buildApiStatusEmbed(dataStore, rawOverride = null) {
  const raw = rawOverride || dataStore.getIntel()?.raw || dataStore.getMacro()?.raw || null;

  const keyChecks = [
    ['Gemini', Boolean(process.env.GEMINI_API_KEY)],
    ['FRED', Boolean(process.env.FRED_API_KEY)],
    ['Radar', Boolean(process.env.CLOUDFLARE_RADAR_TOKEN)],
    ['FIRMS', Boolean(process.env.FIRMS_MAP_KEY)],
    ['OpenSky', Boolean(process.env.OPENSKY_CLIENT_ID && process.env.OPENSKY_CLIENT_SECRET)],
  ];
  const keyLine = keyChecks.map(([name, ok]) => `${ok ? '🟢' : '⚪'} \`${name}\``).join(' · ');

  const buckets = [
    { label: 'Tin tức', getter: 'getNews' },
    { label: 'Crypto', getter: 'getCrypto' },
    { label: 'Tỷ giá', getter: 'getExchange' },
    { label: 'Vàng', getter: 'getGold' },
    { label: 'Xăng dầu', getter: 'getFuel' },
    { label: 'VN-Index', getter: 'getStock' },
    { label: 'Vĩ mô', getter: 'getMacro' },
    { label: 'Global Intel', getter: 'getIntel' },
  ];
  const bucketLines = buckets.map(b => {
    const d = dataStore[b.getter]();
    const icon = d?.updatedAt ? '🟢' : '⚪';
    const ts = d?.updatedAt ? `<t:${Math.floor(d.updatedAt.getTime() / 1000)}:R>` : 'Chưa cập nhật';
    return `${icon} **${b.label}:** ${ts}`;
  });

  const apiChecks = [
    ['VIX', () => Boolean(raw?.vix)],
    ['FRED', () => (process.env.FRED_API_KEY ? Boolean(raw?.fred) : null)],
    ['E-4B', () => Boolean(raw?.e4b)],
    ['MilAir', () => Boolean(raw?.milAir)],
    ['CSG', () => Boolean(raw?.csg)],
    ['GPSJam', () => Boolean(raw?.gpsjam)],
    ['OpenSky', () => (process.env.OPENSKY_CLIENT_ID ? Boolean(raw?.opensky) : null)],
    ['CISA KEV', () => Boolean(raw?.cisaKev)],
    ['Launch2', () => Boolean(raw?.launches)],
    ['MissileRSS', () => Boolean(raw?.missileWatch)],
    ['AI Watch', () => Boolean(raw?.aiWatch)],
    ['USGS', () => Boolean(raw?.usgs)],
    ['UN GDACS', () => Boolean(raw?.gdacs)],
    ['NOAA Kp', () => Boolean(raw?.kp)],
    ['ISS', () => Boolean(raw?.iss)],
    ['Radar', () => (process.env.CLOUDFLARE_RADAR_TOKEN ? Boolean(raw?.outages) : null)],
    ['FIRMS', () => (process.env.FIRMS_MAP_KEY ? Boolean(raw?.firms) : null)],
    ['SocialOSINT', () => Boolean(raw?.osintFeed)],
    ['DEFCON', () => Boolean(raw?.defcon)],
    ['Climate', () => Boolean(raw?.climate)],
    ['UNHCR', () => Boolean(raw?.unhcr)],
    ['WHO', () => Boolean(raw?.who)],
    ['Volcanoes', () => Boolean(raw?.volcanoes)],
    ['NEO', () => Boolean(raw?.neo)],
    ['VN_AQI', () => Boolean(raw?.vnAqi)],
    ['CloudStatus', () => Boolean(raw?.cloudStatus)],
    ['Polymarket', () => Boolean(raw?.polymarket)],
  ];

  const apiLine = raw
    ? apiChecks.map(([name, fn]) => {
      const state = fn();
      const icon = state === null ? '⚪' : state ? '🟢' : '🔴';
      return `${icon} ${name}`;
    }).join(' · ')
    : '*Đang chờ chu kỳ thu thập OSINT đầu tiên...*';

  const okCount = raw ? apiChecks.filter(([, fn]) => fn() === true).length : 0;
  const errCount = raw ? apiChecks.filter(([, fn]) => fn() === false).length : 0;
  const color = errCount > 3 ? 0xf1c40f : 0x2ecc71;

  const langLabel = getLang() === 'en' ? 'English (`en`)' : 'Tiếng Việt (`vi`)';
  return new EmbedBuilder()
    .setColor(color)
    .setTitle('📡 TRẠNG THÁI API & CÀI ĐẶT (#bot-status)')
    .setDescription([
      `🌐 **Ngôn ngữ / Language:** ${langLabel} · *(Đổi bằng \`/lang\` hoặc nút bên dưới)*`,
      `🔑 **API Keys:** ${keyLine}`,
      `📦 **Kênh Dữ Liệu:**\n${bucketLines.join(' · ')}`,
      `🛰️ **API OSINT & Vĩ Mô** ${raw ? `(\`🟢 ${okCount}\` · \`🔴 ${errCount}\`)` : ''}:\n${apiLine}`,
    ].join('\n\n'))
    .setFooter({ text: `HUMANITY-WATCH • ${t('Cập nhật', 'Updated')} ${formatDateTime()}` })
    .setTimestamp();
}

function buildWeeklyStatsEmbed(stats, lang = getLang()) {
  const s = stats || { days: 7, total: 0, uniqueEvents: 0, bySeverity: [], byCategory: [], topEvents: [] };
  const sevMap = { 3: 0, 2: 0, 1: 0 };
  for (const r of s.bySeverity) sevMap[Number(r.severity)] = Number(r.cnt || 0);

  const catLabels = {
    earthquake: t('Động đất', 'Earthquake', lang),
    military: t('Quân sự', 'Military', lang),
    aviation: t('Hàng không', 'Aviation', lang),
    space_weather: t('Bão từ', 'Space Weather', lang),
    infra: t('Hạ tầng mạng', 'Network Infra', lang),
    disaster: t('Thảm họa', 'Disaster', lang),
    macro: t('Vĩ mô', 'Macro', lang),
    system_risk: t('Rủi ro hệ thống', 'System Risk', lang),
  };

  const catLine = s.byCategory.length > 0
    ? s.byCategory.map(c => `• **${catLabels[c.category] || c.category}:** \`${c.cnt}\``).join(' · ')
    : t('*Chưa có sự kiện nào trong 7 ngày qua*', '*No events logged in the past 7 days*', lang);

  const topLines = s.topEvents.length > 0
    ? s.topEvents.map(e => {
      const icon = e.severity >= 3 ? '🔴' : e.severity === 2 ? '🟡' : '🔵';
      const ts = e.last_at ? `<t:${Math.floor(e.last_at / 1000)}:R>` : '';
      return `> ${icon} **${e.title}** ${ts}`;
    }).join('\n')
    : t('> *Chưa có sự kiện nổi bật*', '> *No notable events yet*', lang);

  return new EmbedBuilder()
    .setColor(sevMap[3] > 0 ? 0xe74c3c : sevMap[2] > 0 ? 0xf1c40f : 0x2ecc71)
    .setTitle(t(`📊 THỐNG KÊ SỰ KIỆN ${s.days} NGÀY QUA (#bot-status)`, `📊 ${s.days}-DAY EVENT STATISTICS (#bot-status)`, lang))
    .setDescription([
      `📌 **${t('Tổng quan', 'Overview', lang)}:** \`${s.uniqueEvents}\` ${t('sự kiện riêng biệt', 'unique events', lang)} (\`${s.total}\` ${t('lượt ghi nhận/cập nhật', 'updates logged', lang)})`,
      `🚦 **${t('Theo mức độ', 'By Severity', lang)}:** 🔴 Critical \`${sevMap[3]}\` · 🟡 Warning \`${sevMap[2]}\` · 🔵 Info \`${sevMap[1]}\``,
      `🗂️ **${t('Theo nhóm', 'By Category', lang)}:**\n${catLine}`,
      `🔥 **${t('Sự kiện đáng chú ý nhất', 'Top Notable Events', lang)}:**\n${topLines}`,
    ].join('\n\n'))
    .setFooter({ text: `HUMANITY-WATCH • ${t('Cập nhật', 'Updated', lang)} ${formatDateTime()}` })
    .setTimestamp();
}

function buildSocialOsintEmbed(osintFeed) {
  const items = osintFeed?.items || [];
  const lines = items.length > 0
    ? items.map(it => {
      const timeTag = it.ts ? `<t:${Math.floor(it.ts / 1000)}:R>` : '';
      const linkTxt = it.url ? ` ([Xem](${it.url}))` : '';
      return `• **${it.source}** ${timeTag}\n> ${it.text}${linkTxt}`;
    })
    : ['*Chưa có tin mới từ Bluesky / X RSS*'];

  let desc = lines.join('\n\n');
  if (desc.length > 4096) desc = desc.slice(0, 4090) + '\n...';

  return new EmbedBuilder()
    .setColor(0x1da1f2)
    .setTitle('📰 TIN NÓNG X / BLUESKY OSINT')
    .setDescription(desc)
    .setFooter({ text: `HUMANITY-WATCH • Cập nhật ${formatDateTime()}` })
    .setTimestamp();
}

module.exports = {
  GLOSSARY_TEXT,
  getGlossaryText,
  scoreIndicators,
  getActionButtons,
  getStatusActionButtons,
  buildAiSummaryPrompt,
  buildMacroEmbed,
  buildIntelEmbed,
  buildIntelEmbeds,
  detectCriticalAlerts,
  buildAlertEmbed,
  buildApiStatusEmbed,
  buildWeeklyStatsEmbed,
  buildSocialOsintEmbed,
  formatMacroMessage,
  formatIntelMessage,
};
