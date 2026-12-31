
import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import fssync from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import OpenAI, { toFile } from 'openai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);

const PUBLIC_KEY = process.env.ILOVEAPI_PUBLIC_KEY;
const SECRET = process.env.ILOVEAPI_SECRET_KEY;
const REGION = process.env.ILOVEAPI_REGION?.trim() || '';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_IMAGE_MODEL =
  process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.6-sunburst';

const PYTHON_EXECUTABLE = process.env.PYTHON_EXECUTABLE || 'python';
const PYTHON_SCRIPT = path.join(
  __dirname,
  'python',
  'process_photo.py'
);

const openai = OPENAI_API_KEY
  ? new OpenAI({ apiKey: OPENAI_API_KEY })
  : null;

const API_BASE = 'https://api.ilovepdf.com/v1';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 12 * 1024 * 1024
  },
  fileFilter: (_req, file, cb) => {
    const allowed = [
      'image/jpeg',
      'image/png',
      'image/webp'
    ];

    const valid = allowed.includes(file.mimetype);

    cb(
      valid
        ? null
        : new Error('Only JPG, PNG or WEBP photos are supported.'),
      valid
    );
  }
});

// Supabase-backed Shopkeeper sessions. The browser signs in with Supabase Auth;
// this server verifies the access token and checks the user's account_type.
const shopSessions = new Map();
const SHOP_COOKIE = 'sps_shop_session';
function shopSession(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(new RegExp('(?:^|;\\s*)' + SHOP_COOKIE + '=([^;]+)'));
  return match ? shopSessions.get(decodeURIComponent(match[1])) : null;
}
function requireShopkeeper(req, res, next) {
  if (!shopSession(req)) return res.status(401).json({ error: 'Shopkeeper login required.' });
  next();
}
// Username login: resolve the email privately on the server using the service-role key.
app.post('/api/shopkeeper/login-by-username', express.json(), async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (!/^[a-z0-9._-]{3,30}$/.test(username) || !password) return res.status(400).json({ error: 'Enter a valid username and password.' });
    const base = process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co';
    const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_-LJR6urAVNOnmorVLkvouw_CpCQQjkM';
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!service) return res.status(503).json({ error: 'Username login needs the Supabase service_role key configured once in the private server .env. Email login is available meanwhile.' });
    const lookup = await fetch(`${base}/rest/v1/user_profiles?username=eq.${encodeURIComponent(username)}&account_type=eq.shopkeeper&select=user_id&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
    if (!lookup.ok) return res.status(503).json({ error: 'Could not check Shopkeeper username.' });
    const rows = await lookup.json();
    if (!rows.length) return res.status(401).json({ error: 'Username or password is incorrect.' });
    const admin = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(rows[0].user_id)}`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
    if (!admin.ok) return res.status(503).json({ error: 'Could not verify Shopkeeper account.' });
    const user = await admin.json();
    const login = await fetch(`${base}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: anon }, body: JSON.stringify({ email: user.email, password }) });
    if (!login.ok) return res.status(401).json({ error: 'Username or password is incorrect.' });
    const loginData = await login.json();
    const sid = crypto.randomBytes(32).toString('hex');
    let profile = { ...(user.user_metadata || {}) };
    const profileRow = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(rows[0].user_id)}&account_type=eq.shopkeeper&select=username,full_name,shop_name,profile_photo_url,mobile_number,gender,date_of_birth,preferred_language,website_language,country,state,city&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
    if (profileRow.ok) { const p = (await profileRow.json())[0] || {}; profile = { ...profile, ...p, avatar_url: p.profile_photo_url || profile.avatar_url }; }
    shopSessions.set(sid, { userId: rows[0].user_id, email: user.email || null, createdAt: Date.now(), profile, accessToken: loginData.access_token || null });
    res.setHeader('Set-Cookie', `${SHOP_COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`);
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Could not complete Shopkeeper login.' }); }
});

app.post('/api/shopkeeper/session', express.json(), async (req, res) => {
  try {
    const token = String(req.body?.accessToken || '');
    if (!token) return res.status(401).json({ error: 'Please log in first.' });
    const base = process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co';
    const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_-LJR6urAVNOnmorVLkvouw_CpCQQjkM';
    const auth = await fetch(`${base}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    if (!auth.ok) return res.status(401).json({ error: 'Supabase login session expired. Please log in again.' });
    const user = await auth.json();
    const profile = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(user.id)}&select=account_type,username,full_name,shop_name,profile_photo_url`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    if (!profile.ok) return res.status(403).json({ error: 'Shopkeeper profile is not set up. Run the updated Supabase SQL.' });
    const rows = await profile.json();
    if (rows[0]?.account_type !== 'shopkeeper') return res.status(403).json({ error: 'This account is not registered as a Shopkeeper.' });
    const sid = crypto.randomBytes(32).toString('hex');
    shopSessions.set(sid, { userId: user.id, email: user.email || null, createdAt: Date.now(), profile: { ...(user.user_metadata || {}), ...(rows[0] || {}), avatar_url: rows[0]?.profile_photo_url || user.user_metadata?.avatar_url || null }, accessToken: token });
    res.setHeader('Set-Cookie', `${SHOP_COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`);
    res.json({ ok: true });
  } catch { res.status(500).json({ error: 'Could not verify Supabase account.' }); }
});
app.get('/api/shopkeeper/session', (req, res) => res.json({ authenticated: !!shopSession(req) }));
app.get('/api/shopkeeper/me', requireShopkeeper, async (req, res) => {
  try {
    const session = shopSession(req);
    const base = process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co';
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    // Keep profile details in the short-lived server session as a safe fallback.
    // profile.html also syncs avatar_url/full_name to Supabase Auth metadata.
    const metadata = session.profile || {};
    let shopkeeper = {
      user_id: session.userId,
      username: metadata.username || null,
      full_name: metadata.full_name || metadata.name || null,
      shop_name: metadata.shop_name || null,
      profile_photo_url: metadata.profile_photo_url || metadata.avatar_url || metadata.photo_url || null,
      email: session.email || metadata.email || null
    };
    if (service) {
      const r = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(session.userId)}&account_type=eq.shopkeeper&select=user_id,username,full_name,shop_name,profile_photo_url,mobile_number,gender,date_of_birth,preferred_language,website_language,country,state,city&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
      if (r.ok) {
        const rows = await r.json();
        if (rows.length) shopkeeper = { ...shopkeeper, ...rows[0] };
      }
    }
    if (service && (!shopkeeper.profile_photo_url || !shopkeeper.full_name)) {
      const authUser = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(session.userId)}`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
      if (authUser.ok) {
        const authData = await authUser.json();
        const authMetadata = authData.user_metadata || {};
        shopkeeper.profile_photo_url = shopkeeper.profile_photo_url || authMetadata.avatar_url || authMetadata.profile_photo_url || null;
        shopkeeper.full_name = shopkeeper.full_name || authMetadata.full_name || authMetadata.name || null;
        shopkeeper.shop_name = shopkeeper.shop_name || authMetadata.shop_name || null;
      }
    }
    // If the service-role key is not configured, use the access token from the verified login session
    // to read this user's own profile row through the public Supabase REST endpoint.
    if ((!shopkeeper.profile_photo_url || !shopkeeper.full_name || !shopkeeper.shop_name) && session.accessToken) {
      const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_-LJR6urAVNOnmorVLkvouw_CpCQQjkM';
      const own = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(session.userId)}&select=username,full_name,shop_name,profile_photo_url,mobile_number,gender,date_of_birth,preferred_language,website_language,country,state,city&limit=1`, { headers: { apikey: anon, Authorization: `Bearer ${session.accessToken}` } });
      if (own.ok) {
        const row = (await own.json())[0] || {};
        shopkeeper.username = shopkeeper.username || row.username || null;
        shopkeeper.profile_photo_url = shopkeeper.profile_photo_url || row.profile_photo_url || null;
        shopkeeper.full_name = shopkeeper.full_name || row.full_name || null;
        shopkeeper.shop_name = shopkeeper.shop_name || row.shop_name || null;
      }
    }
    res.json({ shopkeeper });
  } catch { res.status(500).json({ error: 'Could not load Shopkeeper profile.' }); }
});
// Profile writes are performed server-side with the private service-role key.
// The browser token is verified first; user_id always comes from Supabase Auth.
async function verifyProfileBearer(req) {
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  if (!token) throw Object.assign(new Error('Please log in again.'), { status: 401 });
  const base = process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co';
  const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_-LJR6urAVNOnmorVLkvouw_CpCQQjkM';
  const response = await fetch(`${base}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  if (!response.ok) throw Object.assign(new Error('Login session expired. Please log in again.'), { status: 401 });
  return { user: await response.json(), token, base, anon };
}
app.post('/api/profile/save', express.json({ limit: '64kb' }), async (req, res) => {
  try {
    const shop = shopSession(req);
    const identity = shop ? { user: { id: shop.userId, user_metadata: shop.profile || {} }, base: process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co' } : await verifyProfileBearer(req);
    const { user, base } = identity;
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!service) return res.status(503).json({ error: 'Profile save needs SUPABASE_SERVICE_ROLE_KEY in the private server .env.' });
    const b = req.body || {};
    const row = {
      full_name: String(b.full_name || '').trim().slice(0, 120),
      mobile_number: String(b.mobile_number || '').trim().slice(0, 40),
      gender: String(b.gender || '').slice(0, 40),
      date_of_birth: b.date_of_birth || null,
      preferred_language: String(b.preferred_language || 'English').slice(0, 40),
      website_language: String(b.website_language || 'en').slice(0, 20),
      country: String(b.country || '').trim().slice(0, 100),
      state: String(b.state || '').trim().slice(0, 100),
      city: String(b.city || '').trim().slice(0, 100),
      profile_photo_url: String(b.profile_photo_url || '').slice(0, 2048),
      updated_at: new Date().toISOString()
    };
    if (!row.full_name) return res.status(400).json({ error: 'Please enter your full name.' });
    if (shop) row.shop_name = String(b.shop_name || '').trim().slice(0, 120);
    const headers = { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' };
    const lookup = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(user.id)}&select=user_id&limit=1`, { headers });
    if (!lookup.ok) return res.status(502).json({ error: 'Could not check the existing profile row.' });
    const exists = (await lookup.json()).length > 0;
    let response;
    if (exists) {
      response = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify(row) });
    } else {
      const meta = user.user_metadata || {};
      response = await fetch(`${base}/rest/v1/user_profiles`, { method: 'POST', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ ...row, user_id: user.id, account_type: shop || meta.account_type === 'shopkeeper' ? 'shopkeeper' : 'customer', username: meta.username || null }) });
    }
    if (!response.ok) {
      const detail = await response.text();
      return res.status(502).json({ error: `Supabase profile write failed: ${detail.slice(0, 500)}` });
    }
    const metadata = { ...(user.user_metadata || {}), full_name: row.full_name, mobile: row.mobile_number, gender: row.gender, dob: row.date_of_birth, language: row.preferred_language, web_language: row.website_language, country: row.country, state: row.state, city: row.city, avatar_url: row.profile_photo_url };
    if (shop) metadata.shop_name = row.shop_name;
    const authUpdate = await fetch(`${base}/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: 'PUT', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ user_metadata: metadata }) });
    if (!authUpdate.ok) return res.status(502).json({ error: 'Profile row saved, but Auth profile sync failed. Check service-role configuration.' });
    if (shop) shop.profile = { ...(shop.profile || {}), ...metadata, shop_name: row.shop_name, profile_photo_url: row.profile_photo_url };
    res.json({ ok: true, profile: row });
  } catch (error) { res.status(error.status || 500).json({ error: error.message || 'Could not save profile.' }); }
});
const profilePhotoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (_req, file, cb) => cb(['image/jpeg','image/png','image/webp'].includes(file.mimetype) ? null : new Error('Only JPG, PNG or WEBP photos are supported.'), ['image/jpeg','image/png','image/webp'].includes(file.mimetype)) });
app.post('/api/profile/photo', profilePhotoUpload.single('photo'), async (req, res) => {
  try {
    const shop = shopSession(req);
    const identity = shop ? { user: { id: shop.userId }, base: process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co' } : await verifyProfileBearer(req);
    const { user, base } = identity;
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!service) return res.status(503).json({ error: 'Profile photo upload needs SUPABASE_SERVICE_ROLE_KEY in the private server .env.' });
    if (!req.file) return res.status(400).json({ error: 'Choose a JPG, PNG or WEBP photo.' });
    const ext = ({ 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp' })[req.file.mimetype];
    const objectPath = `${user.id}/profile-${Date.now()}.${ext}`;
    const uploaded = await fetch(`${base}/storage/v1/object/profile-photos/${objectPath}`, { method: 'POST', headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': req.file.mimetype, 'x-upsert': 'true' }, body: req.file.buffer });
    if (!uploaded.ok) return res.status(502).json({ error: `Profile photo upload failed: ${(await uploaded.text()).slice(0, 400)}` });
    res.json({ ok: true, photo_url: `${base}/storage/v1/object/public/profile-photos/${objectPath}` });
  } catch (error) { res.status(error.status || 500).json({ error: error.message || 'Could not upload profile photo.' }); }
});

app.post('/api/shopkeeper/logout', (req, res) => {
  const cookie = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + SHOP_COOKIE + '=([^;]+)'));
  if (cookie) shopSessions.delete(decodeURIComponent(cookie[1]));
  res.setHeader('Set-Cookie', `${SHOP_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});
app.use((req, res, next) => {
  if ((req.path === '/shop-orders.html' || req.path === '/order-history.html') && !shopSession(req)) return res.redirect('/shopkeeper-login.html');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Scan to Print: permanent Supabase order history + per-order one-month expiry.
const printDir = path.join(__dirname, 'print-uploads');
const ordersFile = path.join(__dirname, 'print-orders.json');
fssync.mkdirSync(printDir, { recursive: true });
function readPrintOrders() {
  try { return JSON.parse(fssync.readFileSync(ordersFile, 'utf8')); }
  catch { return []; }
}
function writePrintOrders(orders) {
  fssync.writeFileSync(ordersFile, JSON.stringify(orders, null, 2));
}
const printUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 10, fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['application/pdf','image/jpeg','image/png'].includes(file.mimetype);
    cb(ok ? null : new Error('Only PDF, JPG and PNG files are accepted.'), ok);
  }
});
const orderBucket = 'print-order-files';
function orderSupabaseConfig() {
  const base = (process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return base && key ? { base, key } : null;
}
function orderHeaders(cfg, extra = {}) {
  return { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, ...extra };
}
async function ensureOrderBucket(cfg) {
  const check = await fetch(`${cfg.base}/storage/v1/bucket/${orderBucket}`, { headers: orderHeaders(cfg) });
  if (check.ok) return;
  const created = await fetch(`${cfg.base}/storage/v1/bucket`, {
    method: 'POST', headers: orderHeaders(cfg, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: orderBucket, name: orderBucket, public: false, file_size_limit: 20971520, allowed_mime_types: ['application/pdf','image/jpeg','image/png'] })
  });
  if (!created.ok && created.status !== 409) throw new Error(`Could not prepare Supabase order-file bucket (${created.status}).`);
}
function safeObjectName(name) {
  const base = path.basename(String(name || 'document')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'document';
  return base;
}
async function uploadOrderFile(cfg, shopkeeperId, orderId, file) {
  const objectPath = `${shopkeeperId}/${orderId}/${crypto.randomUUID()}-${safeObjectName(file.originalname)}`;
  const r = await fetch(`${cfg.base}/storage/v1/object/${orderBucket}/${objectPath.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'POST', headers: orderHeaders(cfg, { 'Content-Type': file.mimetype, 'x-upsert': 'false' }), body: file.buffer
  });
  if (!r.ok) throw new Error(`Could not save order file to Supabase Storage (${r.status}).`);
  return { name: file.originalname, objectPath, mimeType: file.mimetype, size: file.size };
}
async function getOrderRows(cfg, shopkeeperId, query = '') {
  const url = `${cfg.base}/rest/v1/print_orders?shopkeeper_id=eq.${encodeURIComponent(shopkeeperId)}&select=id,shopkeeper_id,created_at,expires_at,order_data&expires_at=gt.${encodeURIComponent(new Date().toISOString())}&order=created_at.desc${query}`;
  const r = await fetch(url, { headers: orderHeaders(cfg) });
  if (!r.ok) throw new Error(`Could not load Supabase order history (${r.status}).`);
  return await r.json();
}
function indiaDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = type => parts.find(p => p.type === type)?.value || '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function orderFromRow(row) {
  const order = row.order_data || {};
  return { ...order, id: row.id, shopkeeperId: row.shopkeeper_id, createdAt: row.created_at, expiresAt: row.expires_at };
}
async function cleanupExpiredPrintOrders() {
  const cfg = orderSupabaseConfig(); if (!cfg) return;
  try {
    const r = await fetch(`${cfg.base}/rest/v1/print_orders?expires_at=lte.${encodeURIComponent(new Date().toISOString())}&select=id,order_data`, { headers: orderHeaders(cfg) });
    if (!r.ok) throw new Error(`Expired order lookup failed (${r.status}).`);
    const expired = await r.json();
    for (const row of expired) {
      const files = Array.isArray(row.order_data?.files) ? row.order_data.files : [];
      let allFilesRemoved = true;
      for (const file of files) {
        if (!file.objectPath) continue;
        const delFile = await fetch(`${cfg.base}/storage/v1/object/${orderBucket}/${String(file.objectPath).split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE', headers: orderHeaders(cfg) });
        if (!delFile.ok && delFile.status !== 404) allFilesRemoved = false;
      }
      if (allFilesRemoved) {
        await fetch(`${cfg.base}/rest/v1/print_orders?id=eq.${encodeURIComponent(row.id)}&expires_at=lte.${encodeURIComponent(new Date().toISOString())}`, { method: 'DELETE', headers: orderHeaders(cfg, { Prefer: 'return=minimal' }) });
      }
    }
  } catch (error) { console.error('[order-history cleanup]', error.message); }
}
// Run on startup and every five minutes. Each record expires exactly one calendar month
// after its own creation timestamp in Asia/Kolkata; it is not a month-batch purge.
cleanupExpiredPrintOrders();
setInterval(cleanupExpiredPrintOrders, 5 * 60 * 1000).unref?.();

// One-time best-effort migration of legacy JSON orders into Supabase.
async function migrateLegacyOrdersToSupabase() {
  const cfg = orderSupabaseConfig(); if (!cfg) return;
  const legacy = readPrintOrders(); if (!legacy.length) return;
  try {
    await ensureOrderBucket(cfg);
    for (const old of legacy) {
      if (!old?.id || !old.shopkeeperId) continue;
      const files = [];
      for (const f of (old.files || [])) {
        if (f.objectPath) { files.push(f); continue; }
        const localName = f.storedName || path.basename(String(f.url || ''));
        const localPath = path.join(printDir, localName);
        if (!fssync.existsSync(localPath)) continue;
        const buffer = await fs.readFile(localPath);
        files.push(await uploadOrderFile(cfg, old.shopkeeperId, old.id, { originalname: f.name || localName, mimetype: f.mimeType || 'application/octet-stream', size: buffer.length, buffer }));
      }
      const data = { ...old, files };
      const r = await fetch(`${cfg.base}/rest/v1/print_orders?on_conflict=id`, {
        method: 'POST', headers: orderHeaders(cfg, { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' }),
        body: JSON.stringify({ id: old.id, shopkeeper_id: old.shopkeeperId, created_at: old.createdAt || new Date().toISOString(), order_data: data })
      });
      if (!r.ok) console.error('[legacy order migration]', old.id, r.status);
    }
  } catch (error) { console.error('[legacy order migration]', error.message); }
}
migrateLegacyOrdersToSupabase();

app.post('/api/print-orders', printUpload.array('files', 10), async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: 'Please upload at least one PDF or image.' });
  const shopkeeperId = String(req.query.shop || req.body.shopkeeperId || '').trim();
  if (!shopkeeperId) return res.status(400).json({ error: 'Please scan the QR code provided by your Shopkeeper.' });
  const copies = Number(req.body.copies || 1);
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) return res.status(400).json({ error: 'Copies must be between 1 and 100.' });
  const cfg = orderSupabaseConfig();
  if (!cfg) return res.status(503).json({ error: 'Permanent Order History is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY on the server.' });
  const check = await fetch(`${cfg.base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(shopkeeperId)}&account_type=eq.shopkeeper&select=user_id&limit=1`, { headers: orderHeaders(cfg) });
  if (!check.ok || !(await check.json()).length) return res.status(400).json({ error: 'This Shopkeeper QR code is invalid.' });
  const orderId = `SP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  try {
    await ensureOrderBucket(cfg);
    const uploadedFiles = [];
    for (const file of req.files) uploadedFiles.push(await uploadOrderFile(cfg, shopkeeperId, orderId, file));
    const createdAt = new Date().toISOString();
    const order = {
      id: orderId, customerName: String(req.body.customerName || '').slice(0, 80),
      paperSize: String(req.body.paperSize || 'A4').slice(0, 30),
      printType: String(req.body.printType || 'Black & White').slice(0, 30),
      printSide: String(req.body.printSide || 'Single Side').slice(0, 30), halfCut: String(req.body.halfCut || '') === 'on', copies,
      instructions: String(req.body.instructions || '').slice(0, 500), shopkeeperId,
      status: 'pending', createdAt,
      files: uploadedFiles.map((f, index) => ({ ...f, url: `/api/print-orders/${encodeURIComponent(orderId)}/files/${index}` }))
    };
    const saved = await fetch(`${cfg.base}/rest/v1/print_orders`, {
      method: 'POST', headers: orderHeaders(cfg, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
      body: JSON.stringify({ id: orderId, shopkeeper_id: shopkeeperId, created_at: createdAt, order_data: order })
    });
    if (!saved.ok) throw new Error(`Could not save order history to Supabase (${saved.status}): ${(await saved.text()).slice(0,180)}`);
    res.status(201).json({ order: { id: order.id, status: order.status } });
  } catch (error) {
    for (const f of req.files) { /* uploaded objects are cleaned by expiry cleanup if the DB insert failed */ }
    res.status(502).json({ error: error.message || 'Could not save print order.' });
  }
});

app.get('/api/print-orders', requireShopkeeper, async (req, res) => {
  try {
    const sid = shopSession(req).userId;
    const scope = String(req.query.scope || 'today').toLowerCase();
    const requestedDate = String(req.query.date || '').trim();
    const validDate = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate);
    const cfg = orderSupabaseConfig();
    if (!cfg) return res.status(503).json({ error: 'Supabase Order History is not configured.' });
    const rows = await getOrderRows(cfg, sid);
    let orders = rows.map(orderFromRow);
    if (scope !== 'all') {
      const dateKey = validDate ? requestedDate : indiaDateKey(new Date());
      orders = orders.filter(o => indiaDateKey(o.createdAt) === dateKey);
    }
    orders = orders.map(o => ({ ...o, files: (o.files || []).map((f, index) => ({ name: f.name, url: `/api/print-orders/${encodeURIComponent(o.id)}/files/${index}`, mimeType: f.mimeType, size: f.size })) }));
    res.setHeader('Cache-Control', 'no-store'); res.json({ orders, date: validDate ? requestedDate : indiaDateKey(new Date()), scope: scope === 'all' ? 'all' : 'today' });
  } catch (error) { res.status(502).json({ error: error.message || 'Could not load orders.' }); }
});

app.get('/api/print-orders/:id/files/:index', requireShopkeeper, async (req, res) => {
  try {
    const cfg = orderSupabaseConfig(); if (!cfg) return res.status(503).json({ error: 'Order storage is not configured.' });
    const sid = shopSession(req).userId;
    const rows = await getOrderRows(cfg, sid, `&id=eq.${encodeURIComponent(req.params.id)}`);
    const order = rows[0] && orderFromRow(rows[0]);
    const index = Number(req.params.index);
    const file = Number.isInteger(index) ? order?.files?.[index] : null;
    if (!file?.objectPath) return res.status(404).json({ error: 'Order file not found.' });
    const remote = await fetch(`${cfg.base}/storage/v1/object/${orderBucket}/${String(file.objectPath).split('/').map(encodeURIComponent).join('/')}`, { headers: orderHeaders(cfg) });
    if (!remote.ok) return res.status(remote.status === 404 ? 404 : 502).json({ error: 'Could not retrieve order file.' });
    res.setHeader('Content-Type', file.mimeType || remote.headers.get('content-type') || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(file.name || 'order-file')}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(Buffer.from(await remote.arrayBuffer()));
  } catch (error) { res.status(502).json({ error: error.message || 'Could not retrieve order file.' }); }
});

app.post('/api/print-orders/:id/status', requireShopkeeper, express.json(), async (req, res) => {
  try {
    const status = req.body?.status;
    if (!['accepted', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid order status.' });
    const cfg = orderSupabaseConfig(); if (!cfg) return res.status(503).json({ error: 'Order storage is not configured.' });
    const sid = shopSession(req).userId;
    const rows = await getOrderRows(cfg, sid, `&id=eq.${encodeURIComponent(req.params.id)}`);
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    const order = orderFromRow(rows[0]);
    if (order.status !== 'pending') return res.status(409).json({ error: 'This order has already been processed.' });
    const next = { ...order, status, updatedAt: new Date().toISOString() };
    const updated = await fetch(`${cfg.base}/rest/v1/print_orders?id=eq.${encodeURIComponent(order.id)}&shopkeeper_id=eq.${encodeURIComponent(sid)}`, {
      method: 'PATCH', headers: orderHeaders(cfg, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify({ order_data: next })
    });
    if (!updated.ok) throw new Error(`Could not update order (${updated.status}).`);
    res.json({ order: { id: order.id, status } });
  } catch (error) { res.status(502).json({ error: error.message || 'Could not update order.' }); }
});

// Shopkeeper UPI QR: persist in Supabase Storage so Render redeploys cannot erase it.
// Legacy local files remain readable as a migration fallback.
const paymentQrDir = path.join(__dirname, 'shop-payment-qr');
fssync.mkdirSync(paymentQrDir, { recursive: true });
const paymentQrUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 1, fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('UPI QR must be JPG, PNG or WEBP.'), ok);
  }
});
const paymentQrBucket = 'shop-payment-qr';
function supabaseStorageConfig() {
  const base = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return base && key ? { base, key } : null;
}
async function ensurePaymentQrBucket(cfg) {
  const check = await fetch(`${cfg.base}/storage/v1/bucket/${paymentQrBucket}`, {
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` }
  });
  if (check.ok) return;
  const create = await fetch(`${cfg.base}/storage/v1/bucket`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
    body: JSON.stringify({ id: paymentQrBucket, name: paymentQrBucket, public: false, file_size_limit: 5242880, allowed_mime_types: ['image/jpeg','image/png','image/webp'] })
  });
  if (!create.ok && create.status !== 409) throw new Error(`Supabase Storage bucket setup failed (${create.status}).`);
}
function paymentQrObjectPath(userId) { return `${encodeURIComponent(userId)}/payment-qr`; }

// New Shopkeeper registration: create the Auth user and shop profile securely on the server.
app.post('/api/shopkeeper/register', paymentQrUpload.single('qr'), async (req, res) => {
  let createdUserId = null;
  try {
    const fullName = String(req.body?.fullName || '').trim().slice(0, 120);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const shopName = String(req.body?.shopName || '').trim().slice(0, 120);
    if (!fullName || !email || !password || !shopName || !req.file) {
      return res.status(400).json({ error: 'Full Name, Email ID, Password, Shop Name and Payment QR image are required.' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Enter a valid Email ID.' });
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    const cfg = supabaseStorageConfig();
    if (!cfg) return res.status(503).json({ error: 'Shopkeeper registration needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY configured on the server.' });
    const anon = process.env.SUPABASE_ANON_KEY || 'sb_publishable_-LJR6urAVNOnmorVLkvouw_CpCQQjkM';

    const created = await fetch(`${cfg.base}/auth/v1/admin/users`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.key, Authorization: `Bearer ${cfg.key}` },
      body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: fullName, account_type: 'shopkeeper', shop_name: shopName } })
    });
    const createdData = await created.json().catch(() => ({}));
    if (!created.ok) {
      const detail = String(createdData.msg || createdData.message || createdData.error_description || createdData.error || 'Could not create account.');
      if (/already|registered|exists/i.test(detail)) return res.status(409).json({ error: 'This Email ID is already registered. Please use Login or another Email ID.' });
      return res.status(400).json({ error: detail.slice(0, 220) });
    }
    const user = createdData.user || createdData;
    createdUserId = user.id;
    if (!createdUserId) throw new Error('Supabase did not return the new account ID.');

    const profileSave = await fetch(`${cfg.base}/rest/v1/user_profiles?on_conflict=user_id`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: createdUserId, full_name: fullName, shop_name: shopName, account_type: 'shopkeeper', updated_at: new Date().toISOString() })
    });
    if (!profileSave.ok) throw new Error(`Account created, but Shop Profile could not be saved. Run the latest supabase_setup.sql (${profileSave.status}).`);

    await ensurePaymentQrBucket(cfg);
    const qrTarget = `${cfg.base}/storage/v1/object/${paymentQrBucket}/${paymentQrObjectPath(createdUserId)}`;
    const qrSaved = await fetch(qrTarget, { method: 'POST', headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': req.file.mimetype, 'x-upsert': 'true' }, body: req.file.buffer });
    if (!qrSaved.ok) throw new Error('Account created, but Payment QR could not be saved. Log in and upload it from Dashboard > Payment QR.');

    const login = await fetch(`${cfg.base}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: anon }, body: JSON.stringify({ email, password })
    });
    const loginData = await login.json().catch(() => ({}));
    if (!login.ok || !loginData.access_token) throw new Error('Account and QR were saved. Please log in with your new Email ID and Password.');
    const sid = crypto.randomBytes(32).toString('hex');
    shopSessions.set(sid, { userId: createdUserId, email, createdAt: Date.now(), profile: { full_name: fullName, shop_name: shopName, account_type: 'shopkeeper', email }, accessToken: loginData.access_token });
    res.setHeader('Set-Cookie', `${SHOP_COOKIE}=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=43200`);
    return res.status(201).json({ ok: true, shopkeeper: { user_id: createdUserId, full_name: fullName, shop_name: shopName } });
  } catch (error) {
    return res.status(502).json({ error: error.message || 'Shopkeeper registration failed.' });
  }
});

// Public, read-only shop name lookup used after a customer scans a Shop QR.
app.get('/api/shop/public/:id', async (req, res) => {
  try {
    const shopId = String(req.params.id || '').trim();
    if (!/^[0-9a-f-]{36}$/i.test(shopId)) return res.status(400).json({ error: 'Invalid Shop QR.' });
    const cfg = supabaseStorageConfig();
    if (!cfg) return res.status(503).json({ error: 'Shop details are temporarily unavailable.' });
    const r = await fetch(`${cfg.base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(shopId)}&account_type=eq.shopkeeper&select=shop_name,full_name&limit=1`, { headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` }, cache: 'no-store' });
    if (!r.ok) return res.status(502).json({ error: 'Could not load shop details.' });
    const rows = await r.json();
    if (!rows.length) return res.status(404).json({ error: 'This Shop QR is not registered.' });
    return res.json({ shopName: rows[0].shop_name || rows[0].full_name || 'Registered Shop' });
  } catch { return res.status(502).json({ error: 'Could not load shop details.' }); }
});
async function hasCloudPaymentQr(userId) {
  const cfg = supabaseStorageConfig(); if (!cfg) return false;
  const r = await fetch(`${cfg.base}/storage/v1/object/${paymentQrBucket}/${paymentQrObjectPath(userId)}`, {
    headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` }
  });
  return r.ok;
}
app.post('/api/shopkeeper/payment-qr', requireShopkeeper, paymentQrUpload.single('qr'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please choose your UPI QR image.' });
    const cfg = supabaseStorageConfig();
    if (!cfg) return res.status(503).json({ error: 'Permanent QR storage is not configured. Add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to Render Environment first.' });
    await ensurePaymentQrBucket(cfg);
    const target = `${cfg.base}/storage/v1/object/${paymentQrBucket}/${paymentQrObjectPath(shopSession(req).userId)}`;
    const uploaded = await fetch(target, {
      method: 'POST',
      headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': req.file.mimetype, 'x-upsert': 'true' },
      body: req.file.buffer
    });
    if (!uploaded.ok) {
      const detail = await uploaded.text();
      return res.status(502).json({ error: `Could not save QR to Supabase Storage: ${detail.slice(0, 240)}` });
    }
    res.json({ ok: true, qrUrl: '/api/shopkeeper/payment-qr', storage: 'supabase' });
  } catch (error) {
    res.status(502).json({ error: error.message || 'UPI QR upload failed.' });
  }
});
app.get('/api/shopkeeper/payment-qr', requireShopkeeper, async (req, res) => {
  try {
    const sid = shopSession(req).userId;
    const cfg = supabaseStorageConfig();
    if (cfg) {
      const remote = await fetch(`${cfg.base}/storage/v1/object/${paymentQrBucket}/${paymentQrObjectPath(sid)}`, {
        headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}` }, cache: 'no-store'
      });
      if (remote.ok) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', remote.headers.get('content-type') || 'application/octet-stream');
        return res.send(Buffer.from(await remote.arrayBuffer()));
      }
      if (remote.status !== 404) return res.status(502).json({ error: 'Could not retrieve Payment QR from Supabase Storage.' });
    }
    const file = fssync.readdirSync(paymentQrDir).find(name => name.startsWith(sid + '.'));
    if (!file) return res.status(404).json({ error: 'UPI QR has not been uploaded yet.' });
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(paymentQrDir, file));
  } catch (error) { return res.status(500).json({ error: error.message || 'Could not load Payment QR.' }); }
});
app.post('/api/print-orders/:id/payment', requireShopkeeper, express.json(), async (req, res) => {
  try {
    const method = String(req.body?.method || '').toLowerCase();
    const amount = Number(req.body?.amount);
    if (!['cash', 'online'].includes(method)) return res.status(400).json({ error: 'Choose Cash or Online.' });
    if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) return res.status(400).json({ error: 'Enter a valid amount.' });
    const sid = shopSession(req).userId;
    if (method === 'online') {
      const localQrExists = fssync.readdirSync(paymentQrDir).some(name => name.startsWith(sid + '.'));
      const cloudQrExists = await hasCloudPaymentQr(sid);
      if (!localQrExists && !cloudQrExists) return res.status(400).json({ error: 'Upload your UPI QR in Shopkeeper Registration or Dashboard first.' });
    }
    const cfg = orderSupabaseConfig(); if (!cfg) return res.status(503).json({ error: 'Order storage is not configured.' });
    const rows = await getOrderRows(cfg, sid, `&id=eq.${encodeURIComponent(req.params.id)}`);
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    const order = orderFromRow(rows[0]);
    const next = { ...order, amount: Number(amount.toFixed(2)), paymentMethod: method, paymentStatus: method === 'cash' ? 'paid' : 'pending', updatedAt: new Date().toISOString() };
    const updated = await fetch(`${cfg.base}/rest/v1/print_orders?id=eq.${encodeURIComponent(order.id)}&shopkeeper_id=eq.${encodeURIComponent(sid)}`, { method: 'PATCH', headers: orderHeaders(cfg, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify({ order_data: next }) });
    if (!updated.ok) throw new Error(`Could not save payment details (${updated.status}).`);
    res.json({ order: { id: order.id, amount: next.amount, paymentMethod: next.paymentMethod, paymentStatus: next.paymentStatus } });
  } catch (error) { res.status(502).json({ error: error.message || 'Could not save payment details.' }); }
});
app.post('/api/print-orders/:id/payment/verify', requireShopkeeper, express.json(), async (req, res) => {
  try {
    const cfg = orderSupabaseConfig(); if (!cfg) return res.status(503).json({ error: 'Order storage is not configured.' });
    const sid = shopSession(req).userId;
    const rows = await getOrderRows(cfg, sid, `&id=eq.${encodeURIComponent(req.params.id)}`);
    if (!rows.length) return res.status(404).json({ error: 'Order not found.' });
    const order = orderFromRow(rows[0]);
    if (order.paymentMethod !== 'online') return res.status(400).json({ error: 'Only online payments can be verified here.' });
    const next = { ...order, paymentStatus: 'paid', updatedAt: new Date().toISOString() };
    const updated = await fetch(`${cfg.base}/rest/v1/print_orders?id=eq.${encodeURIComponent(order.id)}&shopkeeper_id=eq.${encodeURIComponent(sid)}`, { method: 'PATCH', headers: orderHeaders(cfg, { 'Content-Type': 'application/json', Prefer: 'return=minimal' }), body: JSON.stringify({ order_data: next }) });
    if (!updated.ok) throw new Error(`Could not verify payment (${updated.status}).`);
    res.json({ order: { id: order.id, paymentStatus: 'paid' } });
  } catch (error) { res.status(502).json({ error: error.message || 'Could not verify payment.' }); }
});
app.use('/print-uploads', requireShopkeeper, express.static(printDir, { dotfiles: 'deny', index: false }));


function apiError(data, fallback) {
  return (
    data?.message ||
    data?.error?.message ||
    data?.error ||
    fallback
  );
}

async function readJson(response) {
  return response.json().catch(() => ({}));
}

// iLoveAPI authentication
async function getAuthToken() {
  if (!PUBLIC_KEY) {
    throw new Error(
      'Missing ILOVEAPI_PUBLIC_KEY in environment variables.'
    );
  }

  const response = await fetch(`${API_BASE}/auth`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      public_key: PUBLIC_KEY
    })
  });

  const data = await readJson(response);

  if (!response.ok || !data.token) {
    throw new Error(
      apiError(data, `Authentication failed (${response.status}).`)
    );
  }

  return data.token;
}

// EXISTING BACKGROUND REMOVAL API
app.post(
  '/api/remove-background',
  upload.single('photo'),
  async (req, res) => {
    if (!PUBLIC_KEY) {
      return res.status(500).json({
        error: 'Add ILOVEAPI_PUBLIC_KEY to your environment variables.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: 'Please upload a JPG, PNG or WEBP photo.'
      });
    }

    try {
      const token = await getAuthToken();

      const headers = {
        Authorization: `Bearer ${token}`
      };

      const startUrl = REGION
        ? `${API_BASE}/start/removebackgroundimage/${encodeURIComponent(REGION)}`
        : `${API_BASE}/start/removebackgroundimage`;

      const startRes = await fetch(startUrl, {
        method: 'GET',
        headers
      });

      const startData = await readJson(startRes);

      if (!startRes.ok) {
        throw new Error(
          apiError(startData, `Task start failed (${startRes.status}).`)
        );
      }

      const serverHost = startData.server;
      const taskId = startData.task;

      if (!serverHost || !taskId) {
        throw new Error('API did not return server or task ID.');
      }

      const uploadForm = new FormData();

      uploadForm.append('task', taskId);

      uploadForm.append(
        'file',
        new Blob([req.file.buffer], {
          type: req.file.mimetype
        }),
        req.file.originalname || 'passport-photo.png'
      );

      const uploadRes = await fetch(
        `https://${serverHost}/v1/upload`,
        {
          method: 'POST',
          headers,
          body: uploadForm
        }
      );

      const uploadData = await readJson(uploadRes);

      if (!uploadRes.ok) {
        throw new Error(
          apiError(uploadData, `Upload failed (${uploadRes.status}).`)
        );
      }

      if (!uploadData.server_filename) {
        throw new Error('Uploaded filename was not returned.');
      }

      const filename =
        req.file.originalname || 'passport-photo.png';

      const processRes = await fetch(
        `https://${serverHost}/v1/process`,
        {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            task: taskId,
            tool: 'removebackgroundimage',
            files: [
              {
                server_filename: uploadData.server_filename,
                filename
              }
            ]
          })
        }
      );

      const processData = await readJson(processRes);

      if (!processRes.ok) {
        throw new Error(
          apiError(processData, `Processing failed (${processRes.status}).`)
        );
      }

      const status = processData.status;

      if (
        status &&
        !['TaskSuccess', 'TaskSuccessWithWarnings'].includes(status)
      ) {
        throw new Error(`Processing status: ${status}`);
      }

      const downloadRes = await fetch(
        `https://${serverHost}/v1/download/${encodeURIComponent(taskId)}`,
        {
          method: 'GET',
          headers
        }
      );

      if (!downloadRes.ok) {
        const detail = await downloadRes.text().catch(() => '');

        throw new Error(
          detail || `Download failed (${downloadRes.status}).`
        );
      }

      const contentType =
        downloadRes.headers.get('content-type') || 'image/png';

      if (contentType.includes('zip')) {
        throw new Error('API returned ZIP instead of a single image.');
      }

      const imageBuffer = Buffer.from(
        await downloadRes.arrayBuffer()
      );

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');

      return res.send(imageBuffer);

    } catch (error) {
      console.error(
        'Background removal error:',
        error.message
      );

      return res.status(502).json({
        error: error.message || 'Background removal failed.'
      });
    }
  }
);

// PYTHON FACE DETECTION + PASSPORT CROP + BACKGROUND COLOUR
app.post(
  '/api/python-process-photo',
  upload.single('photo'),
  async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload a JPG, PNG or WEBP photo.' });
    }

    let tempDir;
    try {
      await fs.access(PYTHON_SCRIPT);
      const extension = req.file.mimetype === 'image/png' ? '.png'
        : req.file.mimetype === 'image/webp' ? '.webp' : '.jpg';
      tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'passport-'));
      const inputPath = path.join(tempDir, `input${extension}`);
      const outputPath = path.join(tempDir, 'passport-output.jpg');
      await fs.writeFile(inputPath, req.file.buffer);

      const layout = req.body.layout === '8' || req.body.layout === '25x35' ? '25x35' : '32x42';
      const background = typeof req.body.background === 'string' ? req.body.background : '#ffffff';
      const enhance = req.body.enhance === 'no' ? 'no' : 'yes';

      await new Promise((resolve, reject) => {
        const child = spawn(PYTHON_EXECUTABLE, [
          PYTHON_SCRIPT, inputPath, outputPath, layout, background, enhance
        ], { cwd: __dirname, windowsHide: true });

        let stdout = '';
        let stderr = '';
        const timeout = setTimeout(() => {
          child.kill();
          reject(new Error('Python processing timed out after 120 seconds.'));
        }, 120000);

        child.stdout.on('data', data => { stdout += data.toString(); });
        child.stderr.on('data', data => { stderr += data.toString(); });
        child.on('error', error => { clearTimeout(timeout); reject(error); });
        child.on('close', code => {
          clearTimeout(timeout);
          if (code !== 0) reject(new Error((stderr || stdout || `Python exited with code ${code}`).trim()));
          else resolve();
        });
      });

      const outputBuffer = await fs.readFile(outputPath);
      if (!outputBuffer.length) throw new Error('Python returned an empty image.');
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(outputBuffer);
    } catch (error) {
      console.error('Python photo processing error:', error.message);
      return res.status(500).json({ error: error.message || 'Python photo processing failed.' });
    } finally {
      if (tempDir) await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  }
);

// OPENAI PHOTO ENHANCEMENT API
app.post(
  '/api/enhance-photo',
  upload.single('photo'),
  async (req, res) => {
    if (!OPENAI_API_KEY || !openai) {
      return res.status(503).json({
        error: 'OpenAI is not configured. Add OPENAI_API_KEY to the server environment.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: 'Please upload a JPG, PNG or WEBP photo.'
      });
    }

    try {
      const imageFile = await toFile(
        req.file.buffer,
        req.file.originalname || 'passport-photo',
        {
          type: req.file.mimetype
        }
      );

      const prompt = [
        'Enhance this existing real-person portrait for a professional passport-style photograph.',
        'Preserve the exact identity, facial structure, expression, age appearance, skin tone, hairstyle, clothing, and all visible body details.',
        'Only make restrained photographic corrections to exposure, white balance, natural sharpness, and mild image noise.',
        'Do not beautify, reshape facial features, change the expression, add or remove accessories, invent ears, hair, shoulders, or other body parts.',
        'Do not change clothing, framing, or background.',
        'Do not add text or borders.',
        'The result must remain a faithful edit of the supplied photograph, not a newly invented person.'
      ].join(' ');

      const result = await openai.images.edit({
        model: OPENAI_IMAGE_MODEL,
        image: imageFile,
        prompt,
        quality: 'medium',
        output_format: 'png'
      });

      const encoded = result.data?.[0]?.b64_json;

      if (!encoded) {
        throw new Error('OpenAI did not return an edited image.');
      }

      const imageBuffer = Buffer.from(encoded, 'base64');

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');

      return res.send(imageBuffer);

    } catch (error) {
      console.error(
        'OpenAI photo enhancement error:',
        error.message
      );

      return res.status(502).json({
        error: error.message || 'Photo enhancement failed.'
      });
    }
  }
);

// CUSTOMER FEEDBACK: accept screenshots/files, store them privately in Supabase Storage,
// keep the existing feedback/email workflow, and include short-lived review links in email.
const feedbackFile = path.join(__dirname, 'feedback-submissions.json');
const feedbackHits = new Map();
const feedbackBucket = 'sps-feedback-attachments';
const feedbackUpload = multer({
  storage: multer.memoryStorage(),
  limits: { files: 5, fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'application/pdf'].includes(file.mimetype);
    cb(ok ? null : new Error('Feedback attachments must be JPG, PNG or PDF.'), ok);
  }
});
function feedbackSupabaseConfig() {
  const base = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return base && key ? { base, key } : null;
}
function feedbackHeaders(cfg, extra = {}) {
  return { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, ...extra };
}
async function ensureFeedbackBucket(cfg) {
  const check = await fetch(`${cfg.base}/storage/v1/bucket/${feedbackBucket}`, { headers: feedbackHeaders(cfg) });
  if (check.ok) return;
  const created = await fetch(`${cfg.base}/storage/v1/bucket`, {
    method: 'POST', headers: feedbackHeaders(cfg, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ id: feedbackBucket, name: feedbackBucket, public: false, file_size_limit: 10485760, allowed_mime_types: ['image/jpeg', 'image/png', 'application/pdf'] })
  });
  if (!created.ok && created.status !== 409) throw new Error(`Could not prepare feedback attachment storage (${created.status}).`);
}
function safeFeedbackFilename(name) {
  return path.basename(String(name || 'attachment')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100) || 'attachment';
}
async function saveFeedbackAttachment(cfg, feedbackId, file) {
  const objectPath = `${feedbackId}/${crypto.randomUUID()}-${safeFeedbackFilename(file.originalname)}`;
  const encoded = objectPath.split('/').map(encodeURIComponent).join('/');
  const uploaded = await fetch(`${cfg.base}/storage/v1/object/${feedbackBucket}/${encoded}`, {
    method: 'POST', headers: feedbackHeaders(cfg, { 'Content-Type': file.mimetype, 'x-upsert': 'false' }), body: file.buffer
  });
  if (!uploaded.ok) throw new Error(`Could not upload ${file.originalname} to Supabase Storage (${uploaded.status}).`);
  const signed = await fetch(`${cfg.base}/storage/v1/object/sign/${feedbackBucket}/${encoded}`, {
    method: 'POST', headers: feedbackHeaders(cfg, { 'Content-Type': 'application/json' }), body: JSON.stringify({ expiresIn: 604800 })
  });
  const signedData = await signed.json().catch(() => ({}));
  const relative = signedData.signedURL || signedData.signedUrl;
  return { name: file.originalname, objectPath, mimeType: file.mimetype, size: file.size, reviewUrl: relative ? (String(relative).startsWith('http') ? relative : `${cfg.base}/storage/v1${String(relative).startsWith('/') ? '' : '/'}${relative}`) : null };
}
app.post('/api/feedback', express.json({ limit: '20kb' }), feedbackUpload.array('attachments', 5), async (req, res) => {
  const uploadedPaths = [];
  try {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const recent = (feedbackHits.get(ip) || []).filter(t => now - t < 10 * 60 * 1000);
    if (recent.length >= 5) return res.status(429).json({ error: 'Too many feedback submissions. Please try again later.' });
    recent.push(now); feedbackHits.set(ip, recent);

    const name = String(req.body?.name || '').trim().slice(0, 100);
    const email = String(req.body?.email || '').trim().slice(0, 180);
    const category = String(req.body?.category || 'General feedback').trim().slice(0, 60);
    const subject = String(req.body?.subject || category).trim().slice(0, 160);
    const orderId = String(req.body?.orderId || '').trim().slice(0, 80);
    const message = String(req.body?.message || '').trim().slice(0, 5000);
    const files = req.files || [];
    if (!message || message.length < 8) return res.status(400).json({ error: 'Please enter feedback or describe the issue (at least 8 characters).' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
    if (files.length) {
      const cfg = feedbackSupabaseConfig();
      if (!cfg) return res.status(503).json({ error: 'Screenshot/file upload needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the private server environment.' });
      await ensureFeedbackBucket(cfg);
    }

    const entry = { id: `FB-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`, name, email, category, subject, orderId, message, createdAt: new Date().toISOString(), emailStatus: 'pending', attachments: [] };
    if (files.length) {
      const cfg = feedbackSupabaseConfig();
      for (const file of files) {
        const savedFile = await saveFeedbackAttachment(cfg, entry.id, file);
        uploadedPaths.push(savedFile.objectPath);
        entry.attachments.push(savedFile);
      }
    }

    let saved = [];
    try { saved = JSON.parse(fssync.readFileSync(feedbackFile, 'utf8')); if (!Array.isArray(saved)) saved = []; } catch {}
    saved.unshift(entry); fssync.writeFileSync(feedbackFile, JSON.stringify(saved, null, 2));

    const apiKey = process.env.RESEND_API_KEY;
    const from = process.env.RESEND_FROM_EMAIL;
    if (!apiKey || !from) {
      entry.emailStatus = 'not_configured';
      saved[0] = entry; fssync.writeFileSync(feedbackFile, JSON.stringify(saved, null, 2));
      return res.status(202).json({ ok: true, emailSent: false, message: 'Feedback saved. Email delivery is not configured yet; add RESEND_API_KEY and RESEND_FROM_EMAIL to the private server environment.' });
    }

    const htmlEscape = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    const attachmentHtml = entry.attachments.length ? `<h3>Attachments</h3><ul>${entry.attachments.map(a => `<li>${htmlEscape(a.name)} (${Math.ceil(a.size / 1024)} KB)${a.reviewUrl ? ` — <a href="${htmlEscape(a.reviewUrl)}">Open attachment (link valid 7 days)</a>` : ''}</li>`).join('')}</ul>` : '<p>No attachments.</p>';
    const emailHtml = `<h2>Smart Passport Studio – Customer Feedback</h2><p><b>Reference:</b> ${htmlEscape(entry.id)}</p><p><b>Subject:</b> ${htmlEscape(subject)}</p><p><b>Name:</b> ${htmlEscape(name || 'Not provided')}</p><p><b>Customer email:</b> ${htmlEscape(email || 'Not provided')}</p><p><b>Category:</b> ${htmlEscape(category)}</p><p><b>Order ID:</b> ${htmlEscape(orderId || 'Not provided')}</p><p><b>Submitted:</b> ${htmlEscape(entry.createdAt)}</p><hr><p style="white-space:pre-wrap">${htmlEscape(message)}</p>${attachmentHtml}`;
    const mail = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: ['namirkhan7001@gmail.com'], subject: `[Smart Passport Studio] ${subject} – ${entry.id}`, html: emailHtml, ...(email ? { reply_to: email } : {}) })
    });
    const mailBody = await mail.json().catch(() => ({}));
    if (!mail.ok) {
      entry.emailStatus = 'failed'; entry.emailError = String(mailBody.message || mailBody.error || 'Email provider rejected the request').slice(0, 300);
      saved[0] = entry; fssync.writeFileSync(feedbackFile, JSON.stringify(saved, null, 2));
      return res.status(202).json({ ok: true, emailSent: false, message: 'Feedback and attachments were saved, but email delivery failed. Check Resend sender setup and server logs.' });
    }
    entry.emailStatus = 'sent'; entry.emailId = mailBody.id || null;
    saved[0] = entry; fssync.writeFileSync(feedbackFile, JSON.stringify(saved, null, 2));
    return res.status(201).json({ ok: true, emailSent: true, message: 'Thank you! Your feedback and attachments have been sent successfully.' });
  } catch (error) {
    // Best-effort cleanup only for attachments uploaded during a failed submission.
    const cfg = feedbackSupabaseConfig();
    if (cfg && uploadedPaths.length) for (const objectPath of uploadedPaths) {
      try { await fetch(`${cfg.base}/storage/v1/object/${feedbackBucket}/${objectPath.split('/').map(encodeURIComponent).join('/')}`, { method: 'DELETE', headers: feedbackHeaders(cfg) }); } catch {}
    }
    console.error('Feedback submission error:', error.message);
    return res.status(500).json({ error: error.message || 'Could not submit feedback right now. Please try again.' });
  }
});

// UPLOAD ERROR HANDLING
app.use((err, _req, res, _next) => {
  res.status(400).json({
    error: err.message || 'Invalid upload.'
  });
});

// START SERVER
app.listen(PORT, '0.0.0.0', () => {
  console.log(
    `Smart Passport Studio running at http://localhost:${PORT}`
  );
});
