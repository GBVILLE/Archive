'use strict';
// Servidor WebDAV local (127.0.0.1) que expõe o índice + Telegram como sistema de arquivos.
// O rclone (com WinFsp) monta este servidor como letra de unidade no Windows.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { norm, parentOf, baseOf, tagParte: tagMsg } = require('./index-store');

const PART_SIZE = 1900 * 1024 * 1024; // abaixo do limite de 2 GB por arquivo do Telegram
const FAKE_TOTAL = 1024 ** 5; // 1 PB: o Windows mostra a unidade como "infinita"

const esc = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
const hrefOf = (p, isDir) => {
  const enc = p.split('/').map((s) => encodeURIComponent(s)).join('/');
  return isDir && !enc.endsWith('/') ? enc + '/' : enc;
};

const MIME = { '.txt': 'text/plain', '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.mp3': 'audio/mpeg', '.pdf': 'application/pdf', '.zip': 'application/zip' };

const tagParte = (x) => (x.chat ? `${x.chat.type[0]}${x.chat.id || ''}.${x.msgId}` : x.msgId);

class DriveServer {
  /**
   * @param {object} o
   * @param {import('./index-store').IndexStore} o.index
   * @param {object} o.storage  backend com uploadFile/readRange/deleteMessages
   * @param {string} o.tmpDir   pasta para receber arquivos antes de enviar
   * @param {string} [o.token]  token Bearer exigido (rclone envia)
   */
  constructor({ index, storage, tmpDir, token, log, onActivity, ganchos }) {
    this.index = index;
    this.ganchos = ganchos || {}; // canalPara, aoCriarPasta, aoMover, antesDeApagar (pastas = canais)
    this.storage = storage;
    this.tmpDir = tmpDir;
    this.token = token || null;
    this.log = log || (() => {});
    this.onActivity = onActivity || (() => {});
    this.server = null;
    this.port = 0;
    this.active = new Map(); // id -> {type, name, done, total}
    this._leiturasAtivas = 0;
    this.maxLeituras = 8;
    fs.mkdirSync(tmpDir, { recursive: true });
  }

  setTmpDir(dir) { try { fs.mkdirSync(dir, { recursive: true }); } catch {} this.tmpDir = dir; }

  listen(port = 0) {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this._handle(req, res).catch((e) => this._fail(res, e)));
      this.server.requestTimeout = 0;
      this.server.headersTimeout = 60000;
      this.server.keepAliveTimeout = 30000;
      this.server.on('error', reject);
      this.server.listen(port, '127.0.0.1', () => { this.port = this.server.address().port; resolve(this.port); });
    });
  }

  close() { return new Promise((r) => (this.server ? this.server.close(() => r()) : r())); }

  _fail(res, e) {
    const map = { ENOENT: 404, EEXIST: 412, EISDIR: 405, ENOTDIR: 409, EPERM: 403, EINVAL: 400 };
    const code = map[e.code] || 500;
    if (code === 500) this.log('Erro:', e.stack || e.message);
    if (!res.headersSent) { res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8' }); }
    res.end(String(e.message || e));
  }

  _track(type, name, total) {
    const id = crypto.randomBytes(4).toString('hex');
    const t = { id, type, name, done: 0, total, started: Date.now() };
    this.active.set(id, t);
    this.onActivity();
    return t;
  }
  _untrack(t) { this.active.delete(t.id); this.onActivity(); }

  _pathOf(req) {
    const u = new URL(req.url, 'http://x');
    let p;
    try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
    return norm(p);
  }

  async _handle(req, res) {
    if (this.token) {
      const auth = req.headers.authorization || '';
      if (auth !== `Bearer ${this.token}`) { res.writeHead(401, { 'WWW-Authenticate': 'Bearer' }); return res.end(); }
    }
    const p = this._pathOf(req);
    res.setHeader('DAV', '1,2');
    res.setHeader('MS-Author-Via', 'DAV');
    switch (req.method) {
      case 'OPTIONS':
        res.writeHead(200, { Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, MOVE, COPY, LOCK, UNLOCK' });
        return res.end();
      case 'PROPFIND': return this._propfind(req, res, p);
      case 'PROPPATCH': return this._proppatch(req, res, p);
      case 'GET': case 'HEAD': return this._get(req, res, p);
      case 'PUT': return this._put(req, res, p);
      case 'DELETE': return this._delete(req, res, p);
      case 'MKCOL': return this._mkcol(req, res, p);
      case 'MOVE': case 'COPY': return this._moveCopy(req, res, p);
      case 'LOCK': return this._lock(req, res, p);
      case 'UNLOCK': res.writeHead(204); return res.end();
      default: res.writeHead(405); return res.end();
    }
  }

  async _acquireReadSlot(signal) {
    while (this._leiturasAtivas >= this.maxLeituras) {
      if (signal.cancelled) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
    if (signal.cancelled) return false;
    this._leiturasAtivas += 1;
    return true;
  }
  _releaseReadSlot() { this._leiturasAtivas = Math.max(0, this._leiturasAtivas - 1); }

  _readBody(req) {
    return new Promise((resolve) => { const ch = []; req.on('data', (c) => ch.push(c)); req.on('end', () => resolve(Buffer.concat(ch).toString('utf8'))); });
  }

  _propXml(node) {
    const isDir = node.type === 'dir';
    const mtime = new Date(node.mtime || Date.now()).toUTCString();
    const ctime = new Date(node.ctime || node.mtime || Date.now()).toISOString();
    const name = node.path === '/' ? 'GBVILLE | Archive 📂' : baseOf(node.path);
    let props = `<D:displayname>${esc(name)}</D:displayname><D:getlastmodified>${mtime}</D:getlastmodified><D:creationdate>${ctime}</D:creationdate>`;
    if (isDir) {
      props += '<D:resourcetype><D:collection/></D:resourcetype>';
      if (node.path === '/') {
        const used = this.index.stats().bytes;
        props += `<D:quota-used-bytes>${used}</D:quota-used-bytes><D:quota-available-bytes>${FAKE_TOTAL - used}</D:quota-available-bytes>`;
      }
    } else {
      const ext = path.extname(node.path).toLowerCase();
      props += `<D:resourcetype/><D:getcontentlength>${node.size || 0}</D:getcontentlength><D:getcontenttype>${MIME[ext] || 'application/octet-stream'}</D:getcontenttype><D:getetag>"${(node.parts || []).map(tagParte).join('-')}-${node.size}"</D:getetag>`;
    }
    props += '<D:supportedlock><D:lockentry><D:lockscope><D:exclusive/></D:lockscope><D:locktype><D:write/></D:locktype></D:lockentry></D:supportedlock>';
    return `<D:response><D:href>${esc(hrefOf(node.path, isDir))}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
  }

  async _propfind(req, res, p) {
    await this._readBody(req);
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    const depth = req.headers.depth === '0' ? 0 : 1;
    let xml = '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">';
    xml += this._propXml(node);
    if (depth > 0 && node.type === 'dir') {
      const filhos = this.index.list(p).filter((c) => baseOf(c.path).toLowerCase() !== 'desktop.ini');
      for (const c of filhos) xml += this._propXml(c);
      if (this.ganchos.aoListar) { try { this.ganchos.aoListar(filhos.filter((c) => c.type === 'file')); } catch {} }
    }
    xml += '</D:multistatus>';
    res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(xml);
  }

  async _proppatch(req, res, p) {
    const body = await this._readBody(req);
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    // Aceita (e ignora) propriedades do Windows, respondendo OK para cada uma
    const names = [...body.matchAll(/<(?:[\w-]+:)?(Win32\w+|getlastmodified|[\w-]+)\s*(?:xmlns[^>]*)?>/g)].map((m) => m[1]).filter((n) => !['propertyupdate', 'set', 'prop', 'remove'].includes(n));
    const props = [...new Set(names)].map((n) => `<Z:${n} xmlns:Z="urn:schemas-microsoft-com:"/>`).join('');
    res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
    res.end(`<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:"><D:response><D:href>${esc(hrefOf(node.path, node.type === 'dir'))}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`);
  }

  async _get(req, res, p) {
    const node = this.index.get(p);
    if (!node) { res.writeHead(404); return res.end(); }
    if (node.type === 'dir') {
      const items = this.index.list(p).map((c) => `<li><a href="${esc(hrefOf(c.path, c.type === 'dir'))}">${esc(baseOf(c.path))}${c.type === 'dir' ? '/' : ''}</a></li>`).join('');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(req.method === 'HEAD' ? '' : `<!doctype html><meta charset="utf-8"><h3>${esc(node.path)}</h3><ul>${items}</ul>`);
    }
    const size = node.size || 0;
    let start = 0, end = size - 1, status = 200;
    const range = req.headers.range;
    if (range && size > 0) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        if (m[1] === '') { start = Math.max(size - Number(m[2]), 0); }
        else { start = Number(m[1]); if (m[2] !== '') end = Math.min(Number(m[2]), size - 1); }
        if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        status = 206;
      }
    }
    const ext = path.extname(node.path).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': size === 0 ? 0 : end - start + 1,
      'Accept-Ranges': 'bytes',
      'Last-Modified': new Date(node.mtime).toUTCString(),
      ETag: `"${(node.parts || []).map(tagParte).join('-')}-${size}"`,
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || size === 0) return res.end();

    const t = this._track('baixando', baseOf(node.path), end - start + 1);
    const cancel = { cancelled: false };
    let aborted = false;
    res.on('close', () => { aborted = true; cancel.cancelled = true; });
    let slotAberto = false;
    try {
      slotAberto = await this._acquireReadSlot(cancel);
      if (!slotAberto) return res.destroy();
      let partStart = 0;
      for (const part of node.parts) {
        const partEnd = partStart + part.size - 1;
        if (partEnd >= start && partStart <= end) {
          const s = Math.max(start, partStart) - partStart;
          const e = Math.min(end, partEnd) - partStart;
          for await (const buf of this.storage.readRange(part, s, e)) {
            if (aborted) break;
            t.done += buf.length;
            if (Date.now() - (t.aviso || 0) > 1000) { t.aviso = Date.now(); this.onActivity(); }
            if (!res.write(buf)) await new Promise((r) => { res.once('drain', r); res.once('close', r); });
          }
        }
        if (aborted) break;
        partStart += part.size;
      }
      res.end();
    } catch (e) {
      this.log('Falha ao ler', node.path, e.message);
      res.destroy(e);
    } finally { if (slotAberto) this._releaseReadSlot(); this._untrack(t); }
  }

  async _put(req, res, p) {
    if (p === '/') { res.writeHead(405); return res.end(); }
    const parent = this.index.get(parentOf(p));
    if (!parent || parent.type !== 'dir') { await this._readBody(req); res.writeHead(409); return res.end('Pasta pai não existe'); }
    const existing = this.index.get(p);
    if (existing && existing.type === 'dir') { await this._readBody(req); res.writeHead(405); return res.end(); }

    // 1) recebe o conteúdo em arquivos temporários, já dividido em partes < 2 GB
    const id = crypto.randomBytes(6).toString('hex');
    const files = [];
    let total = 0, cur = null, curSize = 0;
    const ends = [];
    const openPart = () => { const f = path.join(this.tmpDir, `${id}.${files.length}.part`); files.push(f); cur = fs.createWriteStream(f); curSize = 0; };
    const closePart = () => Promise.all([...ends, new Promise((r) => { if (!cur) return r(); cur.end(r); cur = null; })]);
    const tRecv = this._track('recebendo', baseOf(p), Number(req.headers['content-length']) || 0);
    try {
      await new Promise((resolve, reject) => {
        req.on('error', reject);
        req.on('aborted', () => reject(new Error('Envio cancelado')));
        req.on('data', (chunk) => {
          let off = 0;
          while (off < chunk.length) {
            if (!cur) openPart();
            const take = Math.min(chunk.length - off, PART_SIZE - curSize);
            const slice = chunk.subarray(off, off + take);
            if (!cur.write(slice)) { req.pause(); cur.once('drain', () => req.resume()); }
            curSize += take; total += take; off += take; tRecv.done = total;
            if (curSize >= PART_SIZE) { const w = cur; cur = null; ends.push(new Promise((r) => w.end(r))); }
          }
        });
        req.on('end', resolve);
      });
      await closePart();
    } catch (e) {
      await closePart();
      files.forEach((f) => fs.rm(f, { force: true }, () => {}));
      this._untrack(tRecv);
      throw e;
    }
    this._untrack(tRecv);

    // 2) envia as partes para o canal
    const name = baseOf(p);
    const parts = [];
    const tUp = this._track('enviando', name, total);
    let ref = null;
    try {
      ref = this.ganchos.canalPara ? await this.ganchos.canalPara(p) : null;
      // partes de ~1,9 GB sobem em PARALELO (3 de cada vez): a maior espera é o upload de cada parte;
      // uma por vez transforma multi-GB em fila de horas. Ordem do índice preservada (partes[i]).
      const PARALELO = Math.max(1, Number(process.env.GB_UPLOAD_PARALELO) || 3);
      const partes = files.map((f, i) => ({ f, i, st: fs.statSync(f) })).filter((x) => x.st.size > 0);
      const progresso = new Array(files.length).fill(0);
      const atualizar = () => { tUp.done = Math.min(total, progresso.reduce((a, b) => a + b, 0)); };
      let falha = null;
      let cursor = 0;
      const trabalhador = async () => {
        while (true) {
          if (falha) return;
          const idx = cursor; cursor += 1;
          if (idx >= partes.length) return;
          const { f, i, st } = partes[idx];
          const partName = files.length > 1 ? `${name}.parte${String(i + 1).padStart(3, '0')}` : name;
          const caption = `📁 ${p}${files.length > 1 ? ` (parte ${i + 1}/${files.length})` : ''}`;
          try {
            const r = await this.storage.uploadFile(f, partName, caption, (frac) => { progresso[i] = Math.round(Number(frac) * st.size); atualizar(); }, ref);
            progresso[i] = st.size;
            atualizar();
            parts[i] = ref ? { msgId: r.msgId, size: st.size, chat: ref, dono: true } : { msgId: r.msgId, size: st.size };
          } catch (e) {
            if (!falha) falha = e;
          }
        }
      };
      const trilhas = [];
      for (let t = 0; t < Math.min(PARALELO, partes.length); t++) trilhas.push(trabalhador());
      await Promise.all(trilhas);
      if (falha) throw falha;
      for (let i = parts.length - 1; i >= 0; i--) if (!parts[i]) parts.splice(i, 1);
    } catch (e) {
      // desfaz o que já subiu
      if (parts.length) this.storage.deleteMessages(parts.filter(Boolean).map((x) => x.msgId), ref).catch(() => {});
      throw e;
    } finally {
      this._untrack(tUp);
      files.forEach((f) => fs.rm(f, { force: true }, () => {}));
    }

    // 3) grava no índice e apaga a versão antiga (se ninguém mais usa)
    const old = this.index.putFile(p, { size: total, parts });
    await this._deleteOrphans(old);
    res.writeHead(existing ? 204 : 201);
    res.end();
  }

  async _deleteOrphans(parts) {
    if (!parts || !parts.length) return;
    const used = this.index.usedTags();
    // apaga só mensagens dos canais do GBVILLE | Archive 📂 (principal e pastas); conversas importadas nunca são apagadas
    const grupos = new Map();
    for (const x of parts) {
      if (x.chat && !x.dono) continue;
      if (used.has(tagMsg(x))) continue;
      const k = x.chat ? JSON.stringify(x.chat) : '';
      if (!grupos.has(k)) grupos.set(k, new Set());
      grupos.get(k).add(x.msgId);
    }
    for (const [k, ids] of grupos) {
      try { await this.storage.deleteMessages([...ids], k ? JSON.parse(k) : null); } catch (e) { this.log('Não consegui apagar mensagens antigas', e.message); }
    }
  }

  async _delete(req, res, p) {
    const manter = this.ganchos.antesDeApagar ? this.ganchos.antesDeApagar(p) : false;
    const removed = this.index.remove(p);
    if (!manter) await this._deleteOrphans(removed);
    res.writeHead(204);
    res.end();
  }

  async _mkcol(req, res, p) {
    await this._readBody(req);
    if (this.index.get(p)) { res.writeHead(405); return res.end(); }
    const parent = this.index.get(parentOf(p));
    if (!parent) { res.writeHead(409); return res.end(); }
    this.index.mkdir(p);
    if (this.ganchos.aoCriarPasta) this.ganchos.aoCriarPasta(p);
    res.writeHead(201);
    res.end();
  }

  async _moveCopy(req, res, p) {
    const destHeader = req.headers.destination;
    if (!destHeader) { res.writeHead(400); return res.end('Sem Destination'); }
    let dest;
    try { dest = norm(decodeURIComponent(new URL(destHeader, 'http://x').pathname)); } catch { res.writeHead(400); return res.end(); }
    const overwrite = (req.headers.overwrite || 'T').toUpperCase() !== 'F';
    const existed = !!this.index.get(dest);
    const removed = req.method === 'MOVE' ? this.index.move(p, dest, overwrite) : this.index.copy(p, dest, overwrite);
    await this._deleteOrphans(removed);
    if (this.ganchos.aoMover) this.ganchos.aoMover(p, dest, req.method === 'COPY');
    res.writeHead(existed ? 204 : 201);
    res.end();
  }

  async _lock(req, res, p) {
    await this._readBody(req);
    const token = 'opaquelocktoken:' + crypto.randomUUID();
    if (!this.index.get(p)) {
      // Windows cria arquivo vazio com LOCK antes do PUT
      const parent = this.index.get(parentOf(p));
      if (parent && parent.type === 'dir') this.index.putFile(p, { size: 0, parts: [] });
    }
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Lock-Token': `<${token}>` });
    res.end(`<?xml version="1.0" encoding="utf-8"?><D:prop xmlns:D="DAV:"><D:lockdiscovery><D:activelock><D:locktype><D:write/></D:locktype><D:lockscope><D:exclusive/></D:lockscope><D:depth>0</D:depth><D:timeout>Second-3600</D:timeout><D:locktoken><D:href>${token}</D:href></D:locktoken></D:activelock></D:lockdiscovery></D:prop>`);
  }
}

module.exports = { DriveServer, PART_SIZE };
