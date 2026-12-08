import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'serve-match-logs',
      configureServer(server) {
        server.middlewares.use('/api/logs', (req, res) => {
          const logsDir = path.resolve(__dirname, '../data/logs');
          if (!fs.existsSync(logsDir)) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify([]));
            return;
          }
          const files = fs.readdirSync(logsDir).filter(f => f.endsWith('.json'));
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(files));
        });

        server.middlewares.use('/api/log/', (req, res) => {
          const logName = decodeURIComponent(req.url?.replace(/^\//, '') || 'match.json');
          const filePath = path.resolve(__dirname, '../data/logs', logName);
          if (fs.existsSync(filePath)) {
            res.setHeader('Content-Type', 'application/json');
            fs.createReadStream(filePath).pipe(res);
          } else {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'Log not found' }));
          }
        });

        server.middlewares.use('/api/teams', (req, res) => {
          const projectRoot = path.resolve(__dirname, '..');
          const scriptPath = path.resolve(projectRoot, 'engine/src/team-manager.ts');
          const localTsx = path.resolve(projectRoot, 'node_modules/.bin/tsx');
          const cmd = fs.existsSync(localTsx) ? localTsx : 'npx';

          const runManager = (payloadStr: string) => {
            const args = fs.existsSync(localTsx) ? [scriptPath, payloadStr] : ['tsx', scriptPath, payloadStr];
            execFile(
              cmd,
              args,
              { cwd: projectRoot, maxBuffer: 10 * 1024 * 1024 },
              (err, stdout, stderr) => {
                if (err) {
                  res.statusCode = 400;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ error: (stderr || err.message || '').trim() }));
                  return;
                }
                res.setHeader('Content-Type', 'application/json');
                res.end(stdout);
              }
            );
          };

          if (req.method === 'GET') {
            runManager(JSON.stringify({ action: 'list' }));
          } else if (req.method === 'POST') {
            let body = '';
            req.on('data', chunk => {
              body += chunk;
            });
            req.on('end', () => {
              runManager(body || JSON.stringify({ action: 'list' }));
            });
          } else {
            res.statusCode = 405;
            res.end();
          }
        });

        server.middlewares.use('/api/simulate-leads', (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end();
            return;
          }
          const projectRoot = path.resolve(__dirname, '..');
          const scriptPath = path.resolve(projectRoot, 'engine/src/leads-cli.ts');
          const localTsx = path.resolve(projectRoot, 'node_modules/.bin/tsx');
          const cmd = fs.existsSync(localTsx) ? localTsx : 'npx';
          const args = fs.existsSync(localTsx)
            ? [scriptPath, 'data/teams/team1.txt', 'data/teams/team2.txt']
            : ['tsx', scriptPath, 'data/teams/team1.txt', 'data/teams/team2.txt'];

          execFile(
            cmd,
            args,
            { cwd: projectRoot, maxBuffer: 25 * 1024 * 1024 },
            (err, _stdout, stderr) => {
              if (err) {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: (stderr || err.message || '').trim() }));
                return;
              }
              const analysisPath = path.resolve(projectRoot, 'web/public/leads_analysis.json');
              if (fs.existsSync(analysisPath)) {
                res.setHeader('Content-Type', 'application/json');
                fs.createReadStream(analysisPath).pipe(res);
              } else {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: 'leads_analysis.json was not generated.' }));
              }
            }
          );
        });

        server.middlewares.use('/api/team-preview', (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end();
            return;
          }
          let body = '';
          req.on('data', chunk => {
            body += chunk;
          });
          req.on('end', () => {
            const projectRoot = path.resolve(__dirname, '..');
            const scriptPath = path.resolve(projectRoot, 'engine/src/team-preview-cli.ts');
            const localTsx = path.resolve(projectRoot, 'node_modules/.bin/tsx');
            const cmd = fs.existsSync(localTsx) ? localTsx : 'npx';
            const payload = body && body.trim().startsWith('{') ? body : '{}';
            const args = fs.existsSync(localTsx) ? [scriptPath, payload] : ['tsx', scriptPath, payload];

            execFile(
              cmd,
              args,
              { cwd: projectRoot, maxBuffer: 10 * 1024 * 1024 },
              (err, stdout, stderr) => {
                if (err) {
                  res.statusCode = 500;
                  res.setHeader('Content-Type', 'application/json');
                  res.end(JSON.stringify({ error: (stderr || err.message || '').trim() }));
                  return;
                }
                res.setHeader('Content-Type', 'application/json');
                res.end(stdout);
              }
            );
          });
        });

        server.middlewares.use('/api/live-turn', (req, res) => {
          if (req.method === 'POST') {
            let body = '';
            req.on('data', chunk => {
              body += chunk;
            });
            req.on('end', () => {
              try {
                const projectRoot = path.resolve(__dirname, '..');
                const scriptPath = path.resolve(projectRoot, 'engine/src/live-turn.ts');
                const localTsx = path.resolve(projectRoot, 'node_modules/.bin/tsx');
                const cmd = fs.existsSync(localTsx) ? localTsx : 'npx';
                const args = fs.existsSync(localTsx) ? [scriptPath, body] : ['tsx', scriptPath, body];

                execFile(
                  cmd,
                  args,
                  { cwd: projectRoot, maxBuffer: 10 * 1024 * 1024 },
                  (err, stdout, stderr) => {
                    if (err) {
                      res.statusCode = 500;
                      res.setHeader('Content-Type', 'application/json');
                      res.end(JSON.stringify({ error: stderr || err.message }));
                      return;
                    }
                    res.setHeader('Content-Type', 'application/json');
                    res.end(stdout);
                  }
                );
              } catch (err: any) {
                res.statusCode = 400;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ error: err.message }));
              }
            });
          } else {
            res.statusCode = 405;
            res.end();
          }
        });
      }
    }
  ],
  server: {
    port: 3000
  }
});
