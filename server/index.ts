// One process: Socket.IO sessions plus, in production, the built client from dist/.
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { Server } from 'socket.io';
import { clubAuth } from './club.ts';
import { createClubSso } from './club-sso.js';
import { attach, originAllowed } from './sessions.ts';

const PORT = Number(process.env.PORT ?? 4521);
if (!Number.isInteger(PORT) || PORT <= 0) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}
const PROD = process.env.NODE_ENV === 'production';
// A whole party shares one network, so the per-address socket ceiling sits well above a full game.
const PER_IP = Number(process.env.SOCKETS_PER_IP ?? 60);
if (!Number.isInteger(PER_IP) || PER_IP < 1) {
  console.error(`Invalid SOCKETS_PER_IP: ${process.env.SOCKETS_PER_IP}`);
  process.exit(1);
}
const STORE = process.env.SESSION_STORE ?? join(import.meta.dirname, '..', 'data', 'sessions.db');
mkdirSync(dirname(STORE), { recursive: true });
const DIST = join(import.meta.dirname, '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
};

// PUBLIC_URL defaults to the Vite dev origin, which proxies /auth/club here.
const club = clubAuth(createClubSso({ client: 'tint', publicUrl: process.env.PUBLIC_URL ?? 'http://localhost:5199', clubUrl: process.env.CLUB_URL }));

const http = createServer(async (req, res) => {
  if (await club(req, res)) return;
  if (!PROD) {
    res.writeHead(404).end('Run the client with `npm run dev:web`.');
    return;
  }
  const headers = {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; script-src 'self' blob:; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), payment=()',
  };
  try {
    // decodeURIComponent throws on a malformed escape; inside this try it falls back instead of crashing.
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0])).replace(/^(\.\.[/\\])+/, '');
    const file = join(DIST, path === '/' ? 'index.html' : path);
    if (file !== DIST && !file.startsWith(DIST + sep)) throw new Error('outside dist');
    const body = await readFile(file);
    const cache = path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    res.writeHead(200, { ...headers, 'cache-control': cache, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
  } catch {
    // A missing file stays a 404: a stale hashed bundle must not come back as HTML.
    if (extname((req.url ?? '/').split('?')[0])) {
      res.writeHead(404, { ...headers, 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    // SPA fallback so a refreshed /tv/CODE or /j/CODE link still loads the app.
    const index = await readFile(join(DIST, 'index.html')).catch(() => null);
    if (index) res.writeHead(200, { ...headers, 'cache-control': 'no-cache', 'content-type': TYPES['.html'] }).end(index);
    else res.writeHead(503).end('Build the client first: npm run build');
  }
});

// Every message is a few hundred bytes.
const io = new Server(http, { maxHttpBufferSize: 16 * 1024, serveClient: false, allowRequest: (req, cb) => cb(null, originAllowed(req.headers)) });
const app = attach(io, { store: STORE, perIp: PER_IP });
http.listen(PORT, () => console.log(`tint server on :${PORT}`));
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { app.close(); process.exit(0); });
