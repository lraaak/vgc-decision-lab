import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { calculateLiveTurn } from './live-turn.js';
import { runTeamPreviewRecommendation } from './team-preview-cli.js';

const PORT = parseInt(process.env.PORT || '3000', 10);
const PROJECT_ROOT = path.resolve(process.cwd());
const WEB_DIST_DIR = path.join(PROJECT_ROOT, 'web', 'dist');
const WEB_PUBLIC_DIR = path.join(PROJECT_ROOT, 'web', 'public');
const LOGS_DIR = path.join(PROJECT_ROOT, 'data', 'logs');
const LOCAL_TSX = path.join(PROJECT_ROOT, 'node_modules', '.bin', 'tsx');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function runTsxScript(scriptRelPath: string, args: string[], maxBuffer = 15 * 1024 * 1024): Promise<string> {
  const scriptAbs = path.join(PROJECT_ROOT, scriptRelPath);
  const cmd = fs.existsSync(LOCAL_TSX) ? LOCAL_TSX : 'npx';
  const fullArgs = fs.existsSync(LOCAL_TSX) ? [scriptAbs, ...args] : ['tsx', scriptAbs, ...args];

  return new Promise((resolve, reject) => {
    execFile(cmd, fullArgs, { cwd: PROJECT_ROOT, maxBuffer }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr || err.message || 'Script failed').trim()));
      else resolve(stdout);
    });
  });
}

function serveFile(res: http.ServerResponse, filePath: string): boolean {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(filePath).pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  const rawUrl = req.url || '/';
  const pathname = decodeURIComponent(rawUrl.split('?')[0]);

  try {
    // Health check for Render
    if (pathname === '/health') {
      return sendJson(res, 200, { ok: true, service: 'vgc-decision-lab' });
    }

    // Direct in-process Live Turn Solver (fast, NNUE stays warm in memory)
    if (pathname === '/api/live-turn') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const bodyStr = await readBody(req);
      const payload = bodyStr ? JSON.parse(bodyStr) : { p1Order: '1234', p2Order: '1234' };
      const result = await calculateLiveTurn(payload);
      return sendJson(res, 200, result);
    }

    // Direct in-process Neural 6v6 Team Preview (~15ms warm)
    if (pathname === '/api/team-preview') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      const bodyStr = await readBody(req);
      const payload = bodyStr && bodyStr.trim().startsWith('{') ? JSON.parse(bodyStr) : {};
      const result = await runTeamPreviewRecommendation(payload);
      return sendJson(res, 200, result);
    }

    // Pokepaste & Team Library Manager
    if (pathname === '/api/teams') {
      if (req.method === 'GET') {
        const out = await runTsxScript('engine/src/team-manager.ts', [JSON.stringify({ action: 'list' })]);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(out);
        return;
      }
      if (req.method === 'POST') {
        const bodyStr = await readBody(req);
        const out = await runTsxScript('engine/src/team-manager.ts', [bodyStr || JSON.stringify({ action: 'list' })]);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(out);
        return;
      }
      return sendJson(res, 405, { error: 'Method not allowed' });
    }

    // Re-simulate full 6v6 Lead Matrix & Match Replay
    if (pathname === '/api/simulate-leads') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
      await runTsxScript('engine/src/leads-cli.ts', ['data/teams/team1.txt', 'data/teams/team2.txt'], 25 * 1024 * 1024);
      const analysisPath = path.join(WEB_PUBLIC_DIR, 'leads_analysis.json');
      if (serveFile(res, analysisPath)) return;
      return sendJson(res, 500, { error: 'leads_analysis.json was not generated.' });
    }

    // Saved match logs
    if (pathname === '/api/logs') {
      const files = fs.existsSync(LOGS_DIR)
        ? fs.readdirSync(LOGS_DIR).filter(f => f.endsWith('.json'))
        : [];
      return sendJson(res, 200, files);
    }

    if (pathname.startsWith('/api/log/')) {
      const logName = path.basename(pathname.slice('/api/log/'.length) || 'match.json');
      if (serveFile(res, path.join(LOGS_DIR, logName))) return;
      return sendJson(res, 404, { error: 'Log not found' });
    }

    // Dynamic JSON snapshots (check web/public first so uploads/simulations reflect immediately!)
    if (pathname === '/teams_data.json' || pathname === '/leads_analysis.json' || pathname === '/match.json') {
      const fname = pathname.slice(1);
      if (serveFile(res, path.join(WEB_PUBLIC_DIR, fname))) return;
      if (serveFile(res, path.join(WEB_DIST_DIR, fname))) return;
      return sendJson(res, 404, { error: `${fname} not found` });
    }

    // Static Vite build assets + SPA fallback
    const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    const distCandidate = path.join(WEB_DIST_DIR, safeRel === '/' ? 'index.html' : safeRel);
    if (serveFile(res, distCandidate)) return;

    // Fallback to index.html for client-side routes
    if (serveFile(res, path.join(WEB_DIST_DIR, 'index.html'))) return;

    sendJson(res, 404, { error: 'Frontend build not found. Run `npm run build` first.' });
  } catch (err: any) {
    console.error(`[Server Error] ${req.method} ${pathname}:`, err?.message || err);
    sendJson(res, 500, { error: err?.message || 'Internal server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 VGC Decision Lab server running on http://0.0.0.0:${PORT}`);
});
