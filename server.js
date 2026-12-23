
import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();

const PORT = Number(process.env.PORT || 3000);

const PUBLIC_KEY = process.env.ILOVEAPI_PUBLIC_KEY;
const SECRET = process.env.ILOVEAPI_SECRET_KEY;
const REGION = process.env.ILOVEAPI_REGION?.trim() || '';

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
      valid ? null : new Error('Only JPG, PNG or WEBP photos are supported.'),
      valid
    );
  }
});

app.use(express.static(path.join(__dirname, 'public')));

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

// Generate Bearer Token using Public Key.
async function getAuthToken() {
  if (!PUBLIC_KEY) {
    throw new Error('Missing ILOVEAPI_PUBLIC_KEY in .env file.');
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

app.post(
  '/api/remove-background',
  upload.single('photo'),
  async (req, res) => {

    if (!PUBLIC_KEY) {
      return res.status(500).json({
        error: 'Add ILOVEAPI_PUBLIC_KEY to your .env file.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: 'Please upload a JPG, PNG or WEBP photo.'
      });
    }

    try {

      // 1. Authenticate and obtain Bearer Token.
      const token = await getAuthToken();

      const headers = {
        Authorization: `Bearer ${token}`
      };

      // 2. Start background-removal task.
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

      // 3. Upload image to assigned server.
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

      // 4. Process image.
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
                filename: req.file.originalname || 'passport-photo.png'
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

      // 5. Download processed image.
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
        throw new Error(
          'API returned ZIP instead of a single image.'
        );
      }

      // Return transparent image to browser.
      const imageBuffer = Buffer.from(
        await downloadRes.arrayBuffer()
      );

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');

      res.send(imageBuffer);

    } catch (error) {

      console.error(
        'Background removal error:',
        error.message
      );

      res.status(502).json({
        error: error.message || 'Background removal failed.'
      });

    }
  }
);

// Upload error handling.
app.use((err, _req, res, _next) => {
  res.status(400).json({
    error: err.message || 'Invalid upload.'
  });
});

// Start local server.
app.listen(PORT, () => {
  console.log(
    `Smart Passport Studio running at http://localhost:${PORT}`
  );
});
