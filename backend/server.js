const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { parse } = require('csv-parse/sync');
const db = require('./db');
const { swaggerUi, spec } = require('./swagger');

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-in-production';

// ─── Middleware ───────────────────────────────────────────────────────────────

app.use(cors({
  origin: process.env.ALLOWED_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json());

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// ─── Swagger UI ───────────────────────────────────────────────────────────────

app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'FieldBrief API Docs' }));

// ─── Auth Middleware ──────────────────────────────────────────────────────────

function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Missing token' });

  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user?.is_admin) return res.status(403).json({ error: 'Admin access required' });
  next();
}

// ─── Helper: resolve wo_id string → work_orders.id integer ───────────────────

function resolveWorkOrderId(userId, woId) {
  const row = db.prepare('SELECT id FROM work_orders WHERE user_id = ? AND wo_id = ?').get(userId, woId);
  return row ? row.id : null;
}

// ─── POST /auth/login ─────────────────────────────────────────────────────────

app.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  const token = jwt.sign(
    { id: user.id, username: user.username, domain: user.domain, is_admin: user.is_admin },
    JWT_SECRET,
    { expiresIn: '7d' }
  );

  res.json({
    token,
    user: { id: user.id, username: user.username, display_name: user.display_name, domain: user.domain, is_admin: user.is_admin }
  });
});

// ─── GET /api/me ──────────────────────────────────────────────────────────────

app.get('/api/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id, username, display_name, domain, is_admin FROM users WHERE id = ?').get(req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const config = db.prepare('SELECT * FROM domain_configs WHERE domain = ?').get(user.domain);

  res.json({
    user,
    domain_config: config ? {
      domain: config.domain,
      display_name: config.display_name,
      prompt_config: JSON.parse(config.prompt_config),
      field_labels: JSON.parse(config.field_labels)
    } : null
  });
});

// ─── GET /api/workorders ──────────────────────────────────────────────────────

app.get('/api/workorders', requireAuth, (req, res) => {
  const rows = db.prepare('SELECT data FROM work_orders WHERE user_id = ? ORDER BY id ASC').all(req.user.id);
  const items = rows.map(r => JSON.parse(r.data));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ items });
});

// ─── POST /api/workorders/upload (admin only) ─────────────────────────────────
// Accepts multipart/form-data with:
//   file: CSV file
//   target_user_id: integer (which user to assign WOs to)

app.post('/api/workorders/upload', requireAuth, requireAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

  const targetUserId = parseInt(req.body.target_user_id, 10);
  if (!targetUserId) return res.status(400).json({ error: 'target_user_id required' });

  const targetUser = db.prepare('SELECT id, domain FROM users WHERE id = ?').get(targetUserId);
  if (!targetUser) return res.status(404).json({ error: 'Target user not found' });

  let records;
  try {
    records = parse(req.file.buffer.toString('utf8'), {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true
    });
  } catch (err) {
    return res.status(400).json({ error: 'CSV parse error: ' + err.message });
  }

  function pick(row, ...keys) {
    for (const k of keys) {
      const v = row[k] ?? row[k.replace(/_/g, '')] ?? '';
      if (String(v).trim()) return String(v).trim();
    }
    return '';
  }

  const insert = db.prepare(`
    INSERT INTO work_orders (user_id, wo_id, domain, data)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, wo_id) DO UPDATE SET data = excluded.data
  `);

  let imported = 0, skipped = 0;
  for (const row of records) {
    const woId = pick(row, 'work_order_id', 'workorderid', 'work_order_ref');
    if (!woId) { skipped++; continue; }

    const normalized = {
      workorderid: woId,
      jobtype: pick(row, 'job_type', 'jobtype'),
      priority: pick(row, 'priority'),
      location: pick(row, 'location'),
      appointmentwindow: pick(row, 'appointment_window', 'appointmentwindow'),
      sitetype: pick(row, 'site_type', 'sitetype'),
      assettype: pick(row, 'asset_type', 'assettype'),
      assetmodel: pick(row, 'asset_model', 'assetmodel'),
      assetserialnumber: pick(row, 'serial_number', 'assetserialnumber'),
      reporteddescription: pick(row, 'issue_reported', 'reporteddescription', 'description'),
      siteaccessnotes: pick(row, 'access_notes', 'siteaccessnotes'),
      jobnotes: pick(row, 'job_notes', 'jobnotes'),
      customerhistory: pick(row, 'customer_history', 'customerhistory'),
      customer_id: pick(row, 'customer_id', 'customerid'),
      customer_name: pick(row, 'customer_name', 'customername'),
      customer_type: pick(row, 'customer_type', 'customertype'),
      contact_person: pick(row, 'contact_person', 'contactperson'),
      contact_phone: pick(row, 'contact_phone', 'contactphone'),
      contact_email: pick(row, 'contact_email', 'contactemail'),
      plan_name: pick(row, 'plan_name', 'planname'),
      plan_speed: pick(row, 'plan_speed', 'planspeed'),
      monthly_value: pick(row, 'monthly_value', 'monthlyvalue'),
      contract_end_date: pick(row, 'contract_end_date', 'contractenddate'),
      tenure_since: pick(row, 'tenure_since', 'tenuresince'),
      history_1: pick(row, 'history_1'),
      history_2: pick(row, 'history_2'),
      history_3: pick(row, 'history_3'),
      distancekm: parseFloat(pick(row, 'distance_km', 'distancekm')) || 0
    };

    insert.run(targetUserId, woId, targetUser.domain, JSON.stringify(normalized));
    imported++;
  }

  res.json({ imported, skipped });
});

// ─── GET /api/packs/:woId/:type ───────────────────────────────────────────────

app.get('/api/packs/:woId/:type', requireAuth, (req, res) => {
  const { woId, type } = req.params;
  if (!['start', 'end'].includes(type)) return res.status(400).json({ error: 'type must be start or end' });

  const row = db.prepare('SELECT data FROM packs WHERE user_id = ? AND wo_id = ? AND pack_type = ?')
    .get(req.user.id, woId, type);

  if (!row) return res.status(404).json({ error: 'Pack not found' });
  res.json({ data: JSON.parse(row.data) });
});

// ─── POST /api/packs ──────────────────────────────────────────────────────────

app.post('/api/packs', requireAuth, (req, res) => {
  const { wo_id, pack_type, data } = req.body || {};
  if (!wo_id || !pack_type || !data) return res.status(400).json({ error: 'wo_id, pack_type, and data required' });
  if (!['start', 'end'].includes(pack_type)) return res.status(400).json({ error: 'pack_type must be start or end' });

  db.prepare(`
    INSERT INTO packs (user_id, wo_id, pack_type, data, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id, wo_id, pack_type) DO UPDATE SET data = excluded.data, updated_at = datetime('now')
  `).run(req.user.id, wo_id, pack_type, JSON.stringify(data));

  res.json({ ok: true });
});

// ─── GET /api/state/:woId ─────────────────────────────────────────────────────

app.get('/api/state/:woId', requireAuth, (req, res) => {
  const internalId = resolveWorkOrderId(req.user.id, req.params.woId);
  if (!internalId) return res.status(404).json({ error: 'Work order not found' });

  const row = db.prepare('SELECT * FROM work_order_states WHERE work_order_id = ? AND user_id = ?')
    .get(internalId, req.user.id);

  if (!row) return res.json({
    read_brief: false, read_nba: false, read_carry: false,
    completed_steps: [], step_notes: {}, draft_closure_note: ''
  });

  res.json({
    read_brief: !!row.read_brief,
    read_nba: !!row.read_nba,
    read_carry: !!row.read_carry,
    completed_steps: JSON.parse(row.completed_steps),
    step_notes: JSON.parse(row.step_notes),
    draft_closure_note: row.draft_closure_note || ''
  });
});

// ─── POST /api/state/:woId ────────────────────────────────────────────────────

app.post('/api/state/:woId', requireAuth, (req, res) => {
  const internalId = resolveWorkOrderId(req.user.id, req.params.woId);
  if (!internalId) return res.status(404).json({ error: 'Work order not found' });

  const {
    read_brief, read_nba, read_carry,
    completed_steps, step_notes, draft_closure_note
  } = req.body || {};

  db.prepare(`
    INSERT INTO work_order_states
      (work_order_id, user_id, read_brief, read_nba, read_carry, completed_steps, step_notes, draft_closure_note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(work_order_id, user_id) DO UPDATE SET
      read_brief         = COALESCE(excluded.read_brief, read_brief),
      read_nba           = COALESCE(excluded.read_nba, read_nba),
      read_carry         = COALESCE(excluded.read_carry, read_carry),
      completed_steps    = COALESCE(excluded.completed_steps, completed_steps),
      step_notes         = COALESCE(excluded.step_notes, step_notes),
      draft_closure_note = COALESCE(excluded.draft_closure_note, draft_closure_note),
      updated_at         = datetime('now')
  `).run(
    internalId,
    req.user.id,
    read_brief != null ? (read_brief ? 1 : 0) : null,
    read_nba != null ? (read_nba ? 1 : 0) : null,
    read_carry != null ? (read_carry ? 1 : 0) : null,
    completed_steps != null ? JSON.stringify(completed_steps) : null,
    step_notes != null ? JSON.stringify(step_notes) : null,
    draft_closure_note != null ? draft_closure_note : null
  );

  res.json({ ok: true });
});

// ─── POST /api/logs ───────────────────────────────────────────────────────────
// Frontend calls this to record start/end of a pack generation attempt.

app.post('/api/logs', requireAuth, (req, res) => {
  const { wo_id, pack_type, status, duration_ms, tokens_used, error_message } = req.body || {};
  if (!wo_id || !pack_type || !status) return res.status(400).json({ error: 'wo_id, pack_type, status required' });

  const internalId = resolveWorkOrderId(req.user.id, wo_id);
  if (!internalId) return res.status(404).json({ error: 'Work order not found' });

  db.prepare(`
    INSERT INTO llm_generation_logs (user_id, work_order_id, pack_type, status, duration_ms, tokens_used, error_message)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(req.user.id, internalId, pack_type, status, duration_ms || null, tokens_used || null, error_message || null);

  res.json({ ok: true });
});

// ─── Admin: GET /admin/users ──────────────────────────────────────────────────

app.get('/admin/users', requireAuth, requireAdmin, (req, res) => {
  const users = db.prepare('SELECT id, username, display_name, domain, is_admin, created_at FROM users ORDER BY id').all();
  res.json({ users });
});

// ─── Admin: POST /admin/users ─────────────────────────────────────────────────

app.post('/admin/users', requireAuth, requireAdmin, (req, res) => {
  const { username, password, display_name, domain, is_admin } = req.body || {};
  if (!username || !password || !domain) return res.status(400).json({ error: 'username, password, domain required' });

  const domainExists = db.prepare('SELECT id FROM domain_configs WHERE domain = ?').get(domain);
  if (!domainExists) return res.status(400).json({ error: `Unknown domain: ${domain}. Create domain config first.` });

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return res.status(409).json({ error: 'Username already exists' });

  const hash = bcrypt.hashSync(password, 10);
  const result = db.prepare(`
    INSERT INTO users (username, password_hash, display_name, domain, is_admin)
    VALUES (?, ?, ?, ?, ?)
  `).run(username, hash, display_name || username, domain, is_admin ? 1 : 0);

  res.status(201).json({ id: result.lastInsertRowid, username });
});

// ─── Admin: GET /admin/domains ────────────────────────────────────────────────

app.get('/admin/domains', requireAuth, requireAdmin, (req, res) => {
  const configs = db.prepare('SELECT domain, display_name, created_at FROM domain_configs ORDER BY domain').all();
  res.json({ configs });
});

// ─── POST /api/transcribe — Groq Whisper proxy ────────────────────────────────
// Receives audio from the browser, forwards to Groq. Key never touches the browser.

app.post('/api/transcribe', upload.single('file'), async (req, res) => {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return res.status(500).json({ error: 'GROQ_API_KEY not configured' });
  if (!req.file) return res.status(400).json({ error: 'No audio file uploaded' });

  try {
    const form = new FormData();
    form.append('file', new Blob([req.file.buffer], { type: req.file.mimetype }), req.file.originalname || 'audio.wav');
    form.append('model', req.body.model || 'whisper-large-v3-turbo');
    form.append('language', req.body.language || 'en');
    form.append('response_format', 'json');

    const groqRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey },
      body: form,
    });

    const data = await groqRes.json();
    res.status(groqRes.status).json(data);
  } catch (err) {
    res.status(500).json({ error: err.message || 'Groq proxy error' });
  }
});

// ─── Health check ─────────────────────────────────────────────────────────────

app.get('/health', (req, res) => res.json({ ok: true, ts: new Date().toISOString() }));

// ─── Start ────────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`FieldBrief backend running on port ${PORT}`);
});
