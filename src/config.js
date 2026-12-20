const CHANNELS = {
  FINANCE_CMD: '1513082616444616754',
  FINANCE_PUSH: process.env.FINANCE_CHANNEL || '1513083153374249021',
  MACRO_PUSH: process.env.MACRO_CHANNEL || '1583427229570957352',
  INTEL_PUSH: process.env.INTEL_CHANNEL || '1583542722260631644',
  INTEL_STRATEGIC: process.env.INTEL_STRATEGIC_CHANNEL || '1583540877966573698',
  INTEL_GEO: process.env.INTEL_GEO_CHANNEL || '1583540940021170216',
  ALERTS: process.env.ALERTS_CHANNEL || '1583443577353150464',
  DAILY_BRIEFING: process.env.DAILY_BRIEFING_CHANNEL || '1584083997191831673',
  OSINT_FEED: process.env.OSINT_FEED_CHANNEL || '1583531952332472481',
  NEWS: '1513064877231702016',
  ANNOUNCE: '1513126892587192370',
};

const GUILD_ID = '1188129463863611492';
const REGION = 'vi-VN';
const TIMEZONE = process.env.BOT_TIMEZONE || 'Asia/Ho_Chi_Minh';

function formatDateTime(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleString(REGION, { timeZone: TIMEZONE });
}

function formatDate(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return d.toLocaleDateString(REGION, { timeZone: TIMEZONE });
}

module.exports = {
  CHANNELS,
  GUILD_ID,
  REGION,
  TIMEZONE,
  formatDateTime,
  formatDate,
};
