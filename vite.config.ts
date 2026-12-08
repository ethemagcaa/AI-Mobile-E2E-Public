import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import { spawn } from 'child_process';

let activeChild = null;
const eventListeners = new Set();

function e2eBridgePlugin() {
  return {
    name: 'e2e-bridge-plugin',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url || '';

        if (url.startsWith('/api/e2e/start') && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => (body += chunk));
          req.on('end', () => {
            try {
              const payload = JSON.parse(body);
              const sessionId = payload.sessionId || `session_${Date.now()}`;
              const genDir = path.resolve(process.cwd(), 'tests', '.generated');
              if (!fs.existsSync(genDir)) {
                fs.mkdirSync(genDir, { recursive: true });
              }

              const suitePath = path.join(genDir, `session_${sessionId}_run.e2e.ts`);
              fs.writeFileSync(suitePath, payload.suiteCode, 'utf8');

              if (activeChild) {
                try {
                  activeChild.kill();
                } catch {}
                activeChild = null;
              }

              const bridgeScript = path.resolve(process.cwd(), 'scripts', 'run_e2e_bridge.mjs');
              const nodeExe = process.env.NODE_EXE || process.execPath || 'node';
              const cmd = fs.existsSync(nodeExe) ? nodeExe : 'node';

              const args = [bridgeScript, '--file', suitePath];
              if (payload.targetPackage) {
                args.push('--pkg', payload.targetPackage);
              }

              const env = { ...process.env };
              if (fs.existsSync(nodeExe)) {
                const nodeDir = path.dirname(nodeExe);
                env.PATH = `${nodeDir};${env.PATH || ''}`;
              }

              activeChild = spawn(cmd, args, { cwd: process.cwd(), env });

              const broadcast = (data) => {
                for (const clientRes of eventListeners) {
                  try {
                    clientRes.write(`data: ${JSON.stringify(data)}\n\n`);
                  } catch {}
                }
              };

              activeChild.stdout.on('data', (chunk) => {
                const lines = chunk.toString().split('\n');
                for (const line of lines) {
                  const trimmed = line.trim();
                  if (trimmed) broadcast(trimmed);
                }
              });

              activeChild.stderr.on('data', (chunk) => {
                const lines = chunk.toString().split('\n');
                for (const line of lines) {
                  const trimmed = line.trim();
                  if (trimmed) {
                    broadcast(JSON.stringify({ type: 'e2e_stderr', message: trimmed }));
                  }
                }
              });

              activeChild.on('close', (code) => {
                broadcast(JSON.stringify({ type: 'e2e_session_finished', exit_code: code }));
                activeChild = null;
                try {
                  if (fs.existsSync(suitePath)) fs.unlinkSync(suitePath);
                } catch {}
              });

              res.writeHead(200, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ status: 'started', sessionId }));
            } catch (err) {
              res.writeHead(500, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: err.message }));
            }
          });
          return;
        }

        if (url.startsWith('/api/e2e/events')) {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          });
          res.write(':\n\n');
          eventListeners.add(res);

          req.on('close', () => {
            eventListeners.delete(res);
          });
          return;
        }

        if (url.startsWith('/api/e2e/stop') && req.method === 'POST') {
          if (activeChild) {
            try {
              activeChild.kill();
            } catch {}
            activeChild = null;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'stopped' }));
          return;
        }

        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), e2eBridgePlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/tests/.generated/**'],
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
