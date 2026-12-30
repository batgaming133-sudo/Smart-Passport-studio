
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
    const sid = crypto.randomBytes(32).toString('hex');
    shopSessions.set(sid, { userId: rows[0].user_id, createdAt: Date.now() });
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
    const profile = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(user.id)}&select=account_type,username`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
    if (!profile.ok) return res.status(403).json({ error: 'Shopkeeper profile is not set up. Run the updated Supabase SQL.' });
    const rows = await profile.json();
    if (rows[0]?.account_type !== 'shopkeeper') return res.status(403).json({ error: 'This account is not registered as a Shopkeeper.' });
    const sid = crypto.randomBytes(32).toString('hex');
    shopSessions.set(sid, { userId: user.id, createdAt: Date.now() });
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
    if (!service) return res.status(503).json({ error: 'Shopkeeper profile lookup is not configured.' });
    const r = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(session.userId)}&account_type=eq.shopkeeper&select=user_id,username,full_name&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
    if (!r.ok) return res.status(503).json({ error: 'Could not load Shopkeeper profile.' });
    const rows = await r.json();
    if (!rows.length) return res.status(403).json({ error: 'Shopkeeper profile not found.' });
    res.json({ shopkeeper: rows[0] });
  } catch { res.status(500).json({ error: 'Could not load Shopkeeper profile.' }); }
});
app.post('/api/shopkeeper/logout', (req, res) => {
  const cookie = (req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + SHOP_COOKIE + '=([^;]+)'));
  if (cookie) shopSessions.delete(decodeURIComponent(cookie[1]));
  res.setHeader('Set-Cookie', `${SHOP_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
  res.json({ ok: true });
});
app.use((req, res, next) => {
  if (req.path === '/shop-orders.html' && !shopSession(req)) return res.redirect('/shopkeeper-login.html');
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

// Scan to Print: customer uploads and shop order queue (Phase 1).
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
const printStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, printDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  }
});
const printUpload = multer({
  storage: printStorage,
  limits: { files: 10, fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['application/pdf','image/jpeg','image/png'].includes(file.mimetype);
    cb(ok ? null : new Error('Only PDF, JPG and PNG files are accepted.'), ok);
  }
});
app.post('/api/print-orders', printUpload.array('files', 10), async (req, res) => {
  if (!req.files?.length) return res.status(400).json({ error: 'Please upload at least one PDF or image.' });
  const shopkeeperId = String(req.query.shop || req.body.shopkeeperId || '').trim();
  if (!shopkeeperId) { req.files.forEach(f => fssync.unlink(f.path, () => {})); return res.status(400).json({ error: 'Please scan the QR code provided by your Shopkeeper.' }); }
  try {
    const base = process.env.SUPABASE_URL || 'https://zfpejqqfljlvizkasjbd.supabase.co';
    const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!service) throw new Error('Shop routing is not configured.');
    const check = await fetch(`${base}/rest/v1/user_profiles?user_id=eq.${encodeURIComponent(shopkeeperId)}&account_type=eq.shopkeeper&select=user_id&limit=1`, { headers: { apikey: service, Authorization: `Bearer ${service}` } });
    if (!check.ok || !(await check.json()).length) throw new Error('This Shopkeeper QR code is invalid.');
  } catch (e) { req.files.forEach(f => fssync.unlink(f.path, () => {})); return res.status(400).json({ error: e.message || 'Invalid Shopkeeper QR.' }); }
  const copies = Number(req.body.copies || 1);
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) {
    req.files.forEach(f => fssync.unlink(f.path, () => {}));
    return res.status(400).json({ error: 'Copies must be between 1 and 100.' });
  }
  const order = {
    id: `SP-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
    customerName: String(req.body.customerName || '').slice(0, 80),
    paperSize: String(req.body.paperSize || 'A4').slice(0, 30),
    printType: String(req.body.printType || 'Black & White').slice(0, 30),
    printSide: String(req.body.printSide || 'Single Side').slice(0, 30),
    copies,
    instructions: String(req.body.instructions || '').slice(0, 500),
    shopkeeperId, status: 'pending', createdAt: new Date().toISOString(),
    files: req.files.map(f => ({ name: f.originalname, storedName: f.filename, url: `/print-uploads/${encodeURIComponent(f.filename)}`, mimeType: f.mimetype, size: f.size }))
  };
  const orders = readPrintOrders(); orders.unshift(order); writePrintOrders(orders);
  res.status(201).json({ order: { id: order.id, status: order.status } });
});
app.get('/api/print-orders', requireShopkeeper, (req, res) => {
  const sid = shopSession(req).userId;
  const orders = readPrintOrders().filter(o => o.shopkeeperId === sid).map(({ files, ...o }) => ({ ...o, files: files.map(({ name, url, mimeType, size }) => ({ name, url, mimeType, size })) }));
  res.setHeader('Cache-Control', 'no-store'); res.json({ orders });
});
app.post('/api/print-orders/:id/status', requireShopkeeper, express.json(), (req, res) => {
  const status = req.body?.status;
  if (!['accepted', 'rejected'].includes(status)) return res.status(400).json({ error: 'Invalid order status.' });
  const orders = readPrintOrders(); const order = orders.find(o => o.id === req.params.id && o.shopkeeperId === shopSession(req).userId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.status !== 'pending') return res.status(409).json({ error: 'This order has already been processed.' });
  order.status = status; order.updatedAt = new Date().toISOString(); writePrintOrders(orders);
  res.json({ order: { id: order.id, status: order.status } });
});

// Shopkeeper UPI QR upload and per-order payment recording.
const paymentQrDir = path.join(__dirname, 'shop-payment-qr');
fssync.mkdirSync(paymentQrDir, { recursive: true });
const paymentQrUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, paymentQrDir),
    filename: (req, file, cb) => cb(null, `${shopSession(req).userId}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { files: 1, fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ok = ['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype);
    cb(ok ? null : new Error('UPI QR must be JPG, PNG or WEBP.'), ok);
  }
});
app.post('/api/shopkeeper/payment-qr', requireShopkeeper, paymentQrUpload.single('qr'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please choose your UPI QR image.' });
  res.json({ ok: true, qrUrl: '/api/shopkeeper/payment-qr' });
});
app.get('/api/shopkeeper/payment-qr', requireShopkeeper, (req, res) => {
  const sid = shopSession(req).userId;
  const file = fssync.readdirSync(paymentQrDir).find(name => name.startsWith(sid + '.'));
  if (!file) return res.status(404).json({ error: 'UPI QR has not been uploaded yet.' });
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(paymentQrDir, file));
});
app.post('/api/print-orders/:id/payment', requireShopkeeper, express.json(), (req, res) => {
  const method = String(req.body?.method || '').toLowerCase();
  const amount = Number(req.body?.amount);
  if (!['cash', 'online'].includes(method)) return res.status(400).json({ error: 'Choose Cash or Online.' });
  if (!Number.isFinite(amount) || amount < 0 || amount > 1000000) return res.status(400).json({ error: 'Enter a valid amount.' });
  if (method === 'online' && !fssync.readdirSync(paymentQrDir).some(name => name.startsWith(shopSession(req).userId + '.'))) {
    return res.status(400).json({ error: 'Upload your UPI QR in Shopkeeper Registration or Dashboard first.' });
  }
  const orders = readPrintOrders();
  const order = orders.find(o => o.id === req.params.id && o.shopkeeperId === shopSession(req).userId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  order.amount = Number(amount.toFixed(2));
  order.paymentMethod = method;
  // Online remains pending until the shopkeeper verifies the UPI payment.
  order.paymentStatus = method === 'cash' ? 'paid' : 'pending';
  order.updatedAt = new Date().toISOString();
  writePrintOrders(orders);
  res.json({ order: { id: order.id, amount: order.amount, paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus } });
});
app.post('/api/print-orders/:id/payment/verify', requireShopkeeper, express.json(), (req, res) => {
  const orders = readPrintOrders();
  const order = orders.find(o => o.id === req.params.id && o.shopkeeperId === shopSession(req).userId);
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (order.paymentMethod !== 'online') return res.status(400).json({ error: 'Only online payments can be verified here.' });
  order.paymentStatus = 'paid'; order.updatedAt = new Date().toISOString(); writePrintOrders(orders);
  res.json({ order: { id: order.id, paymentStatus: order.paymentStatus } });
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
