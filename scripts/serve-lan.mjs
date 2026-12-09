/**
 * Zero-dependency HTTPS static server for opening MechLab from another device on the LAN
 * (e.g. a laptop with a webcam). Camera access (getUserMedia) only works in a secure context,
 * so plain http://<LAN-IP>:port would load the page but the gesture camera would stay off.
 *
 *   npm run build                 # produce ./dist first
 *   node scripts/serve-lan.mjs    # serves ./dist on https://0.0.0.0:8843  (PORT=xxxx to change)
 *
 * Plain http:// requests on the same port are redirected to https://, and every request is
 * logged to the console and ./serve-lan.log (handy to see whether another device gets through).
 *
 * On first run a self-signed certificate is generated into ./.cert (needs `openssl`; Git for
 * Windows ships one, which is found automatically). Browsers warn once about it: choose
 * "高级 → 继续访问" / "Advanced → Proceed".
 */
import https from 'node:https';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist');
const CERT_DIR = path.join(ROOT, '.cert');
const LOG_FILE = path.join(ROOT, 'serve-lan.log'); // ignored by *.log in .gitignore
const PORT = Number(process.env.PORT) || 8843;

function log(line) {
  const stamped = `${new Date().toLocaleTimeString('zh-CN', { hour12: false })}  ${line}`;
  console.log(stamped);
  fs.appendFile(LOG_FILE, `${stamped}\n`, () => {});
}

function clientIp(req) {
  return (req.socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
};

/** Real LAN IPv4 addresses (skips loopback and common virtual adapters) */
function lanAddresses() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    if (/vmware|virtualbox|vethernet|wsl|docker|tun|tap|sing-?box|clash|loopback/i.test(name)) continue;
    for (const a of addrs ?? []) {
      if (a.family === 'IPv4' && !a.internal) out.push(a.address);
    }
  }
  return out;
}

function findOpenssl() {
  const candidates = [];
  if (process.platform === 'win32') {
    try {
      const gitExe = execFileSync('where', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
      const gitRoot = path.resolve(path.dirname(gitExe), '..');
      // Prefer the native (mingw64) build: the MSYS one in usr/bin rewrites '/'-prefixed arguments
      candidates.push(
        path.join(gitRoot, 'mingw64', 'bin', 'openssl.exe'),
        path.join(gitRoot, 'usr', 'bin', 'openssl.exe')
      );
    } catch {
      // git not on PATH
    }
  }
  candidates.push('openssl');
  for (const c of candidates) {
    try {
      execFileSync(c, ['version'], { stdio: 'ignore' });
      return c;
    } catch {
      // try next
    }
  }
  return null;
}

function ensureCertificate() {
  const keyPath = path.join(CERT_DIR, 'key.pem');
  const certPath = path.join(CERT_DIR, 'cert.pem');
  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    const openssl = findOpenssl();
    if (!openssl) {
      throw new Error('需要 openssl 来生成自签名证书（安装 Git for Windows 即自带），或手动放入 .cert/key.pem 与 .cert/cert.pem');
    }
    fs.mkdirSync(CERT_DIR, { recursive: true });
    const san = ['DNS:localhost', 'IP:127.0.0.1', ...lanAddresses().map((ip) => `IP:${ip}`)].join(',');
    // Config file instead of -subj/-addext: avoids MSYS argument rewriting and old-openssl flag gaps
    const cnfPath = path.join(CERT_DIR, 'openssl.cnf');
    fs.writeFileSync(
      cnfPath,
      [
        '[req]',
        'distinguished_name = dn',
        'x509_extensions = v3',
        'prompt = no',
        '[dn]',
        'CN = MechLab LAN',
        '[v3]',
        `subjectAltName = ${san}`,
        'basicConstraints = critical, CA:FALSE',
        'keyUsage = critical, digitalSignature, keyEncipherment',
        'extendedKeyUsage = serverAuth',
        '',
      ].join('\n')
    );
    execFileSync(
      openssl,
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
        '-keyout', keyPath, '-out', certPath, '-config', cnfPath],
      { stdio: 'ignore', env: { ...process.env, MSYS_NO_PATHCONV: '1' } }
    );
    console.log(`已生成自签名证书：${certPath}`);
  }
  return { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) };
}

function cacheControl(rel, ext) {
  if (ext === '.html') return 'no-cache'; // always revalidate so a refresh picks up a new build
  if (rel.startsWith('/assets/')) return 'public, max-age=31536000, immutable'; // content-hashed
  return 'public, max-age=3600';
}

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error(`找不到 ${path.join(DIST, 'index.html')}，请先运行 npm run build`);
  process.exit(1);
}

/** POST /__perf: frame-rate / detection stats from the page when opened with ?perf=1 */
function receivePerf(req, res) {
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 8192) req.destroy();
  });
  req.on('end', () => {
    log(`${clientIp(req)}  PERF ${body.replace(/[\r\n]+/g, ' ')}`);
    res.writeHead(204).end();
  });
}

function serveStatic(req, res) {
  const done = (status) => log(`${clientIp(req)}  ${req.method} ${req.url} -> ${status}`);
  if (req.method === 'POST' && (req.url ?? '').split('?')[0] === '/__perf') {
    receivePerf(req, res);
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end();
    done(405);
    return;
  }
  let rel;
  try {
    rel = decodeURIComponent(new URL(req.url ?? '/', 'https://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    done(400);
    return;
  }
  if (rel.endsWith('/')) rel += 'index.html';
  const filePath = path.resolve(DIST, `.${rel}`);
  if (!filePath.startsWith(DIST + path.sep)) {
    res.writeHead(403).end();
    done(403);
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 Not Found');
      done(404);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] ?? 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cacheControl(rel, ext),
    });
    done(200);
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

const httpsServer = https.createServer(ensureCertificate(), serveStatic);
httpsServer.on('tlsClientError', () => {
  // e.g. the browser closed the connection while showing the certificate warning: not an error
});

// Typing "192.168.x.x:port" in a browser uses plain http://. Answer those with a redirect to
// https:// on the same port instead of an empty reply ("该网页无法正常运作 / ERR_EMPTY_RESPONSE").
const redirectServer = http.createServer((req, res) => {
  const host = req.headers.host ?? `localhost:${PORT}`;
  res.writeHead(302, { Location: `https://${host}${req.url ?? '/'}` }).end();
  log(`${clientIp(req)}  ${req.method} ${req.url} -> 302 (http -> https)`);
});

// One port, two protocols: a TLS connection always starts with a handshake record (byte 0x16)
const server = net.createServer((socket) => {
  socket.on('error', () => {});
  socket.once('data', (first) => {
    socket.pause();
    socket.unshift(first);
    (first[0] === 0x16 ? httpsServer : redirectServer).emit('connection', socket);
    process.nextTick(() => socket.resume());
  });
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，换一个：set PORT=8844 后再运行`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('MechLab 局域网 HTTPS 服务已启动（关闭此窗口即停止）');
  console.log(`  本机：      https://localhost:${PORT}/`);
  for (const ip of lanAddresses()) {
    console.log(`  其他设备：  https://${ip}:${PORT}/`);
  }
  console.log('首次打开会提示证书不受信任：点「高级」→「继续访问」，然后允许摄像头。');
  console.log(`访问记录同时写入 ${LOG_FILE}`);
  log(`server started on port ${PORT}`);
});
