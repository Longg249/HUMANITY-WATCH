const sqlite3 = require('sqlite3');
const path = require('path');
const { onCleanup } = require('./restart');

const DB_PATH = path.join(__dirname, '..', 'humanity.db');
const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA synchronous = NORMAL');
  db.run('PRAGMA busy_timeout = 5000');
});

const run = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(err) {
      if (err) reject(err);
      else resolve({ changes: this.changes, lastID: this.lastID });
    });
  });
};

const get = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
};

const all = (sql, params = []) => {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
};

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS news_subscriptions (channel_id TEXT PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL,
    channel_id TEXT, message TEXT NOT NULL,
    remind_at INTEGER NOT NULL, created_at INTEGER NOT NULL, notified INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS finance_snapshots (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS event_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL,
    category TEXT NOT NULL,
    severity INTEGER NOT NULL,
    verified TEXT,
    title TEXT NOT NULL,
    details TEXT,
    lat REAL,
    lon REAL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_reminders_pending ON reminders (notified, remind_at)`,
  `CREATE INDEX IF NOT EXISTS idx_event_logs_time ON event_logs (created_at DESC)`,
];

const init = (async () => {
  for (const sql of SCHEMA) {
    await run(sql);
  }
})().catch((err) => {
  console.error('[Database] Schema init failed:', err.message);
});

onCleanup(() => new Promise((resolve) => {
  db.close(() => resolve());
}));

module.exports = {
  subscribeNews: (channelId) => {
    return run('INSERT OR IGNORE INTO news_subscriptions (channel_id) VALUES (?)', [channelId]);
  },
  unsubscribeNews: (channelId) => {
    return run('DELETE FROM news_subscriptions WHERE channel_id = ?', [channelId]);
  },
  getNewsSubscriptions: () => {
    return all('SELECT channel_id FROM news_subscriptions');
  },
  getFinanceSnapshot: async (key) => {
    await init;
    const row = await get('SELECT data FROM finance_snapshots WHERE key = ?', [key]);
    if (!row) return null;
    try { return JSON.parse(row.data); } catch (_) { return null; }
  },
  saveFinanceSnapshot: async (key, data) => {
    await init;
    await run(
      'INSERT OR REPLACE INTO finance_snapshots (key, data, updated_at) VALUES (?, ?, ?)',
      [key, JSON.stringify(data), Date.now()]
    );
  },
  logEvent: async ({ eventId, category, severity, verified = null, title, details = null, lat = null, lon = null }) => {
    await init;
    await run(
      'INSERT INTO event_logs (event_id, category, severity, verified, title, details, lat, lon, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [String(eventId), String(category), Number(severity || 1), verified, String(title), details, lat, lon, Date.now()]
    );
  },
  getRecentEvents: async (limit = 100) => {
    await init;
    const safeLimit = Math.min(Math.max(1, Number(limit) || 100), 500);
    return all('SELECT event_id, category, severity, verified, title, details, lat, lon, created_at FROM event_logs ORDER BY created_at DESC LIMIT ?', [safeLimit]);
  },
  getWeeklyEventStats: async (days = 7) => {
    await init;
    const since = Date.now() - Math.max(1, Number(days) || 7) * 86400000;
    const [totals, bySeverity, byCategory, topEvents] = await Promise.all([
      get('SELECT COUNT(*) AS total, COUNT(DISTINCT event_id) AS uniqueEvents FROM event_logs WHERE created_at >= ?', [since]),
      all('SELECT severity, COUNT(*) AS cnt FROM event_logs WHERE created_at >= ? GROUP BY severity ORDER BY severity DESC', [since]),
      all('SELECT category, COUNT(DISTINCT event_id) AS cnt FROM event_logs WHERE created_at >= ? GROUP BY category ORDER BY cnt DESC LIMIT 6', [since]),
      all('SELECT event_id, category, severity, verified, title, MAX(created_at) AS last_at FROM event_logs WHERE created_at >= ? GROUP BY event_id ORDER BY severity DESC, last_at DESC LIMIT 4', [since]),
    ]);
    return {
      days: Number(days) || 7,
      total: Number(totals?.total || 0),
      uniqueEvents: Number(totals?.uniqueEvents || 0),
      bySeverity: bySeverity || [],
      byCategory: byCategory || [],
      topEvents: topEvents || [],
    };
  },
  ready: init,
  run,
  all,
  get,
};
