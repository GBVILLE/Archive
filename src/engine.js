'use strict';
// Liga tudo: Telegram + índice + servidor local + montagem da unidade.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { IndexStore } = require('./index-store');
const { TelegramStorage } = require('./telegram');
const { DriveServer, PART_SIZE } = require('./webdav');
const { Mounter, winfspInstalled, freeLetters, driveExists } = require('./mount');
const { lerChave } = require('./api-key');
const QRCode = require('qrcode');
const { importarConversas, mesclarIndices } = require('./sync');
const { Pastas } = require('./pastas');
const { Miniaturas } = require('./miniaturas');

function normalizaTelefone(p) {
  let s = String(p || '').trim();
  const temMais = s.startsWith('+') || s.startsWith('00');
  let d = s.replace(/[^0-9]/g, '');
  if (s.startsWith('00')) d = d.slice(2);
  if (!temMais) { d = d.replace(/^0+/, ''); if (d.length === 10 || d.length === 11) d = '55' + d; }
  // Brasil: tira o 0 antes do DDD (+55 0 92 ...) e confere o formato
  if (d.startsWith('55')) {
    d = '55' + d.slice(2).replace(/^0+/, '');
    const resto = d.slice(2);
    if (resto.length !== 10 && resto.length !== 11) throw new Error('Número incompleto. Digite DDD + número, ex.: +55 00 00000-0000');
  }
  if (d.length < 8) throw new Error('Número incompleto. Digite DDD + número, ex.: +55 00 00000-0000');
  return '+' + d;
}

const comTempo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), ms))]);

class Engine {
  /**
   * @param {object} o
   * @param {string} o.dataDir  pasta de dados (índice, cache, temporários)
   * @param {string} o.rclonePath
   * @param {(cfg:object)=>void} o.saveConfig  persiste config (segredos já cifrados pelo main)
   * @param {object} o.config   config atual {apiId, apiHash, session, channel, letter, cacheSizeGB, lastBackupMsgId}
   */
  constructor({ dataDir, rclonePath, config, saveConfig, log, onState, workDir }) {
    this.dataDir = dataDir;
    this.workDir = workDir || dataDir;
    this.config = config || {};
    this.saveConfig = saveConfig || (() => {});
    this.logLines = [];
    this.log = (...a) => {
      const line = `[${new Date().toLocaleTimeString('pt-BR')}] ` + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
      this.logLines.push(line); if (this.logLines.length > 300) this.logLines.shift();
      if (log) log(line);
      this._emit();
    };
    this.onState = onState || (() => {});
    this.tg = null;
    this.index = new IndexStore(path.join(dataDir, 'indice.json'));
    this.server = null;
    this.mounter = new Mounter({ rclonePath, cacheDir: path.join(this.workDir, 'cache'), log: this.log });
    this._unidadeCaiu = false;
    this._ultimaLetra = null;
    this._desmontandoIntencional = false;
    this._remontando = false;
    this._vigiaT = null;
    this._remontT = null;
    this.mounter.onUnexpectedExit = (_code, letter) => {
      this.miniaturas.parar();
      if (letter) this._ultimaLetra = letter;
      if (this._desmontandoIntencional) return; // desmonte de propósito (botão, Sair, desligar)
      this._unidadeCaiu = true;
      if (this.status === 'montado') this.status = 'conectado';
      this.log('A unidade sumiu do sistema (o processo de montagem encerrou).');
      this._emit();
      this._agendarRemontagem();
    };
    this.miniaturas = new Miniaturas({ dir: dataDir, index: this.index, letra: () => (this.mounter.mode === 'rclone' ? this.mounter.letter : null), log: this.log, onChange: () => this._emit() });
    this.user = null;
    // reconectando | desconectado | aguardando-qr | aguardando-codigo | aguardando-senha | conectado | montado
    this.status = this.config.session && this._api() ? 'reconectando' : 'desconectado';
    this._backupTimer = null;
    this._backingUp = false;
    this.index.onChange = () => { this._scheduleBackup(); this._emit(); };
    this.pastas = new Pastas(this);
  }

  async refreshLetters() { this._letters = await freeLetters(this.mounter.letter); this._emit(); return this._letters; }

  _emit() { clearTimeout(this._emitT); this._emitT = setTimeout(() => this.onState(this.state()), 100); }

  state() {
    const s = this.index.stats();
    return {
      status: this.status,
      semRede: !!this._semRede,
      user: this.user,
      hasApi: !!this._api(),
      phone: this._phone || '',
      qr: this.qr,
      channel: this.config.channel ? { title: this.config.channel.title } : null,
      mounted: this.mounter.letter ? { letter: this.mounter.letter, mode: this.mounter.mode } : null,
      letter: this.config.letter || 'G',
      cacheSizeGB: this.config.cacheSizeGB || 10,
      freeLetters: this._letters || [],
      winfsp: winfspInstalled(),
      rclone: this.mounter.hasRclone(),
      stats: s,
      activity: this._atividadeVisivel(),
      log: this.logLines.slice(-80),
      dataDir: this.dataDir,
      hasGhToken: !!(this.config && this.config.ghToken),
      sync: this._syncInfo(),
      previas: this.tg && this.tg.previas ? this.tg.previas.info() : null,
      miniaturas: { ...this.miniaturas.info(), ligado: this.config.miniaturas === true },
      unidadeCaiu: !!this._unidadeCaiu,
      autoRemount: this.config.autoRemount !== false,
      ultimaLetra: this._ultimaLetra || this.config.letter || 'G',
    };
  }

  /**
   * Transferências mostradas na tela. Leituras pequenas (o Windows montando ícones/miniaturas e o
   * pré-carregador) ficam ocultas: só aparece download de verdade (cópia, abrir arquivo grande).
   */
  _atividadeVisivel() {
    if (!this.server) return [];
    const mini = this.miniaturas.atual ? this.miniaturas.atual.split('/').pop() : null;
    return [...this.server.active.values()].filter((a) => a.type !== 'baixando' || (a.name !== mini && a.done >= 8 * 1024 * 1024));
  }

  _newClient(session) {
    if (this.tg) this.tg.disconnect();
    const k = this._api();
    if (!k) throw new Error('Chave do app não configurada.');
    this.tg = new TelegramStorage({ apiId: k.apiId, apiHash: k.apiHash, session: session === undefined ? this.config.session : session, log: this.log, cacheDir: path.join(this.dataDir, 'previas') });
  }

  /** Chave do usuário (my.telegram.org). Não existe chave embutida no app. */
  _api() {
    if (this.config.apiId && this.config.apiHash) return { apiId: this.config.apiId, apiHash: this.config.apiHash };
    return lerChave();
  }

  // ---------- Login por QR Code ----------
  async startQr() {
    if (this._qrCancel) return; // já rodando
    if (this.status === 'reconectando') return; // ainda entrando com o login salvo
    const cancel = { cancelled: false };
    this._qrCancel = cancel;
    try {
      this._newClient('');
      await this.tg.connect();
      this.status = 'aguardando-qr';
      this._emit();
      const r = await this.tg.qrLogin(async (url, expires) => {
        if (cancel.cancelled) return;
        const dataUrl = await QRCode.toDataURL(url, { margin: 1, width: 320, color: { dark: '#04121a', light: '#ffffff' } });
        this.qr = { dataUrl, expires };
        this._emit();
      }, cancel);
      this.qr = null;
      if (r.needPassword) { this.status = 'aguardando-senha'; this._emit(); return r; }
      await this._afterLogin();
      return r;
    } catch (e) {
      this.qr = null;
      if (e.cancelled) return { cancelled: true };
      if (this.status === 'aguardando-qr') this.status = 'desconectado';
      this._emit();
      throw e;
    } finally {
      if (this._qrCancel === cancel) this._qrCancel = null;
    }
  }

  cancelQr() {
    const c = this._qrCancel;
    if (!c) return;
    c.cancelled = true;
    if (c.wake) c.wake();
    this._qrCancel = null;
    this.qr = null;
    if (this.status === 'aguardando-qr') this.status = 'desconectado';
    this._emit();
  }

  /**
   * Ao abrir o app: entra com o login salvo. Sem internet (PC acabou de ligar), tenta de novo sozinho
   * até conseguir. Só pede login de novo se o Telegram disser que a sessão foi encerrada.
   */
  async resume() {
    if (!this._api() || !this.config.session) { this.log(`Sem login salvo (chave: ${this._api() ? 'ok' : 'falta'}, sessão: ${this.config.session ? 'ok' : 'vazia'}). Mostrando login.`); this.status = 'desconectado'; this._emit(); return false; }
    this.log('Entrando com o login salvo...');
    this.status = 'reconectando';
    this._emit();
    for (let t = 0; this.status === 'reconectando'; t++) {
      try {
        this._newClient();
        await comTempo(this.tg.connect(), 25000);
        const r = await comTempo(this.tg.sessaoValida(), 25000);
        if (r === false) {
          this.log('O Telegram encerrou esta sessão (removida em Dispositivos?). Entre de novo.');
          this.config.session = ''; this.saveConfig(this.config);
          this.status = 'desconectado'; this._emit();
          return false;
        }
        if (this.status !== 'reconectando') return false;
        await this._afterLogin();
        return true;
      } catch (e) {
        if (this.status !== 'reconectando') return false;
        const seg = Math.min(5 * (t + 1), 30);
        this._semRede = true;
        this.log(`Sem conexão com o Telegram (${e.errorMessage || e.message}). Tentando de novo em ${seg}s...`);
        this._emit();
        await new Promise((res) => { this._acordar = res; setTimeout(res, seg * 1000); });
      } finally { this._semRede = this.status === 'reconectando' && this._semRede; }
    }
    return false;
  }

  /** "Entrar com outra conta" enquanto reconecta. */
  pararReconexao() {
    if (this.status !== 'reconectando') return;
    this.status = 'desconectado';
    if (this._acordar) this._acordar();
    if (this.tg) this.tg.disconnect();
    this._emit();
  }

  async sendCode(phone) {
    phone = normalizaTelefone(phone);
    this.cancelQr();
    this._newClient('');
    await this.tg.connect();
    const r = await this.tg.sendCode(phone);
    this.status = 'aguardando-codigo';
    this.log('Código enviado para', phone, r.viaApp ? '(no app do Telegram)' : '(por SMS)');
    this._emit();
    return r;
  }

  async signIn(code) {
    const r = await this.tg.signIn(code);
    if (r.needPassword) { this.status = 'aguardando-senha'; this._emit(); return r; }
    await this._afterLogin();
    return r;
  }

  async checkPassword(pw) {
    await this.tg.checkPassword(pw);
    await this._afterLogin();
    return { ok: true };
  }

  async _afterLogin() {
    this.qr = null;
    this.config.session = this.tg.sessionString();
    // com tempo limite: se o Telegram não responder (ex.: app fechado à força há pouco), tenta de novo
    this.user = await comTempo(this.tg.me(), 30000);
    this.log('Conectado como', this.user.name || this.user.phone);
    const ch = await comTempo(this.tg.ensureChannel(this.config.channel), 60000);
    if (ch.created) this.log('Canal privado criado:', ch.title);
    else this.log('Usando canal:', ch.title || this.config.channel?.title);
    this.config.channel = { id: ch.id, hash: ch.hash, title: ch.title || this.config.channel?.title || 'GBVILLE | Archive 📂' };
    this.saveConfig(this.config);
    await this._loadIndex(ch.created);
    this.status = 'conectado';
    await this._startServer();
    this._iniciarTimers();
    this._emit();
    if (this.onLoggedIn) this.onLoggedIn();
  }

  async _loadIndex(fresh) {
    const hasLocal = this.index.load();
    if (fresh) { if (!hasLocal) this.index.saveNow(); return; }
    try {
      const remoto = await this.tg.findLatestIndex(hasLocal ? this.config.lastBackupMsgId : null);
      if (remoto && !remoto.igual) {
        if (!hasLocal) {
          this.index.fromJSON(remoto.data);
          this.index.saveNow();
          this._gravarBase(remoto.data);
          this.config.lastBackupMsgId = remoto.msgId;
          this.saveConfig(this.config);
          this.log(`Índice restaurado do Telegram (${this.index.stats().files} arquivos).`);
        } else this._aplicarRemoto(remoto);
      }
    } catch (e) { this.log('Não consegui ler o índice do canal:', e.message); }
    this.log(`Índice: ${this.index.stats().files} arquivos, ${this.index.stats().dirs} pastas.`);
  }

  // ---------- Vários computadores: o índice no canal é mesclado com o local ----------
  _arqBase() { return path.join(this.dataDir, 'indice-base.json'); }
  _lerBase() { try { return JSON.parse(fs.readFileSync(this._arqBase(), 'utf8')); } catch { return null; } }
  _gravarBase(json) { try { fs.writeFileSync(this._arqBase(), JSON.stringify(json)); } catch {} }

  /** Junta o índice que outro computador salvou no canal com o deste computador. */
  _aplicarRemoto(remoto) {
    const { json, igualAoRemoto } = mesclarIndices(this._lerBase(), this.index.toJSON(), remoto.data);
    const antes = this.index.stats().files;
    this.index.fromJSON(json);
    this.index.saveNow();
    this._gravarBase(remoto.data);
    this.config.lastBackupMsgId = remoto.msgId;
    this.saveConfig(this.config);
    if (!igualAoRemoto) this.index.changed(); // envia a versão juntada
    const depois = this.index.stats().files;
    this.log(`Mudanças de outro computador aplicadas (${depois - antes >= 0 ? '+' : ''}${depois - antes} arquivos).`);
    this._emit();
  }

  _serial(fn) {
    const r = (this._fila || Promise.resolve()).then(fn, fn);
    this._fila = r.catch(() => {});
    return r;
  }

  /** Procura no canal um índice mais novo salvo por outro computador. */
  buscarMudancas() {
    return this._serial(async () => {
      if (!this.tg || !this.tg.peer) return false;
      const remoto = await this.tg.findLatestIndex(this.config.lastBackupMsgId);
      this._ultimaBusca = Date.now();
      if (!remoto || remoto.igual) { this._emit(); return false; }
      this._aplicarRemoto(remoto);
      return true;
    });
  }

  // ---------- Sincronização com as conversas do Telegram ----------
  _syncInfo() {
    const sy = this.index.meta.sync || {};
    const chats = Object.values(sy.chats || {});
    return {
      rodando: !!this._sync, progresso: this._syncProg || null, ultimo: sy.ultimo || null,
      marcadas: chats.filter((c) => c.on).length, auto: this.config.syncAuto !== false, ultimaBusca: this._ultimaBusca || null,
      pastas: this.pastas.lista(),
    };
  }

  async listarConversas() {
    if (!this.tg) throw new Error('Conecte ao Telegram primeiro.');
    const pastaIds = new Set(Object.values(this.index.meta.pastas || {}).map((e) => String(e.ref.id)));
    const lista = (await this.tg.listarConversas()).filter((c) => !(c.ref.type === 'channel' && (pastaIds.has(String(c.ref.id)) || (c.kind === 'canal' && c.criador && c.privado))));
    const salvas = this.index.meta.sync?.chats;
    for (const c of lista) {
      const s = salvas?.[c.key];
      c.on = s ? !!s.on : (!salvas && (c.kind === 'salvas' || c.criador)); // 1ª vez: Mensagens Salvas + o que é seu
      c.jaSincronizada = !!(s && s.lastId);
    }
    return lista;
  }

  salvarSync({ conversas, auto }) {
    const meta = this.index.meta;
    meta.sync = meta.sync || {};
    meta.sync.chats = meta.sync.chats || {};
    for (const c of conversas || []) {
      const old = meta.sync.chats[c.key];
      if (old && !!old.on === !!c.on && old.title === c.title) continue;
      if (!old && !c.on) continue;
      meta.sync.chats[c.key] = { ...(old || {}), key: c.key, title: c.title, kind: c.kind, ref: c.ref, on: !!c.on, at: Date.now() };
    }
    if (auto !== undefined) { this.config.syncAuto = !!auto; this.saveConfig(this.config); }
    this.index.changed();
    return this._syncInfo();
  }

  /** Traz para a unidade os arquivos novos das conversas marcadas. */
  sincronizar() {
    if (this._sync) return this._sync;
    this._sync = (async () => {
      try {
        await this.buscarMudancas().catch((e) => this.log('Não consegui buscar mudanças:', e.message));
        await this.cicloPastas(true).catch((e) => this.log('Pastas:', e.errorMessage || e.message));
        const chats = Object.values(this.index.meta.sync?.chats || {}).filter((c) => c.on);
        if (!chats.length) { this.index.meta.sync = this.index.meta.sync || {}; this.index.meta.sync.ultimo = Date.now(); this.index.changed(); return 0; }
        this.log(`Sincronizando ${chats.length} conversa(s)...`);
        this._emit();
        const n = await importarConversas(this.tg, this.index, chats, {
          log: this.log,
          progresso: (pr) => { this._syncProg = pr; this._emit(); },
          cancelado: () => this._parando,
        });
        this.index.meta.sync.ultimo = Date.now();
        this.index.changed();
        this.log(`Sincronização concluída: ${n} arquivo(s) novo(s) na unidade (pasta Telegram).`);
        return n;
      } catch (e) {
        this.log('Falha na sincronização:', e.errorMessage || e.message);
        throw e;
      } finally { this._sync = null; this._syncProg = null; this._emit(); }
    })();
    return this._sync;
  }

  _iniciarTimers() {
    this._pararTimers();
    this._parando = false;
    this._tBusca = setInterval(() => { if (!this._sync) this.buscarMudancas().catch((e) => this.log('Busca de mudanças falhou:', e.message)); }, 60 * 1000);
    const auto = () => { if (this.config.syncAuto !== false && this._syncInfo().marcadas) this.sincronizar().catch(() => {}); };
    this._tSync = setInterval(auto, 15 * 60 * 1000);
    this._tSync1 = setTimeout(auto, 20 * 1000);
    const pastas = () => { if (!this._sync) this.cicloPastas(false).catch((e) => this.log('Pastas:', e.errorMessage || e.message)); };
    this._tPastas = setInterval(pastas, 2 * 60 * 1000);
    this._tPastas1 = setTimeout(pastas, 10 * 1000);
  }

  /** Pastas = canais: cria canais de pastas novas, detecta canais novos, traz o que chegou nos canais. */
  cicloPastas(completo) {
    return this._serial(async () => {
      if (!this.tg || !this.tg.peer) return;
      const meta = this.index.meta;
      if (!meta.pastasMigradas) { // versões antigas: as pastas que já existiam também ganham canal
        for (const n of this.index.list('/')) if (n.type === 'dir') { const t = this.pastas.topo(n.path); if (t) this.pastas.pendentes.add(t); }
        meta.pastasMigradas = true;
        this.index.changed();
      }
      await this.pastas.processarPendentes();
      await this.pastas.detectar();
      await this.pastas.importar();
      if (completo) await this.pastas.verificarApagados();
      this._emit();
    });
  }

  reativarPasta(chave) {
    const e = this.pastas.reativar(chave);
    this.log(`Pasta ${e.path} de volta na unidade (canal "${e.title}").`);
    this.cicloPastas(false).catch(() => {});
    return this._syncInfo();
  }

  /** Apaga do Telegram as mensagens que nenhum arquivo usa mais (só nos canais do GBVILLE | Archive 📂). */
  async apagarOrfas(partes) { if (this.server && partes && partes.length) await this.server._deleteOrphans(partes); }

  _pararTimers() {
    this._parando = true;
    clearInterval(this._tBusca); clearInterval(this._tSync); clearTimeout(this._tSync1); clearInterval(this._tPastas); clearTimeout(this._tPastas1);
    clearInterval(this._vigiaT); clearTimeout(this._remontT);
  }

  /** Vigia a unidade montada: se ela sumir do sistema (o app não percebe sozinho), avisa e tenta remontar. */
  iniciarVigia(ms) {
    clearInterval(this._vigiaT);
    this._vigiaT = setInterval(() => this._checarUnidade().catch(() => {}), ms || 45000);
    if (typeof this._vigiaT.unref === 'function') this._vigiaT.unref();
  }

  async _checarUnidade() {
    const L = this.mounter.letter;
    if (!L || this.status !== 'montado') return;
    let ok = true;
    try { ok = await driveExists(L); } catch { ok = true; } // falha no teste ≠ unidade morta
    if (ok) return;
    this._ultimaLetra = L;
    this.miniaturas.parar();
    try { if (this.mounter.proc) this.mounter.proc.kill(); } catch {} // enxerga zumbi e derruba
    this.mounter.proc = null; this.mounter.mode = null; this.mounter.letter = null;
    this.status = 'conectado';
    this._unidadeCaiu = true;
    this.log(`A unidade ${L}: sumiu do sistema (travada numa cópia interrompida?).`);
    this._emit();
    this._agendarRemontagem();
  }

  _agendarRemontagem() {
    if (this.config.autoRemount === false) { this._emit(); return; }
    if (this._remontando) return;
    this._remontando = true;
    let tentativa = 0;
    const MAX = 3;
    const passo = async () => {
      tentativa += 1;
      if (this._desmontandoIntencional || this.mounter.letter || !this.tg) { this._remontando = false; return; }
      const L = this._ultimaLetra || this.config.letter || 'G';
      try {
        this.log(`Remontando a unidade (${tentativa}/${MAX})...`);
        await this.mount(L);
        this._unidadeCaiu = false;
        this.log('A unidade voltou sozinha. Para arquivos gigantes, use a Transferência direta em vez do copiar/colar.');
        this._emit();
        this._remontando = false;
      } catch (e) {
        this.log('Não consegui remontar agora:', e.message || String(e));
        if (tentativa < MAX) this._remontT = setTimeout(() => { passo().catch(() => { this._remontando = false; }); }, 10000);
        else { this._remontando = false; this._emit(); this.log('Deixei de tentar. Clique em "Remontar agora" na Visão geral quando quiser.'); }
      }
    };
    clearTimeout(this._remontT);
    this._remontT = setTimeout(() => { passo().catch(() => { this._remontando = false; }); }, 6000);
  }

  async _startServer() {
    if (this.server) return;
    this.token = crypto.randomBytes(24).toString('hex');
    const pa = this.pastas;
    this.server = new DriveServer({
      index: this.index, storage: this.tg, tmpDir: path.join(this.workDir, 'temp'), token: this.token, log: this.log, onActivity: () => this._emit(),
      ganchos: { canalPara: (p) => pa.canalPara(p), aoCriarPasta: (p) => pa.aoCriarPasta(p), aoMover: (a, b, c) => pa.aoMover(a, b, c), antesDeApagar: (p) => pa.antesDeApagar(p), aoListar: (arqs) => { if (this.tg) this.tg.preaquecer(arqs); this.miniaturas.priorizar(arqs); } },
    });
    await this.server.listen(0);
    this.log('Servidor local pronto na porta', this.server.port);
  }

  async mount(letter) {
    if (!this.server) throw new Error('Conecte ao Telegram primeiro.');
    if (this.mounter.letter) return this.state();
    if (letter) { this.config.letter = letter; this.saveConfig(this.config); }
    else {
      // automático: usa a letra salva (padrão T) ou a primeira livre a partir do fim
      const livres = await freeLetters();
      const pref = this.config.letter || 'G';
      if (!livres.includes(pref) && livres.length) { this.config.letter = livres.includes('G') ? 'G' : livres[livres.length - 1]; this.saveConfig(this.config); }
    }
    const r = await this.mounter.mount({ letter: this.config.letter || 'G', port: this.server.port, token: this.token, label: 'Archive', cacheSizeGB: this.config.cacheSizeGB, networkMode: this.config.networkMode !== false });
    this.status = 'montado';
    this._unidadeCaiu = false;
    if (r.mode === 'rclone' && this.config.miniaturas === true) this.miniaturas.iniciar();
    this.log(`Unidade ${r.letter}: montada (${r.mode === 'rclone' ? 'modo completo' : 'modo nativo'}).`);
    this._emit();
    return this.state();
  }

  async unmount() {
    this._desmontandoIntencional = true;
    setTimeout(() => { this._desmontandoIntencional = false; }, 15000);
    this._unidadeCaiu = false;
    this.miniaturas.parar();
    await this.mounter.unmount();
    if (this.status === 'montado') this.status = 'conectado';
    this.log('Unidade desmontada.');
    this._emit();
  }

  async limparPrevias() {
    if (this.tg && this.tg.previas) await this.tg.previas.limpar();
    this.log('Cache de carregamento limpo.');
    this._emit();
  }

  /** Liga/desliga o pré-carregamento de ícones e miniaturas. */
  setMiniaturas(ligado) {
    this.config.miniaturas = !!ligado;
    this.saveConfig(this.config);
    if (!ligado) this.miniaturas.parar();
    else if (this.mounter.mode === 'rclone') this.miniaturas.iniciar(2000);
    this._emit();
  }

  /** Troca a pasta de trabalho (cache + temporários) sem mexer no índice nem no Telegram. */
  setWorkDir(dir) {
    this.workDir = dir || this.dataDir;
    try { fs.mkdirSync(path.join(this.workDir, 'cache'), { recursive: true }); fs.mkdirSync(path.join(this.workDir, 'temp'), { recursive: true }); } catch {}
    this.mounter.setCacheDir(path.join(this.workDir, 'cache'));
    if (this.server) this.server.setTmpDir(path.join(this.workDir, 'temp'));
    this.log('Pasta de trabalho definida como', this.workDir);
  }

  /** Envia um arquivo LOCAL direto para a unidade (sem passar pela G:, sem cache no C:).
   *  Arquivos acima de ~1,9 GB são divididos automaticamente em partes. */
  async enviarArquivoDireto(localPath, destino, onProgresso) {
    if (!this.tg) throw new Error('Entre na sua conta do Telegram primeiro.');
    const origem = String(localPath || '').trim();
    if (!origem) throw new Error('Arquivo não informado.');
    let st;
    try { st = await fs.promises.stat(origem); } catch { throw new Error('Arquivo não encontrado: ' + origem); }
    if (!st.isFile()) throw new Error('Por enquanto só envio de arquivo.');

    const nome = path.basename(origem);
    let destDir = String(destino || '/').trim() || '/';
    destDir = '/' + destDir.split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
    if (destDir.length > 1 && destDir.endsWith('/')) destDir = destDir.slice(0, -1);
    const destPath = (destDir === '/' ? '' : destDir) + '/' + nome;

    // Cria a pasta de destino (e o canal privado dela) — mesmo comportamento da unidade
    if (destDir !== '/') this.index.mkdirp(destDir, true);
    const ref = this.pastas ? await this.pastas.canalPara(destPath) : null;

    const tmp = path.join(this.workDir, 'temp');
    await fs.promises.mkdir(tmp, { recursive: true });
    const t0 = Date.now();
    const parts = [];
    try {
      if (st.size <= PART_SIZE) {
        const r = await this.tg.uploadFile(origem, nome, `📁 ${destPath}`, (f) => onProgresso && onProgresso(nome, Math.round(st.size * Number(f)), st.size), ref);
        parts.push(ref ? { msgId: r.msgId, size: r.size, chat: ref, dono: true } : { msgId: r.msgId, size: r.size });
      } else {
        const nPartes = Math.ceil(st.size / PART_SIZE);
        const PARALELO = Math.max(1, Number(process.env.GB_UPLOAD_PARALELO) || 3);
        const tamanhos = Array.from({ length: nPartes }, (_, i) => Math.min(st.size, (i + 1) * PART_SIZE) - i * PART_SIZE);
        const fracoes = new Array(nPartes).fill(0);
        const atualizar = () => { if (onProgresso) onProgresso(nome, Math.round(fracoes.reduce((a, b) => a + b, 0)), st.size); };
        let falha = null;
        let cursor = 0;
        const trabalhador = async () => {
          while (true) {
            if (falha) return;
            const i = cursor; cursor += 1;
            if (i >= nPartes) return;
            const start = i * PART_SIZE, end = Math.min(st.size, start + PART_SIZE);
            const tamParte = end - start;
            const partFile = path.join(tmp, `direto-${crypto.randomBytes(5).toString('hex')}.${i}.part`);
            try {
              await new Promise((res, rej) => { const rs = fs.createReadStream(origem, { start, end: end - 1 }); const ws = fs.createWriteStream(partFile); rs.on('error', rej); ws.on('error', rej); ws.on('finish', res); rs.pipe(ws); });
            } catch (e) { if (!falha) falha = e; continue; }
            try {
              const partName = `${nome}.parte${String(i + 1).padStart(3, '0')}`;
              const r = await this.tg.uploadFile(partFile, partName, `📁 ${destPath} (parte ${i + 1}/${nPartes})`, (f) => { fracoes[i] = tamParte * Number(f); atualizar(); }, ref);
              fracoes[i] = tamParte;
              atualizar();
              parts[i] = ref ? { msgId: r.msgId, size: r.size, chat: ref, dono: true } : { msgId: r.msgId, size: r.size };
            } catch (e) { if (!falha) falha = e; }
            await fs.promises.rm(partFile, { force: true }).catch(() => {});
          }
        };
        const trilhas = [];
        for (let t = 0; t < Math.min(PARALELO, nPartes); t++) trilhas.push(trabalhador());
        await Promise.all(trilhas);
        if (falha) throw falha;
        for (const pt of parts) if (!pt) throw new Error('Uma parte do arquivo não foi enviada.');
      }
      const old = this.index.putFile(destPath, { size: st.size, parts });
      try { this.index.saveNow(); } catch {}
      await this.apagarOrfas(old);
      const secs = ((Date.now() - t0) / 1000).toFixed(0);
      this.log(`Envio direto: ${nome} (${(st.size / 1e9).toFixed(2)} GB, ${parts.length} parte(s)) -> ${destPath} em ${secs}s`);
      return { destino: destPath, bytes: st.size, partes: parts.length };
    } catch (e) {
      if (parts.length) { try { await this.tg.deleteMessages(parts.filter(Boolean).map((x) => x.msgId), ref); } catch {} this.log('Envio direto revertido — nenhuma parte ficou pendurada.'); }
      throw e;
    }
  }

  setCacheSize(gb) {
    this.config.cacheSizeGB = Math.max(1, Math.min(500, Number(gb) || 10));
    this.saveConfig(this.config);
    this._emit();
  }

  _scheduleBackup() {
    clearTimeout(this._backupTimer);
    this._backupTimer = setTimeout(() => this.backupNow().catch((e) => this.log('Falha no backup do índice:', e.message)), 30000);
  }

  backupNow() {
    if (!this.tg || !this.tg.peer || this._backingUp) return Promise.resolve();
    this._backingUp = true;
    return this._serial(async () => {
      // antes de salvar, junta o que outro computador tenha mudado (para não apagar o trabalho dele)
      try {
        const remoto = await this.tg.findLatestIndex(this.config.lastBackupMsgId);
        if (remoto && !remoto.igual) this._aplicarRemoto(remoto);
      } catch (e) { this.log('Não consegui conferir o índice do canal:', e.message); }
      const old = this.config.lastBackupMsgId;
      const json = this.index.toJSON();
      const id = await this.tg.backupIndex(json, path.join(this.workDir, 'temp'));
      clearTimeout(this._backupTimer); this._backupTimer = null;
      this.config.lastBackupMsgId = id;
      this.saveConfig(this.config);
      this._gravarBase(json);
      if (old && old !== id) await this.tg.deleteMessages([old]).catch(() => {});
      this.log('Índice salvo no Telegram (rev', this.index.rev + ').');
    }).finally(() => { this._backingUp = false; });
  }

  async logout() {
    await this.shutdown();
    if (this.tg) { await this.tg.connect().catch(() => {}); await this.tg.logout(); await this.tg.disconnect(); }
    this.config.session = ''; this.config.channel = null; this.config.lastBackupMsgId = null;
    this.saveConfig(this.config);
    try { fs.rmSync(path.join(this.dataDir, 'indice.json'), { force: true }); } catch {}
    try { fs.rmSync(this._arqBase(), { force: true }); } catch {}
    this.index._reset();
    this.user = null; this.status = 'desconectado';
    this._emit();
  }

  async shutdown() {
    this._desmontandoIntencional = true;
    this._pararTimers();
    this.miniaturas.parar();
    await this.mounter.unmount().catch(() => {});
    if (this.index.rev && this._backupTimer) { clearTimeout(this._backupTimer); this._backupTimer = null; await this.backupNow().catch(() => {}); }
    try { this.index.saveNow(); } catch {}
    if (this.server) { await this.server.close(); this.server = null; }
    if (this.status === 'montado') this.status = 'conectado';
  }
}

module.exports = { Engine, normalizaTelefone };
