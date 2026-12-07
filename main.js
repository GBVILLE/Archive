'use strict';
const { app, BrowserWindow, ipcMain, Tray, Menu, shell, safeStorage, nativeImage, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Engine } = require('./src/engine');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');
const { winfspInstalled } = require('./src/mount');
const os = require('os');
const { checarAtualizacao, baixarInstalador } = require('./src/atualizador');
const { Nuvem } = require('./src/nuvem');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

// App local e leve: software rendering evita tela branca/“Não respondendo” em drivers GPU instáveis.
app.disableHardwareAcceleration();

process.on('uncaughtException', (e) => { try { registrar('ERRO FATAL (uncaughtException): ' + (e.stack || e.message)); } catch {} try { dialog.showErrorBox('GBVILLE | Archive 📂 — erro fatal', e.message || String(e)); } catch {} process.exit(1); });
process.on('unhandledRejection', (e) => { try { registrar('ERRO FATAL (unhandledRejection): ' + ((e && (e.stack || e.message)) || String(e))); } catch {} });

// Versão portátil: guarda tudo ao lado do .exe
const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
const dataDir = portableDir ? path.join(portableDir, 'GBVILLE-Archive-dados') : path.join(app.getPath('userData'), 'dados');
fs.mkdirSync(dataDir, { recursive: true });
const configFile = path.join(dataDir, 'config.json');
const rclonePath = app.isPackaged ? path.join(process.resourcesPath, 'vendor', 'rclone.exe') : path.join(__dirname, 'vendor', 'rclone.exe');
const iconPath = path.join(__dirname, 'assets', 'icon.ico');
const winfspMsi = app.isPackaged ? path.join(process.resourcesPath, 'vendor', 'winfsp.msi') : path.join(__dirname, 'vendor', 'winfsp.msi');

// ---------- Config com segredos cifrados (safeStorage / DPAPI do Windows) ----------
const SECRET_KEYS = ['apiHash', 'session', 'ghToken'];
// Registro em arquivo (dados\registro.log) — ajuda a entender problemas sem precisar de console.
const arqRegistro = path.join(dataDir, 'registro.log');
function registrar(line) {
  try {
    const st = fs.statSync(arqRegistro);
    if (st.size > 1024 * 1024) fs.renameSync(arqRegistro, arqRegistro + '.1');
  } catch {}
  try { fs.appendFileSync(arqRegistro, line + '\r\n'); } catch {}
}

// ---------- Espaço em disco: análise (estilo WizTree) e limpeza segura ----------
async function tamanhoPasta(p) {
  let bytes = 0, arquivos = 0;
  let entradas;
  try { entradas = await fs.promises.readdir(p, { withFileTypes: true }); } catch { return { bytes, arquivos }; }
  for (const e of entradas) {
    const full = path.join(p, e.name);
    try {
      if (e.isDirectory()) { const r = await tamanhoPasta(full); bytes += r.bytes; arquivos += r.arquivos; }
      else if (e.isFile() || e.isSymbolicLink()) { const st = await fs.promises.stat(full).catch(() => null); if (st) { bytes += st.size; arquivos += 1; } }
    } catch { /* item sumiu durante a varredura */ }
  }
  return { bytes, arquivos };
}

async function esvaziarPasta(p) {
  const { bytes, arquivos } = await tamanhoPasta(p);
  await fs.promises.rm(p, { recursive: true, force: true });
  await fs.promises.mkdir(p, { recursive: true });
  return { bytes, arquivos };
}

const dirTrabalho = () => {
  const wd = config && config.workDir ? String(config.workDir) : '';
  return wd || dataDir;
};

async function drivesWindows() {
  if (process.platform !== 'win32') return [];
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -in 3,4 } | Select-Object DeviceID,VolumeName,Size,FreeSpace | ConvertTo-Json -Compress"],
      { timeout: 20000, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (err) return resolve([]);
        try {
          const j = JSON.parse(String(stdout).trim() || '[]');
          const arr = Array.isArray(j) ? j : [j];
          resolve(arr.filter(Boolean).map((d) => ({ letra: String(d.DeviceID || ''), rotulo: String(d.VolumeName || ''), total: Number(d.Size) || 0, livre: Number(d.FreeSpace) || 0 })));
        } catch { resolve([]); }
      });
  });
}

// Apaga partes (.part) órfãs de envios interrompidos há mais de 60 min — não mexe em nada do Telegram.
// Considera tanto a pasta de dados padrão quanto a pasta de trabalho configurada pelo usuário.
(async () => {
  try {
    let wd = dataDir;
    try { const raw = JSON.parse(fs.readFileSync(configFile, 'utf8')); if (raw && raw.workDir) wd = String(raw.workDir); } catch {}
    const alvos = [...new Set([path.join(dataDir, 'temp'), path.join(wd, 'temp')].map((x) => path.resolve(x)))];
    const limite = Date.now() - 60 * 60 * 1000;
    let apagados = 0;
    for (const temp of alvos) {
      const ents = await fs.promises.readdir(temp).catch(() => []);
      for (const n of ents) {
        if (!n.endsWith('.part')) continue;
        const f = path.join(temp, n);
        const st = await fs.promises.stat(f).catch(() => null);
        if (st && st.isFile() && st.mtimeMs < limite) { await fs.promises.rm(f, { force: true }).catch(() => {}); apagados += 1; }
      }
    }
    if (apagados) registrar(`Inicialização: ${apagados} parte(s) temporária(s) órfã(s) removida(s).`);
  } catch {}
})();

function loadConfig() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(configFile, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') registrar('config.json ilegível: ' + e.message); }
  const cfg = { ...raw };
  registrar(`--- Iniciando v${app.getVersion()} (${app.isPackaged ? 'instalado' : 'dev'}) dados=${dataDir} cifra=${safeStorage.isEncryptionAvailable()}`);
  for (const k of SECRET_KEYS) {
    if (raw[k + 'Enc']) {
      try { cfg[k] = safeStorage.decryptString(Buffer.from(raw[k + 'Enc'], 'base64')); registrar(`${k}: lido (${cfg[k].length})`); }
      catch (e) { cfg[k] = ''; registrar(`${k}: NÃO consegui decifrar: ${e.message}`); }
      delete cfg[k + 'Enc'];
    } else registrar(`${k}: ${raw[k] ? 'em texto' : 'não salvo'}`);
  }
  return cfg;
}
function saveConfig(cfg) {
  const out = { ...cfg };
  for (const k of SECRET_KEYS) {
    if (out[k] && safeStorage.isEncryptionAvailable()) { out[k + 'Enc'] = safeStorage.encryptString(out[k]).toString('base64'); delete out[k]; }
  }
  const tmp = configFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
  fs.renameSync(tmp, configFile);
}

let win = null;
let tray = null;
let engine = null;
let quitting = false;
let config = {};
let caiuAvisado = false;
let nuvem = null;

function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

function createWindow() {
  win = new BrowserWindow({
    width: 1040, height: 700, minWidth: 760, minHeight: 540,
    backgroundColor: '#0e1014',
    title: 'GBVILLE | Archive 📂',
    icon: iconPath,
    autoHideMenuBar: true,
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => { if (!process.argv.includes('--oculto')) win.show(); });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  if (process.env.TELEDISCO_SHOT && !app.isPackaged) { // teste: salva print da janela e fecha
    win.webContents.on('did-finish-load', () => setTimeout(async () => {
      fs.writeFileSync(process.env.TELEDISCO_SHOT, (await win.webContents.capturePage()).toPNG());
      quitting = true; app.exit(0);
    }, 2500));
  }
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    if (!config.trayHintShown && tray) {
      tray.displayBalloon({ title: 'GBVILLE | Archive 📂', content: 'Continua rodando aqui na bandeja. A unidade segue montada.', iconType: 'info' });
      config.trayHintShown = true; saveConfig(config);
    }
  });
}

function updateTray(state) {
  if (!tray) return;
  const m = state && state.mounted;
  tray.setToolTip(m ? `GBVILLE | Archive 📂 — unidade ${m.letter}: montada` : 'GBVILLE | Archive 📂');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Abrir GBVILLE | Archive 📂', click: () => { win.show(); win.focus(); } },
    m ? { label: `Abrir unidade ${m.letter}:`, click: () => shell.openPath(`${m.letter}:\\`) } : { label: 'Montar unidade', enabled: state && state.status === 'conectado', click: () => doMount() },
    m ? { label: 'Desmontar', click: () => engine.unmount() } : { type: 'separator' },
    { type: 'separator' },
    { label: 'Sair', click: () => quitApp() },
  ]));
}

// ---------- WinFsp (vem junto no app): sem ele a unidade fica limitada a arquivos de 50 MB ----------
let instalandoWinfsp = null;
function instalarWinfsp() {
  if (winfspInstalled()) return Promise.resolve(true);
  if (!fs.existsSync(winfspMsi)) return Promise.resolve(false);
  if (instalandoWinfsp) return instalandoWinfsp;
  engine.log('Instalando o WinFsp (componente da unidade). Confirme a permissão do Windows...');
  instalandoWinfsp = new Promise((resolve) => {
    const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'msiexec.exe'), ['/i', winfspMsi, '/passive', '/norestart'], { windowsHide: false });
    p.on('error', () => resolve(-1));
    p.on('exit', (code) => resolve(code));
  }).then((code) => {
    const ok = winfspInstalled();
    engine.log(ok ? 'WinFsp instalado: unidade sem limite de tamanho.' : `O WinFsp não foi instalado (código ${code}). A unidade vai funcionar no modo limitado.`);
    instalandoWinfsp = null;
    engine._emit();
    return ok;
  });
  return instalandoWinfsp;
}

async function doMount(letter) {
  if (engine.mounter.letter) return engine.state();
  // primeira montagem sem WinFsp: instala sozinho (uma vez; depois só pelo botão)
  if (!winfspInstalled() && !config.winfspPerguntado) {
    config.winfspPerguntado = true; saveConfig(config);
    await instalarWinfsp();
  }
  try { return await engine.mount(letter); }
  catch (e) { engine.log('Erro ao montar:', e.message); throw e; }
}

async function quitApp() {
  let pendentes = 0;
  try { pendentes = engine && engine.server ? [...engine.server.active.values()].reduce((a, x) => a + Math.max(0, (x.total || 0) - (x.done || 0)), 0) : 0; } catch {}
  const busy = engine && engine.server && [...engine.server.active.values()].some((a) => a.type === 'enviando' || a.type === 'recebendo');
  if (busy) {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Esperar', 'Sair mesmo assim'], defaultId: 0, cancelId: 0, title: 'Envio em andamento', message: `Há aproximadamente ${(pendentes / 1e9).toFixed(1)} GB ainda subindo para o Telegram. Se sair agora, o que não subiu se perde.` });
    if (r.response === 0) return;
  }
  quitting = true;
  try { if (nuvem) await nuvem.desmontar(); } catch {}
  try { await engine.shutdown(); } catch {}
  app.quit();
}

app.whenReady().then(async () => {
  app.setAppUserModelId('br.com.gbville.archive');
  config = loadConfig();
  nuvem = new Nuvem({ rclonePath, dataDir, log: (l) => { console.log(l); registrar(l); } });
  engine = new Engine({
    dataDir, rclonePath, config, workDir: (config.workDir ? String(config.workDir) : undefined),
    saveConfig: (c) => { config = c; saveConfig(c); },
    log: (line) => { console.log(line); registrar(line); },
    onState: (s) => {
      if (s.unidadeCaiu && !caiuAvisado) {
        caiuAvisado = true;
        try { if (tray) tray.displayBalloon({ title: 'GBVILLE | Archive 📂', content: `A unidade ${s.ultimaLetra || ''}: sumiu do sistema. Abra o app e clique em "Remontar agora".`, iconType: 'warning' }); } catch {}
      }
      if (!s.unidadeCaiu) caiuAvisado = false;
      send('estado', s); updateTray(s);
    },
  });
  // depois de qualquer login (QR, telefone ou reconexão) monta a unidade sozinho
  engine.onLoggedIn = () => { if (config.autoMount !== false) doMount().then(() => engine.refreshLetters()).catch(() => {}); };
  createWindow();
  tray = new Tray(nativeImage.createFromPath(iconPath));
  tray.on('click', () => { win.show(); win.focus(); });
  updateTray(engine.state());
  engine.refreshLetters();

  // reconecta sozinho e monta se estava configurado
  try {
    await engine.resume();
  } catch (e) { engine.log('Não reconectou:', e.message); }
  engine.refreshLetters();
  engine.iniciarVigia(45000);
  setTimeout(() => { verificarAtualizacao({ silencioso: true }).catch(() => {}); }, 25000);
});

async function verificarAtualizacao({ silencioso } = {}) {
  if (!config.ghToken) {
    if (!silencioso && win) {
      dialog.showMessageBox(win, { type: 'info', title: 'Atualizações', message: 'Configure o token do GitHub em Opções → Atualizações automáticas.', buttons: ['OK'] });
    }
    return { configurado: false };
  }
  try {
    const r = await checarAtualizacao(config.ghToken, app.getVersion());
    if (!r.atualizacao) {
      if (!silencioso) await dialog.showMessageBox(win, { type: 'info', title: 'Atualização', message: `Você já está na versão mais recente (${app.getVersion()}).`, buttons: ['OK'] });
      return { atualizacao: false, versao: r.versao };
    }
    const resp = await dialog.showMessageBox(win, { type: 'info', title: 'Atualização disponível', buttons: ['Instalar agora', 'Depois'], defaultId: 0, cancelId: 1, message: `A versão ${r.versao} está disponível (você está na ${app.getVersion()}).`, detail: 'O download acontece sozinho; ao final o instalador abre e o GBVILLE | Archive 📂 fecha.' });
    if (resp.response !== 0) return { atualizacao: true, versao: r.versao, adiado: true };
    if (portableDir) {
      await shell.openExternal('https://github.com/GBVILLE/Archive/releases/latest');
      return { atualizacao: true, versao: r.versao, manual: true };
    }
    const destino = require('path').join(os.tmpdir(), r.ativo.name);
    engine.log('Baixando atualização', r.versao + '...');
    await baixarInstalador(config.ghToken, r.ativo, destino, (lido, total) => { if (lido === total || lido % (20 * 1024 * 1024) < 1024 * 1024) engine.log('Atualização:', Math.floor(lido / 1024 / 1024), 'MB de', Math.floor(total / 1024 / 1024), 'MB'); });
    registrar('Atualização ' + r.versao + ' baixada em ' + destino);
    quitting = true;
    const p = spawn(destino, ['/S'], { detached: true, stdio: 'ignore' });
    p.unref();
    app.exit(0);
  } catch (e) {
    registrar('Falha na atualização: ' + (e.errorMessage || e.message));
    if (!silencioso) await dialog.showMessageBox(win, { type: 'error', title: 'Não consegui atualizar', message: e.errorMessage || e.message, buttons: ['OK'] });
    return { erro: e.errorMessage || e.message };
  }
}


async function criarOuVerificarPastasPadrao() {
  const st = engine.state();
  const letter = st.mounted && st.mounted.letter;
  if (!letter) throw new Error('Monte a unidade primeiro.');
  const raiz = `${letter}:\\`;
  const defs = [
    ['Músicas', -108],
    ['Vídeos', -189],
    ['Imagens', -113],
    ['Documentos', -112],
    ['Downloads', -184],
  ];
  const execFileAsync = promisify(execFile);
  const resultados = [];
  for (const [nome, iconId] of defs) {
    const dir = path.join(raiz, nome);
    const desktop = path.join(dir, 'desktop.ini');
    const item = { nome, criado: false, desktopIni: false, atributos: [], pulado: false, erro: null };
    try {
      let existia = false;
      try { await fs.promises.access(dir); existia = true; } catch {}
      await fs.promises.mkdir(dir, { recursive: true });
      item.criado = !existia;
      try { await fs.promises.access(desktop); item.pulado = true; } catch {}
      if (item.pulado) {
      } else {
        const conteudo = [
          '[.ShellClassInfo]',
          `IconResource=%SystemRoot%\\system32\\imageres.dll,${iconId}`,
          'ConfirmFileOp=0',
          '',
        ].join('\r\n');
        await fs.promises.writeFile(desktop, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(conteudo, 'utf16le')]));
        item.desktopIni = true;
        if (process.platform === 'win32') {
          for (const args of [['+h', '+s', desktop], ['+r', dir]]) {
            try { await execFileAsync('attrib.exe', args, { windowsHide: true }); item.atributos.push(args.slice(0, 2).join(' ')); }
            catch (e) { item.atributos.push(args.slice(0, 2).join(' ') + ' falhou: ' + (e.stderr || e.message).toString().trim()); }
          }
        }
      }
    } catch (e) { item.erro = e.message; }
    resultados.push(item);
  }
  engine.log('Pastas padrão:', JSON.stringify(resultados));
  return { resultados };
}

app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); quitApp(); } });

// ---------- IPC (só invoke; o renderer não tem Node) ----------
const wrap = (fn) => async (_e, ...args) => {
  try { return { ok: true, data: await fn(...args) }; }
  catch (e) { const m = traduz(e); if (engine) engine.log('Erro:', m); return { ok: false, error: m }; }
};
function traduz(e) {
  const m = e.errorMessage || e.message || String(e);
  const map = {
    PHONE_NUMBER_INVALID: 'Número de telefone inválido. Digite com DDD, ex.: +55 00 00000-0000',
    PHONE_CODE_INVALID: 'Código incorreto.',
    PHONE_CODE_EXPIRED: 'Código expirou. Peça outro.',
    PASSWORD_HASH_INVALID: 'Senha de verificação em duas etapas incorreta.',
    API_ID_INVALID: 'Esta cópia do GBVILLE | Archive 📂 está com a chave do app inválida. Baixe a versão mais nova.',
    FLOOD_WAIT: 'Muitas tentativas. Aguarde alguns minutos.',
    PHONE_NUMBER_BANNED: 'Esse número está banido pelo Telegram.',
  };
  for (const k of Object.keys(map)) if (m.includes(k)) return map[k];
  return m;
}

ipcMain.handle('estado', wrap(async () => engine.state()));
ipcMain.handle('salvarTokenGh', wrap(({ token } = {}) => {
  const t = String(token || '').trim();
  if (t && !/^(ghp_|github_pat_)[A-Za-z0-9_]{20,}$/.test(t)) throw new Error('Token inválido. Gere um fine-grained PAT: só o repositório gbville-archive e só Contents: Read-only.');
  config.ghToken = t;
  saveConfig(config);
  engine._emit();
  return true;
}));
ipcMain.handle('verificarAtualizacao', wrap(() => verificarAtualizacao({ silencioso: false })));
ipcMain.handle('salvarChave', wrap(({ apiId, apiHash } = {}) => {
  const id = String(apiId || '').trim();
  const hash = String(apiHash || '').trim();
  if (!/^\d{4,12}$/.test(id)) throw new Error('api_id inválido: são só números (ex.: 1234567).');
  if (!/^[a-f0-9]{32}$/i.test(hash)) throw new Error('api_hash inválido: são 32 caracteres hexadecimais.');
  config.apiId = id; config.apiHash = hash; saveConfig(config);
  engine._emit();
  return true;
}));
ipcMain.handle('abrirMyTelegram', wrap(() => shell.openExternal('https://my.telegram.org')));
ipcMain.handle('enviarCodigo', wrap((phone) => engine.sendCode(phone)));
ipcMain.handle('entrar', wrap((code) => engine.signIn(code)));
ipcMain.handle('senha', wrap((pw) => engine.checkPassword(pw)));
ipcMain.handle('qrIniciar', wrap(() => { engine.startQr().catch((e) => send('erro', traduz(e))); return true; }));
ipcMain.handle('qrCancelar', wrap(() => engine.cancelQr()));
ipcMain.handle('pararReconexao', wrap(() => engine.pararReconexao()));
ipcMain.handle('limparPrevias', wrap(() => engine.limparPrevias()));
ipcMain.handle('espacoDisco', wrap(async () => {
  let entradas = [];
  try { entradas = await fs.promises.readdir(dataDir, { withFileTypes: true }); } catch {}
  const itens = [];
  let total = 0, totalArquivos = 0;
  for (const e of entradas) {
    const full = path.join(dataDir, e.name);
    if (e.isDirectory()) {
      const r = await tamanhoPasta(full);
      itens.push({ nome: e.name, ehPasta: true, bytes: r.bytes, arquivos: r.arquivos });
      total += r.bytes; totalArquivos += r.arquivos;
    } else {
      const st = await fs.promises.stat(full).catch(() => null);
      const b = st ? st.size : 0;
      itens.push({ nome: e.name, ehPasta: false, bytes: b, arquivos: 1 });
      total += b; totalArquivos += 1;
    }
  }
  const wd = dirTrabalho();
  if (path.resolve(wd) !== path.resolve(dataDir)) {
    for (const sub of ['cache', 'temp']) {
      const full = path.join(wd, sub);
      const r = await tamanhoPasta(full);
      itens.push({ nome: 'trabalho\\' + sub, ehPasta: true, bytes: r.bytes, arquivos: r.arquivos });
      total += r.bytes; totalArquivos += r.arquivos;
    }
    itens.sort((a, b) => b.bytes - a.bytes);
  }
  return { base: dataDir, trabalho: wd, itens, total, arquivos: totalArquivos, drives: await drivesWindows() };
}));
async function definirTrabalho(dir) {
  const bruto = String(dir || '').trim().replace(/^"|"$/g, '');
  if (!bruto) {
    delete config.workDir; saveConfig(config); engine.setWorkDir(dataDir);
    return { atual: dataDir, padrao: dataDir, ehPadrao: true };
  }
  if (!path.isAbsolute(bruto)) throw new Error('Use um caminho completo, ex.: D:\\GBVILLE-Archive');
  const letra = (/^([a-zA-Z]):/.exec(bruto) || [])[1];
  const montada = String((config && config.letter) || 'G').toUpperCase();
  if (letra && letra.toUpperCase() === montada) throw new Error(`${letra.toUpperCase()}: é a unidade do Archive — escolha outra pasta (ex.: D:\\GBVILLE-Archive).`);
  try {
    await fs.promises.mkdir(path.join(bruto, 'cache'), { recursive: true });
    await fs.promises.mkdir(path.join(bruto, 'temp'), { recursive: true });
    const teste = path.join(bruto, `.teste-gbville-${process.pid}`);
    await fs.promises.writeFile(teste, 'ok');
    await fs.promises.rm(teste, { force: true });
  } catch (e) {
    throw new Error('Não consegui usar essa pasta: ' + (e.message || e));
  }
  config.workDir = bruto; saveConfig(config); engine.setWorkDir(bruto);
  return { atual: bruto, padrao: dataDir, ehPadrao: false };
}
ipcMain.handle('pastaTrabalho', wrap(async () => {
  const atual = dirTrabalho();
  const drives = await drivesWindows();
  const letra = (/^([a-zA-Z]):/.exec(atual) || [])[1];
  const d = letra ? drives.find((x) => x.letra.toUpperCase() === letra.toUpperCase()) : null;
  return { atual, padrao: dataDir, ehPadrao: path.resolve(atual) === path.resolve(dataDir), livre: d ? d.livre : null, total: d ? d.total : null };
}));
ipcMain.handle('escolherPastaTrabalho', wrap(async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Escolha a pasta de trabalho (cache e temporários)', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths.length) return { cancelado: true };
  return definirTrabalho(r.filePaths[0]);
}));
ipcMain.handle('definirPastaTrabalho', wrap(async (dir) => definirTrabalho(dir)));
ipcMain.handle('enviarArquivosDireto', wrap(async (destino) => {
  if (!engine || !engine.tg) throw new Error('Entre na sua conta do Telegram primeiro.');
  const r = await dialog.showOpenDialog(win, { title: 'Escolher arquivos para enviar', properties: ['openFile', 'multiSelections'] });
  if (r.canceled || !r.filePaths.length) return { cancelado: true };
  const falhas = [];
  let enviados = 0, bytes = 0;
  for (const f of r.filePaths) {
    try {
      const res = await engine.enviarArquivoDireto(f, destino);
      enviados += 1; bytes += res.bytes || 0;
    } catch (e) {
      falhas.push(`${path.basename(f)}: ${e.message}`);
      registrar('Envio direto falhou: ' + f + ' — ' + e.message);
    }
  }
  registrar(`Envio direto: ${enviados}/${r.filePaths.length} arquivo(s), ${(bytes / 1e9).toFixed(2)} GB.`);
  return { enviados, total: r.filePaths.length, bytes, falhas };
}));
ipcMain.handle('limparDados', wrap(async (categoria) => {
  const mapa = { cache: ['cache'], temp: ['temp'], tudo: ['cache', 'temp'] };
  const alvos = mapa[categoria];
  if (!alvos) throw new Error('Categoria de limpeza desconhecida.');
  const wd = dirTrabalho();
  const pastas = [];
  for (const a of alvos) {
    pastas.push(path.join(wd, a));
    const leg = path.join(dataDir, a);
    if (path.resolve(leg) !== path.resolve(pastas[pastas.length - 1])) pastas.push(leg);
  }
  let liberado = 0, arquivos = 0;
  for (const pDir of pastas) { const r = await esvaziarPasta(pDir); liberado += r.bytes; arquivos += r.arquivos; }
  registrar(`Limpeza manual (${alvos.join('+')}): ${(liberado / 1e9).toFixed(2)} GB em ${arquivos} arquivo(s) removidos.`);
  return { liberado, arquivos };
}));
ipcMain.handle('montar', wrap((letter) => doMount(letter)));
ipcMain.handle('desmontar', wrap(() => engine.unmount()));
ipcMain.handle('instalarWinfsp', wrap(async () => {
  const ok = await instalarWinfsp();
  if (!ok) throw new Error('O WinFsp não foi instalado. Tente de novo e clique em "Sim" quando o Windows pedir permissão.');
  // estava no modo limitado: remonta no modo completo
  if (engine.mounter.letter && engine.mounter.mode !== 'rclone') { const L = engine.mounter.letter; await engine.unmount(); await doMount(L); }
  return true;
}));
ipcMain.handle('abrirUnidade', wrap(() => { if (engine.mounter.letter) shell.openPath(`${engine.mounter.letter}:\\`); }));
ipcMain.handle('letras', wrap(() => engine.refreshLetters()));
ipcMain.handle('backup', wrap(() => engine.backupNow()));
ipcMain.handle('conversas', wrap(() => engine.listarConversas()));
ipcMain.handle('salvarSync', wrap((o) => engine.salvarSync(o)));
ipcMain.handle('sincronizar', wrap(() => { engine.sincronizar().catch((e) => send('erro', traduz(e))); return true; }));
ipcMain.handle('buscarMudancas', wrap(() => engine.buscarMudancas()));
ipcMain.handle('reativarPasta', wrap((k) => engine.reativarPasta(k)));
ipcMain.handle('sair', wrap(async () => { await engine.logout(); }));
ipcMain.handle('abrirDados', wrap(() => shell.openPath(dataDir)));
ipcMain.handle('abrirTokenGh', wrap(() => shell.openExternal('https://github.com/settings/personal-access-tokens/new')));
ipcMain.handle('criarPastasPadrao', wrap(() => criarOuVerificarPastasPadrao()));
ipcMain.handle('nuvemInfo', wrap(() => nuvem ? nuvem.info() : { confExiste: false, montada: false, remote: '', letter: '' }));
ipcMain.handle('nuvemTestar', wrap((remote) => nuvem.testar(remote)));
ipcMain.handle('nuvemMontar', wrap(async ({ remote, letter } = {}) => nuvem.montar(remote, letter)));
ipcMain.handle('nuvemDesmontar', wrap(() => nuvem.desmontar()));
ipcMain.handle('nuvemListarRemotes', wrap(() => nuvem.listarRemotes()));
ipcMain.handle('nuvemCriarRemote', wrap(() => {
  spawn('cmd.exe', ['/c', 'start', '"GBVILLE | Archive 📂 — rclone"', rclonePath, 'config'], { windowsHide: false, detached: true, stdio: 'ignore' }).unref();
  if (engine) engine.log('Assistente do rclone aberto para criar o remote da nuvem (siga as perguntas no terminal).');
  return true;
}));
ipcMain.handle('opcoes', wrap(() => ({
  autoMount: config.autoMount !== false,
  autoStart: app.getLoginItemSettings().openAtLogin,
  cacheSizeGB: config.cacheSizeGB || 10,
  montaRede: config.networkMode !== false,
  autoRemount: config.autoRemount !== false,
  miniaturas: config.miniaturas === true,
  portable: !!portableDir,
  version: app.getVersion(),
  hasGhToken: !!config.ghToken,
})));
ipcMain.handle('salvarOpcoes', wrap((o) => {
  if ('autoMount' in o) config.autoMount = !!o.autoMount;
  if ('cacheSizeGB' in o) engine.setCacheSize(o.cacheSizeGB);
  if ('montaRede' in o) config.networkMode = !!o.montaRede;
  if ('autoRemount' in o) config.autoRemount = !!o.autoRemount;
  if ('miniaturas' in o) engine.setMiniaturas(o.miniaturas);
  if ('autoStart' in o) app.setLoginItemSettings({ openAtLogin: !!o.autoStart, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--oculto'] });
  saveConfig(config);
  return true;
}));
