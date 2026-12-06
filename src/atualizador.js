'use strict';
const https = require('https');
const fs = require('fs');

const REPO = 'GBVILLE/Archive';

function requisicao(token, url, { binarioPara, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'gbville-archive-updater', 'Accept': binarioPara ? 'application/octet-stream' : 'application/vnd.github+json' };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    https.get(url, { headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const destino = res.headers.location;
        const opts = { headers: binarioPara ? {} : headers };
        return requisicaoInterna(destino, opts, binarioPara, onProgress, resolve, reject, 0);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('GitHub respondeu ' + res.statusCode)); }
      if (binarioPara) return transmitir(res, binarioPara, onProgress, resolve, reject);
      let corpo = '';
      res.on('data', (d) => corpo += d);
      res.on('end', () => { try { resolve(JSON.parse(corpo)); } catch (e) { reject(new Error('Resposta inválida do GitHub')); } });
    }).on('error', reject);
  });
}

function requisicaoInterna(url, opts, binarioPara, onProgress, resolve, reject, redirects) {
  https.get(url, opts, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects < 5) {
      res.resume();
      return requisicaoInterna(res.headers.location, { headers: {} }, binarioPara, onProgress, resolve, reject, redirects + 1);
    }
    if (res.statusCode !== 200) { res.resume(); return reject(new Error('Download falhou (' + res.statusCode + ')')); }
    if (binarioPara) return transmitir(res, binarioPara, onProgress, resolve, reject);
    let corpo = '';
    res.on('data', (d) => corpo += d);
    res.on('end', () => { try { resolve(JSON.parse(corpo)); } catch (e) { reject(new Error('Resposta inválida do GitHub')); } });
  }).on('error', reject);
}

function transmitir(res, destino, onProgress, resolve, reject) {
  const total = Number(res.headers['content-length'] || 0);
  let lido = 0;
  const out = fs.createWriteStream(destino);
  res.on('data', (d) => { lido += d.length; if (onProgress && total) onProgress(lido, total); });
  res.pipe(out);
  out.on('finish', () => out.close(() => resolve(destino)));
  out.on('error', reject);
  res.on('error', reject);
}

function maisNova(candidata, atual) {
  const p = (v) => String(v).replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const [a, b] = [p(candidata), p(atual)];
  for (let i = 0; i < 3; i++) { if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); }
  return false;
}

async function checarAtualizacao(token, versaoAtual) {
  const rel = await requisicao(token, `https://api.github.com/repos/${REPO}/releases/latest`);
  const tag = String(rel.tag_name || '').replace(/^v/, '');
  if (!tag) throw new Error('Release sem tag. Rode um build de tag (git tag vX.Y.Z && git push --tags).');
  if (!maisNova(tag, versaoAtual)) return { atualizacao: false, versao: tag };
  const assets = rel.assets || [];
  const ativo = assets.find((a) => /instalador.*\.exe$/i.test(a.name)) || assets.find((a) => /\.exe$/i.test(a.name));
  if (!ativo) throw new Error('A release v' + tag + ' não tem o instalador. Veja a aba Actions.');
  return { atualizacao: true, versao: tag, ativo: { id: ativo.id, name: ativo.name, size: ativo.size } };
}

async function baixarInstalador(token, ativo, destino, onProgress) {
  return requisicao(token, `https://api.github.com/repos/${REPO}/releases/assets/${ativo.id}`, { binarioPara: destino, onProgress });
}

module.exports = { checarAtualizacao, baixarInstalador, maisNova };
