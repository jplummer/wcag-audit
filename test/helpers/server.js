'use strict';

// A static server for the fixture pages, so capture tests never touch
// the network. Binds an ephemeral port on loopback.

const http = require('http');
const fs = require('fs');
const path = require('path');

const PAGES_DIR = path.join(__dirname, '..', 'fixtures', 'pages');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function startFixtureServer() {
  const server = http.createServer((req, res) => {
    const requested = decodeURIComponent(req.url.split('?')[0]);
    const filePath = path.join(PAGES_DIR, path.normalize(requested).replace(/^(\.\.[/\\])+/, ''));

    // Stay inside the fixture directory whatever the request says.
    if (!filePath.startsWith(PAGES_DIR)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
        .end('<!DOCTYPE html><html lang="en"><head><title>Not found</title></head><body><h1>404</h1></body></html>');
      return;
    }
    res.writeHead(200, { 'Content-Type': CONTENT_TYPES[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        origin: `http://127.0.0.1:${port}`,
        url: (page) => `http://127.0.0.1:${port}/${page}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

module.exports = { startFixtureServer };
