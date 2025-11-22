const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const publicDir = path.join(__dirname, 'public');
const PORT = process.env.PORT || 3000;

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function serveStatic(req, res) {
  const urlPath = req.url.split('?')[0];
  const filePath = urlPath === '/' ? path.join(publicDir, 'index.html') : path.join(publicDir, urlPath);
  const resolved = path.resolve(filePath);

  if (!resolved.startsWith(publicDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const type = contentTypes[ext] || 'text/plain; charset=utf-8';
    res.writeHead(200, { 'Content-Type': type });
    res.end(data);
  });
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('Request too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error('Invalid JSON'));
      }
    });
  });
}

function buildEnv(payload) {
  const env = { ...process.env };
  if (payload.url) env.YT_URL = payload.url;
  if (payload.seconds) env.SNAPSHOT_SECONDS = payload.seconds;
  if (payload.outputDir) env.SNAPSHOT_OUTPUT_DIR = payload.outputDir;

  const toNumber = (value) => (value === undefined || value === null || value === '' ? undefined : Number(value));

  if (payload.cropEnabled !== undefined) env.CROP_ENABLED = payload.cropEnabled ? '1' : '0';
  const cx = toNumber(payload.cropX);
  const cy = toNumber(payload.cropY);
  const cw = toNumber(payload.cropWidth);
  const ch = toNumber(payload.cropHeight);
  if (Number.isFinite(cx)) env.CROP_X = String(cx);
  if (Number.isFinite(cy)) env.CROP_Y = String(cy);
  if (Number.isFinite(cw)) env.CROP_WIDTH = String(cw);
  if (Number.isFinite(ch)) env.CROP_HEIGHT = String(ch);

  return env;
}

function handleCapture(req, res) {
  parseBody(req)
    .then((payload) => {
      const env = buildEnv(payload);
      const child = spawn('node', ['scripts/capture-shorts.js'], { env });
      child.on('error', (error) => {
        if (res.writableEnded) return;
        sendJson(res, 500, { ok: false, error: error.message });
      });

      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });

      child.on('close', (code) => {
        if (res.writableEnded) return;
        sendJson(res, 200, {
          ok: code === 0,
          code,
          stdout,
          stderr,
        });
      });
    })
    .catch((error) => sendJson(res, 400, { ok: false, error: error.message }));
}

const server = http.createServer((req, res) => {
  if (req.method === 'POST' && req.url.startsWith('/capture')) {
    handleCapture(req, res);
    return;
  }
  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`Capture UI running at http://localhost:${PORT}`);
});
