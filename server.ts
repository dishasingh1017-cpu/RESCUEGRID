import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { createServer as createViteServer } from 'vite';

function getListenPort(): number {
  const idx = process.argv.indexOf('--port');
  if (idx !== -1 && process.argv[idx + 1]) {
    const parsed = Number(process.argv[idx + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return Number(
    process.env.PORT || process.env.RESCUEGRID_FRONTEND_PORT || process.env.DEFAULT_APP_PORT || 3000,
  );
}

const PORT = getListenPort();
const BACKEND_PORT = Number(process.env.RESCUEGRID_BACKEND_PORT || 8010);
const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;
const ROOT_DIR = process.cwd();

function isPortListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => {
      resolve(false);
    });
  });
}

async function waitForBackend(timeoutMs = 30000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isPortListening(BACKEND_PORT)) {
      return;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`FastAPI backend did not start on port ${BACKEND_PORT} within ${timeoutMs}ms`);
}

let backendProc: ChildProcess | null = null;

function buildBackendEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const baseUrl = (env.NEXUS_BASE_URL || 'https://nexusapi.navigatelabs.ai').toLowerCase();
  const isGeminiDirect = baseUrl.includes('generativelanguage.googleapis.com');
  if (isGeminiDirect) {
    return env;
  }

  const fallbackIfBroken: Record<string, string> = {
    NEXUS_MODEL_VISION: 'gemma-4-e2b',
    NEXUS_MODEL_STT: 'whisper-1',
    NEXUS_MODEL_NORMALIZE: 'claude-haiku-5-5',
    NEXUS_MODEL_EMBEDDINGS: 'text-embedding-3-small',
    NEXUS_MODEL_DUPLICATE: 'gemma-4-e2b',
    NEXUS_MODEL_DISPATCH: 'claude-haiku-5-5',
    NEXUS_MODEL_SUMMARY: 'claude-haiku-5-5',
    NEXUS_MODEL_TTS: 'polly-standard',
  };

  const unavailableOnNexus = new Set([
    'gemini-4-hydrogen',
    'gemini-3.5-transcribe',
    'gemini-embedding-2',
    'gemini-3.8-flash-lite-tts',
    'gemini-3.1-flash-lite',
    'gemini-3.1-flash-lite-image',
  ]);

  for (const [key, workingModel] of Object.entries(fallbackIfBroken)) {
    const current = (env[key] || '').trim();
    if (!current || unavailableOnNexus.has(current)) {
      env[key] = workingModel;
    }
  }
  // Keep distinct probed Nexus chat models consolidated to avoid exceeding Nexus's 6-req/min startup probe limit
  if (env.NEXUS_MODEL_SUMMARY === 'nova-micro') {
    env.NEXUS_MODEL_SUMMARY = 'claude-haiku-5-5';
  }
  return env;
}

async function ensureBackendRunning(): Promise<void> {
  const alreadyUp = await isPortListening(BACKEND_PORT);
  if (alreadyUp) {
    return;
  }
  backendProc = spawn(
    'python3',
    ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', String(BACKEND_PORT)],
    {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      env: buildBackendEnv(),
    },
  );
  backendProc.on('exit', (code) => {
    if (code !== null && code !== 0) {
      console.error(`[RescueGrid] FastAPI backend exited with code ${code}`);
    }
  });
  await waitForBackend();
}

async function startServer() {
  await ensureBackendRunning();

  const app = express();

  // Proxy /api and /media directly to FastAPI preserving full paths
  app.use(
    createProxyMiddleware({
      pathFilter: ['/api', '/media'],
      target: BACKEND_URL,
      changeOrigin: true,
    }),
  );

  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve(ROOT_DIR, 'dist/index.html'));

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[RescueGrid] Server listening on http://0.0.0.0:${PORT} (proxying /api -> ${BACKEND_URL})`);
  });
}

function cleanup() {
  if (backendProc && !backendProc.killed) {
    backendProc.kill('SIGTERM');
  }
  process.exit(0);
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

startServer().catch((err) => {
  console.error('[RescueGrid] Failed to start server:', err);
  if (backendProc && !backendProc.killed) {
    backendProc.kill('SIGTERM');
  }
  process.exit(1);
});
