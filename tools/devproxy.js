// Test-only: node tools/devproxy.js "$PWD/site" then open http://localhost:8790. Serves the site copy and forwards /api/* to the public FPL API (read-only GETs), like the Worker.
const http = require('http'), fs = require('fs'), path = require('path'), { execFile } = require('child_process');
const root = path.resolve(process.argv[2] || path.join(__dirname, '..', 'site')), types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };
http.createServer((q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/api/')) {
    execFile('curl', ['-s', '-f', '-A', 'Mozilla/5.0', 'https://fantasy.premierleague.com' + u.pathname], { maxBuffer: 64 << 20, encoding: 'buffer' }, (e, out) => {
      r.writeHead(e ? 502 : 200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }); r.end(e ? '{}' : out); });
    return;
  }
  const f = path.join(root, u.pathname === '/' ? 'index.html' : path.normalize(u.pathname));
  if (!f.startsWith(root) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
}).listen(8790);
