'use strict';
// Monta uma nuvem de SUA escolha (Google Drive, Nextcloud, Backblaze B2, OneDrive...) como uma
// letra extra, usando o rclone + WinFsp que ja acompanham o GBVILLE | Archive 📂.
// A unidade da nuvem e CRUA: os arquivos ficam exatamente onde estao na nuvem — sem indice,
// sem sincronizacao e sem canais do Archive. E a mesma limitacao da G: para jogos/DAWs;
// o ganho real: upload retomavel de arquivos grandes, sem as amarras da ponte local.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { driveExists } = require('./mount');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CONF = 'rclone-nuvem.conf';
const META = 'nuvem.json';

class Nuvem {
  constructor({ rclonePath, dataDir, log }) {
    this.rclonePath = rclonePath;
    this.dataDir = dataDir;
    this.log = log || (() => {});
    this.conf = path.join(dataDir, CONF);
    this.file = path.join(dataDir, META);
    this.proc = null;
    this.letter = null;
  }

  configExiste() { return fs.existsSync(this.conf); }
  _infoSalva() { try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return {}; } }
  _salvar(cfg) { try { fs.writeFileSync(this.file, JSON.stringify(cfg, null, 2)); } catch {} }

  info() {
    const c = this._infoSalva();
    return { confExiste: this.configExiste(), montada: !!this.letter, remote: c.remote || '', letter: this.letter || c.letter || '', mountDir: this.conf };
  }

  async listarRemotes() {
    if (!this.configExiste()) return [];
    return new Promise((resolve) => {
      execFile(this.rclonePath, ['--config', this.conf, 'listremotes'], { windowsHide: true, timeout: 15000 }, (err, stdout) => {
        resolve(err ? [] : String(stdout).split(/\r?\n/).map((s) => s.trim().replace(/:$/, '')).filter(Boolean));
      });
    });
  }

  async testar(remote) {
    const r = String(remote || '').trim();
    if (!r) return { ok: false, erro: 'Informe o nome do remote (ex.: gdrive).' };
    if (!fs.existsSync(this.rclonePath)) return { ok: false, erro: 'rclone não encontrado dentro do app — reinstale o GBVILLE | Archive 📂.' };
    const remotes = await this.listarRemotes();
    if (!remotes.includes(r)) return { ok: false, erro: `O remote "${r}" não existe no ${CONF}. Use o botão "Criar remote…" para criá-lo primeiro.` };
    return new Promise((resolve) => {
      execFile(this.rclonePath, ['--config', this.conf, 'lsf', `${r}:`, '--max-depth=1'], { windowsHide: true, timeout: 45000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) return resolve({ ok: false, erro: 'Não consegui ler a nuvem: ' + (String(stderr || '').trim() || err.message).slice(0, 400) });
        resolve({ ok: true, remotes });
      });
    });
  }

  async montar(remote, letter) {
    if (this.letter) return this.info();
    remote = String(remote || '').trim();
    letter = String(letter || '').trim().toUpperCase().replace(/[^A-Z]/g, '').slice(0, 1);
    if (!remote) throw new Error('Informe o nome do remote.');
    if (!letter) throw new Error('Escolha a letra da unidade.');
    const ok = await this.testar(remote);
    if (!ok.ok) throw new Error(ok.erro);
    if (await driveExists(letter)) throw new Error(`A letra ${letter}: já está em uso. Escolha outra.`);
    const cacheDir = path.join(this.dataDir, 'cache-nuvem');
    fs.mkdirSync(cacheDir, { recursive: true });
    const args = ['mount', `${remote}:`, `${letter}:`, '--vfs-cache-mode=full', '--vfs-cache-max-size=10G', '--vfs-read-chunk-size=32M', '--vfs-read-chunk-size-limit=512M', '--buffer-size=32M', '--dir-cache-time=24h', '--timeout=10m', '--contimeout=30s', '--network-mode', '--volname=Nuvem', '--log-level=NOTICE', `--cache-dir=${cacheDir}`, `--config=${this.conf}`, '--file-perms=0777', '--dir-perms=0777'];
    this.log(`Montando a nuvem "${remote}" em ${letter}:...`);
    const proc = spawn(this.rclonePath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;
    const onData = (d) => { const s2 = d.toString().trim(); if (s2) this.log('[nuvem]', s2); };
    proc.stdout.on('data', onData); proc.stderr.on('data', onData);
    let exited = false; let lastErr = '';
    proc.on('exit', (code) => { exited = true; this.log('rclone da nuvem encerrou com código', code); if (this.proc === proc) { this.proc = null; this.letter = null; } });
    let waited = 0;
    while (waited < 45) {
      if (exited) throw new Error('O rclone não conseguiu montar (veja o registro como [nuvem]).');
      if (await driveExists(letter)) { this.letter = letter; this._salvar({ remote, letter }); this.log(`Nuvem "${remote}" montada em ${letter}: (modo cru — sem índice do Archive).`); return this.info(); }
      await sleep(500); waited += 0.5;
    }
    throw new Error('Tempo esgotado esperando a unidade da nuvem aparecer. Confira o assistente do rclone para o remote.');
  }

  async desmontar() {
    const letter = this.letter;
    if (this.proc) {
      const p = this.proc; this.proc = null;
      try { p.kill(); } catch {}
      await new Promise((resolve) => { try { execFile('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true }, () => resolve()); } catch { resolve(); } });
    }
    this.letter = null;
    this._salvar({});
    this.log(letter ? `Nuvem ${letter}: desmontada.` : 'Nuvem já não estava montada.');
    return this.info();
  }
}

module.exports = { Nuvem };
