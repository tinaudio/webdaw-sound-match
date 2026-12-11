// A stand-in for the origin that holds the studio's large files (public R2, or Hugging Face with its second hop):
// two listeners on 127.0.0.1. The file port serves <directory> as a stream with access-control-allow-origin: *; the
// hop port answers every path with a 302 to the file port, as a store that hands out a download address does.
// Pages takes only https targets in _redirects, so both speak TLS with a certificate made here for 127.0.0.1: the
// browser that checks against it is launched with --ignore-certificate-errors (model-cache.mjs).
// Every answer is one JSON line in <log>: port, path, status, bytes sent, the Origin and Cookie the browser sent.
//   node other-origin.mjs <directory> <file port> <hop port> <log>
import { createReadStream, appendFileSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join, normalize } from 'node:path';

const [directory, filePort, hopPort, log] = process.argv.slice(2);
if (!log) { console.error('usage: node other-origin.mjs <directory> <file port> <hop port> <log>'); process.exit(2); }
writeFileSync(log, '');
const line = (port, request, status, bytes) => appendFileSync(log, `${JSON.stringify({ port: Number(port), method: request.method, path: request.url, status, bytes, origin: request.headers.origin ?? null, cookie: request.headers.cookie ?? null })}\n`);
const made = mkdtempSync(join(tmpdir(), 'other-origin-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  '-keyout', join(made, 'key.pem'), '-out', join(made, 'cert.pem')], { stdio: 'ignore' });
const tls = { key: readFileSync(join(made, 'key.pem')), cert: readFileSync(join(made, 'cert.pem')) };
const cors = { 'access-control-allow-origin': '*' };

createServer(tls, (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, 'https://x').pathname));
  let size;
  try { size = statSync(join(directory, path)).size; } catch { response.writeHead(404, cors).end(); return line(filePort, request, 404, 0); }
  response.writeHead(200, { ...cors, 'content-type': 'application/octet-stream', 'content-length': size });
  if (request.method === 'HEAD') { response.end(); return line(filePort, request, 200, 0); }
  let sent = 0;
  createReadStream(join(directory, path)).on('data', (chunk) => { sent += chunk.length; }).pipe(response);
  response.on('close', () => line(filePort, request, 200, sent));
}).listen(Number(filePort), '127.0.0.1');

createServer(tls, (request, response) => {
  response.writeHead(302, { ...cors, location: `https://127.0.0.1:${filePort}${request.url}` }).end();
  line(hopPort, request, 302, 0);
}).listen(Number(hopPort), '127.0.0.1');
console.log(`files ${directory} on https://127.0.0.1:${filePort}, hop on https://127.0.0.1:${hopPort}`);
