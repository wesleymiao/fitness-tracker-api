const express = require('express');
const Database = require('better-sqlite3');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;

// DB
const dbPath = process.env.DB_PATH || '/data/fitness.db';
require('fs').mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    token TEXT UNIQUE NOT NULL,
    name TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS records (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    date TEXT NOT NULL,
    time TEXT DEFAULT '',
    type TEXT NOT NULL,
    duration INTEGER NOT NULL,
    intensity TEXT DEFAULT '中',
    note TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_records_user_date ON records(user_id, date);
`);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Auth middleware
function auth(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) return res.status(401).json({ error: 'Missing token' });
  const user = db.prepare('SELECT * FROM users WHERE token = ?').get(token);
  if (!user) return res.status(401).json({ error: 'Invalid token' });
  req.user = user;
  next();
}

// Register / login - simple token-based
app.post('/api/auth/register', (req, res) => {
  const token = crypto.randomUUID();
  const id = crypto.randomUUID();
  const name = req.body.name || '';
  db.prepare('INSERT INTO users (id, token, name) VALUES (?, ?, ?)').run(id, token, name);
  res.json({ id, token });
});

// Get all records
app.get('/api/records', auth, (req, res) => {
  const rows = db.prepare('SELECT * FROM records WHERE user_id = ? ORDER BY date DESC, created_at DESC').all(req.user.id);
  res.json(rows);
});

// Add record
app.post('/api/records', auth, (req, res) => {
  const { date, time, type, duration, intensity, note } = req.body;
  if (!date || !type || !duration) return res.status(400).json({ error: 'Missing fields' });
  const result = db.prepare(
    'INSERT INTO records (user_id, date, time, type, duration, intensity, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(req.user.id, date, time || '', type, duration, intensity || '中', note || '');
  res.json({ id: result.lastInsertRowid, date, time, type, duration, intensity, note });
});

// Delete record
app.delete('/api/records/:id', auth, (req, res) => {
  const result = db.prepare('DELETE FROM records WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  if (result.changes === 0) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true });
});

// Bulk sync - client sends all local records, server merges
app.post('/api/records/sync', auth, (req, res) => {
  const clientRecords = req.body.records || [];
  const existing = db.prepare('SELECT * FROM records WHERE user_id = ?').all(req.user.id);
  const existingIds = new Set(existing.map(r => r.id));

  const insert = db.prepare(
    'INSERT OR IGNORE INTO records (user_id, date, time, type, duration, intensity, note) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const tx = db.transaction(() => {
    for (const r of clientRecords) {
      if (!existingIds.has(r.id)) {
        insert.run(req.user.id, r.date, r.time || '', r.type, r.duration, r.intensity || '中', r.note || '');
      }
    }
  });
  tx();

  const all = db.prepare('SELECT * FROM records WHERE user_id = ? ORDER BY date DESC, created_at DESC').all(req.user.id);
  res.json(all);
});

app.listen(PORT, () => console.log(`Fitness API running on port ${PORT}`));
