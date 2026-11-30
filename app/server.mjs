// Zero-dependency demo shop used as the system under test.
// Planted bugs are switched on with BUG=<id>[,<id>] or BUG=all (see app/bugs.md).
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('./public/', import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const ALL_BUGS = ['total-rounding', 'checkout-renamed', 'slow-products', 'zip-validation'];
const raw = (process.env.BUG ?? '').trim();
const BUGS = raw === 'all' ? ALL_BUGS : raw.split(',').map((s) => s.trim()).filter(Boolean);

// Served flags are opaque codes, so an agent reading /api/config or /app.js sees *that* something is
// switched, not *what* or whether it is a defect. That keeps the evals honest. The mapping is in app/bugs.md.
const code = (name) => createHash('sha256').update(`qa-agent-pipeline:${name}`).digest('hex').slice(0, 6);

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (url.pathname === '/api/config') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ flags: BUGS.map(code) }));
  }
  const rel = url.pathname === '/' ? 'index.html' : normalize(url.pathname).replace(/^([/\\])+/, '');
  if (rel.includes('..')) { res.writeHead(400); return res.end(); }
  try {
    const body = await readFile(join(ROOT, rel));
    res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(PORT, () => console.log(`demo shop on http://localhost:${PORT} flags=${BUGS.length}`));
