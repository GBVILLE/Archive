// Interface do GBVILLE | Archive 📂 (sem Node: só window.api via preload)
const $ = (id) => document.getElementById(id);
const api = window.api;
let estado = null;
let telaAtual = 'unidade';
let aba = 'qr';
let qrPedido = false;
let caiuEscondido = false;
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const fmt = (b) => {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
  return (b / 1024 ** i).toFixed(i ? 1 : 0).replace('.', ',') + ' ' + u[i];
};

function toast(msg, erro) {
  const t = $('toast');
  t.textContent = msg; t.className = 'toast' + (erro ? ' erro' : '');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('oculto'), erro ? 7000 : 3500);
}

async function chamar(botao, fn, ...args) {
  if (botao) botao.disabled = true;
  const erroEl = botao && botao.closest('.cartao') ? botao.closest('.cartao').querySelector('.erro-inline') : null;
  if (erroEl) erroEl.classList.add('oculto');
  try {
    const r = await api[fn](...args);
    if (!r.ok) { toast(r.error, true); if (erroEl) { erroEl.textContent = r.error; erroEl.classList.remove('oculto'); } return null; }
    return r.data === undefined ? true : r.data;
  } finally { if (botao) botao.disabled = false; }
}

function mostrar(id) {
  for (const s of document.querySelectorAll('.tela')) s.classList.toggle('oculto', s.id !== id);
}

function render(s) {
  estado = s;
  const logado = s.status === 'conectado' || s.status === 'montado';
  document.querySelector('nav').classList.toggle('oculto', !logado);
  $('usuario').innerHTML = s.user ? `Conectado como<br><b></b>` : '';
  if (s.user) $('usuario').querySelector('b').textContent = s.user.name || s.user.phone;

  $('semChave').classList.toggle('oculto', true);
  $('cardChave').classList.toggle('oculto', !!s.hasApi);
  if (!logado) {
    mostrar('telaLogin');
    const reconectando = s.status === 'reconectando';
    if (!s.hasApi) {
      $('abas').classList.add('oculto');
      $('passoQr').classList.add('oculto');
      $('passoTel').classList.add('oculto');
      $('passoCod').classList.add('oculto');
      $('passoSenha').classList.add('oculto');
      $('passoReconectando').classList.add('oculto');
      if (estado) { /* espera salvar a chave */ }
      return;
    }
    $('passoReconectando').classList.toggle('oculto', !reconectando);
    $('dicaReconectando').textContent = s.semRede ? 'Sem internet ou o Telegram não respondeu. Tentando de novo sozinho... (o login continua salvo)' : 'Usando o login salvo. Não precisa escanear de novo.';
    const inicio = s.status === 'desconectado' || s.status === 'aguardando-qr';
    $('abas').classList.toggle('oculto', !inicio);
    $('passoQr').classList.toggle('oculto', !(inicio && aba === 'qr'));
    $('passoTel').classList.toggle('oculto', !(inicio && aba === 'tel'));
    $('passoCod').classList.toggle('oculto', s.status !== 'aguardando-codigo');
    $('passoSenha').classList.toggle('oculto', s.status !== 'aguardando-senha');
    document.querySelectorAll('.aba').forEach((x) => x.classList.toggle('ativo', x.dataset.aba === aba));
    if (s.qr) { $('qrImg').src = s.qr.dataUrl; $('qrCarregando').classList.add('oculto'); }
    else { $('qrImg').removeAttribute('src'); $('qrCarregando').classList.remove('oculto'); }
    // QR Code começa sozinho, sem clicar em nada
    if (s.hasApi && aba === 'qr' && s.status === 'desconectado' && !qrPedido) { qrPedido = true; api.qrIniciar(); }
    if (s.status === 'aguardando-qr') qrPedido = true;
  } else {
    qrPedido = false;
    mostrar({ unidade: 'telaUnidade', sync: 'telaSync', opcoes: 'telaOpcoes', registro: 'telaRegistro' }[telaAtual]);
    renderSync(s.sync);
  }

  // painel da unidade
  const m = s.mounted;
  $('disco').classList.toggle('montado', !!m);
  $('discoTitulo').textContent = m ? `GBVILLE | Archive 📂 (${m.letter}:)` : 'GBVILLE | Archive 📂';
  $('discoSub').textContent = m ? 'Montado — abra pelo Explorador de Arquivos como um HD comum' : (logado ? 'Pronto para montar' : 'Desconectado');
  $('discoUso').textContent = `${fmt(s.stats.bytes)} usados · espaço ilimitado`;
  $('btMontar').classList.toggle('oculto', !!m);
  $('btAbrir').classList.toggle('oculto', !m);
  $('btDesmontar').classList.toggle('oculto', !m);
  const caiu = !!s.unidadeCaiu && !m;
  if (!s.unidadeCaiu) caiuEscondido = false;
  $('avisoCaiu').classList.toggle('oculto', !caiu || caiuEscondido);
  if (s.ultimaLetra) $('avisoCaiuLetra').textContent = s.ultimaLetra + ':';
  $('letra').disabled = !!m;
  const sel = $('letra');
  const letras = [...new Set([...(m ? [m.letter] : []), ...s.freeLetters])].sort();
  const atual = m ? m.letter : (sel.value || s.letter);
  if (sel.dataset.l !== letras.join()) {
    sel.innerHTML = letras.map((L) => `<option value="${L}">${L}:</option>`).join('');
    sel.dataset.l = letras.join();
  }
  sel.value = letras.includes(atual) ? atual : (letras.includes(s.letter) ? s.letter : letras[letras.length - 1] || '');
  $('nArq').textContent = s.stats.files.toLocaleString('pt-BR');
  $('nPastas').textContent = s.stats.dirs.toLocaleString('pt-BR');
  $('nUso').textContent = fmt(s.stats.bytes);
  $('nModo').textContent = m ? (m.mode === 'rclone' ? 'Completo' : 'Nativo') : '—';
  $('avisoWinfsp').classList.toggle('oculto', s.winfsp);
  if (s.channel) $('nomeCanal').textContent = s.channel.title;
  const mi = s.miniaturas;
  $('infoMiniaturas').textContent = !mi || !mi.ligado ? 'Desligado.' : !s.mounted ? 'Começa quando a unidade estiver montada.'
    : mi.total ? `${mi.feitos.toLocaleString('pt-BR')} de ${mi.total.toLocaleString('pt-BR')} prontos${mi.rodando ? ' — preparando...' : mi.feitos >= mi.total ? ' ✓' : ''}` : (mi.ativo ? 'Começando...' : '');
  $('infoPrevias').textContent = s.previas ? `Em uso: ${fmt(s.previas.bytes)} (${s.previas.arquivos.toLocaleString('pt-BR')} prévias)` : '';

  const at = $('atividade');
  if (!s.activity.length) at.innerHTML = '<p class="vazio">Nenhuma transferência agora.</p>';
  else {
    at.innerHTML = '';
    for (const a of s.activity) {
      const pct = a.total ? Math.min(100, (a.done / a.total) * 100) : 0;
      const el = document.createElement('div');
      el.className = 'item';
      el.innerHTML = `<span class="tipo"></span><span class="nome"></span><span></span><div class="barra"><i style="width:${pct.toFixed(1)}%"></i></div>`;
      el.children[0].textContent = a.type;
      el.children[1].textContent = a.name;
      el.children[2].textContent = a.total ? `${fmt(a.done)} / ${fmt(a.total)}` : fmt(a.done);
      at.appendChild(el);
    }
  }
  const log = $('log');
  const fim = log.scrollTop + log.clientHeight >= log.scrollHeight - 10;
  log.textContent = s.log.join('\n');
  if (fim) log.scrollTop = log.scrollHeight;
}

// ---------- Outra nuvem (segunda unidade crua, opcional) ----------
async function nuvemInfo() {
  const info = await api.nuvemInfo();
  if (!info || !info.ok) return;
  const d = info.data || {};
  $('nuvemRemote').value = d.remote || '';
  const letras = [...new Set([...(d.letter ? [d.letter] : []), ...(estado && estado.freeLetters ? estado.freeLetters : [])])];
  const sel = $('nuvemLetra');
  sel.innerHTML = letras.map((L) => `<option value="${L}">${L}:</option>`).join('') || '<option value="X">X:</option>';
  if (d.letter && [...sel.options].some((o) => o.value === d.letter)) sel.value = d.letter;
  $('btNuvemMontar').classList.toggle('oculto', !!d.montada);
  $('btNuvemDesmontar').classList.toggle('oculto', !d.montada);
  $('infoNuvem').textContent = d.montada
    ? `Montada em ${d.letter}: — unidade crua da nuvem "${d.remote}" (sem índice do Archive). Desmonte quando não for usar.`
    : (d.confExiste ? 'Arquivo rclone-nuvem.conf encontrado. Teste a conexão e monte a unidade.' : 'Ainda não há nuvem configurada — clique "Abrir assistente rclone…" e siga o passo a passo acima.');
}
$('btNuvemCriar').onclick = async () => { toast('Abrindo o assistente do rclone no terminal…'); await api.nuvemCriarRemote(); };
$('btNuvemTestar').onclick = async () => {
  const r = await chamar($('btNuvemTestar'), 'nuvemTestar', $('nuvemRemote').value);
  $('infoNuvem').textContent = r && r.ok ? 'Conexão OK — o remote respondeu.' : ('Falhou: ' + ((r && r.erro) || 'veja o Registro'));
  toast(r && r.ok ? 'Conexão OK!' : 'Não consegui falar com a nuvem.', !(r && r.ok));
};
$('btNuvemMontar').onclick = async () => {
  toast('Montando a nuvem…');
  const r = await chamar($('btNuvemMontar'), 'nuvemMontar', { remote: $('nuvemRemote').value, letter: $('nuvemLetra').value });
  if (r) { toast('Nuvem montada em ' + r.letter + ':'); nuvemInfo(); }
};
$('btNuvemDesmontar').onclick = async () => { const r = await chamar($('btNuvemDesmontar'), 'nuvemDesmontar'); if (r) { toast('Nuvem desmontada.'); nuvemInfo(); } };

// ---------- ações rápidas e seções das Opções ----------
function mostrarSecaoOpcoes(alvo) {
  const id = alvo || 'sec-geral';
  document.querySelectorAll('.opc-chip').forEach((x) => { const on = x.dataset.alvo === id; x.classList.toggle('ativo', on); if (on) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current'); });
  document.querySelectorAll('.opcao-grupo').forEach((g) => g.classList.toggle('ativo', g.id === id));
}
function irPara(tela, alvo) {
  document.querySelectorAll('.nav').forEach((x) => { x.classList.toggle('ativo', x.dataset.tela === tela); if (x.dataset.tela === tela) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
  telaAtual = tela;
  if (tela === 'opcoes') { carregarOpcoes(); mostrarSecaoOpcoes(alvo); }
  if (estado) render(estado);
}
document.querySelectorAll('.rapida').forEach((b) => b.addEventListener('click', () => { const [tela, alvo] = String(b.dataset.ir || '').split(':'); irPara(tela, alvo); }));
document.querySelectorAll('.opc-chip').forEach((c) => c.addEventListener('click', () => mostrarSecaoOpcoes(c.dataset.alvo)));
$('btRemontar').onclick = async () => { toast('Remontando a unidade...'); if (await chamar($('btRemontar'), 'montar', $('letra').value || 'G')) toast('Unidade montada! Abra o Explorador de Arquivos.'); };
$('btIgnorarCaiu').onclick = () => { caiuEscondido = true; if (estado) render(estado); };

// ---------- eventos ----------
document.querySelectorAll('.nav').forEach((b) => b.addEventListener('click', async () => {
  document.querySelectorAll('.nav').forEach((x) => { x.classList.toggle('ativo', x === b); if (x === b) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current'); });
  telaAtual = b.dataset.tela;
  if (telaAtual === 'opcoes') carregarOpcoes();
  if (telaAtual === 'sync' && !conversas) carregarConversas();
  if (estado) render(estado);
}));

$('btSalvarChave').onclick = async () => {
  const erro = $('erroChave');
  erro.classList.add('oculto');
  const apiId = $('apiIdInput').value.trim();
  const apiHash = $('apiHashInput').value.trim();
  const r = await api.salvarChave({ apiId, apiHash });
  if (!r.ok) { erro.textContent = r.error; erro.classList.remove('oculto'); return; }
  qrPedido = false;
  const e2 = await api.estado();
  if (e2.ok) render(e2.data);
};
$('btMyTg').onclick = (e) => { e.preventDefault(); api.abrirMyTelegram(); };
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
    if (resto.length !== 10 && resto.length !== 11) return null;
  }
  if (d.length < 8) return null;
  return '+' + d;
}

const previa = () => { const v = $('tel').value.trim(); const n = normalizaTelefone(v); $('telPrevia').textContent = v ? (n ? 'O código vai para: ' + n : 'Número incompleto: digite DDD + número.') : ''; };
$('tel').addEventListener('input', previa);
document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => {
  aba = b.dataset.aba;
  document.querySelectorAll('.aba').forEach((x) => x.classList.toggle('ativo', x === b));
  if (aba === 'tel') { api.qrCancelar(); setTimeout(() => $('tel').focus(), 50); }
  else qrPedido = false; // volta a gerar o QR
  if (estado) render(estado);
}));
api.aoErro((m) => { toast(m, true); qrPedido = aba === 'qr'; setTimeout(() => { qrPedido = false; if (estado) render(estado); }, 5000); });
$('btCodigo').onclick = async () => {
  const r = await chamar($('btCodigo'), 'enviarCodigo', $('tel').value);
  if (r) { $('dicaCod').textContent = r.viaApp ? 'O código chegou no app do Telegram (conversa "Telegram").' : 'O código foi enviado por SMS.'; setTimeout(() => $('cod').focus(), 50); }
};
$('btVoltarTel').onclick = () => { aba = 'tel'; render({ ...estado, status: 'desconectado' }); };
$('btEntrar').onclick = async () => {
  const r = await chamar($('btEntrar'), 'entrar', $('cod').value);
  if (r && !r.needPassword) toast('Conectado! Montando a unidade...');
  if (r && r.needPassword) setTimeout(() => $('senha').focus(), 50);
};
$('btSenha').onclick = async () => {
  const r = await chamar($('btSenha'), 'senha', $('senha').value);
  $('senha').value = '';
  if (r) toast('Conectado! Montando a unidade...');
};
for (const [inp, bt] of [['tel', 'btCodigo'], ['cod', 'btEntrar'], ['senha', 'btSenha']]) {
  $(inp).addEventListener('keydown', (e) => { if (e.key === 'Enter') $(bt).click(); });
}

$('btMontar').onclick = async () => {
  toast('Montando a unidade...');
  if (await chamar($('btMontar'), 'montar', $('letra').value)) toast('Unidade montada! Abra o Explorador de Arquivos.');
};
$('btAbrir').onclick = () => api.abrirUnidade();
$('btOutraConta').onclick = () => { qrPedido = false; api.pararReconexao(); };
$('btWinfsp').onclick = async () => { toast('Instalando o WinFsp... confirme a permissão do Windows.'); if (await chamar($('btWinfsp'), 'instalarWinfsp')) toast('WinFsp instalado! A unidade agora aceita arquivos de qualquer tamanho.'); };
$('btDesmontar').onclick = () => chamar($('btDesmontar'), 'desmontar');
$('letra').addEventListener('focus', () => api.letras());

async function carregarOpcoes() {
  mostrarSecaoOpcoes('sec-geral');
  nuvemInfo();
  const o = await chamar(null, 'opcoes');
  trabalhoInfo();
  if (!o) return;
  $('optAutoMount').checked = o.autoMount;
  $('optAutoStart').checked = o.autoStart;
  $('optCache').value = o.cacheSizeGB;
  $('optMiniaturas').checked = o.miniaturas;
  $('optMontaRede').checked = o.montaRede !== false;
  $('optRemontar').checked = o.autoRemount !== false;
  $('infoAtualizacao').textContent = 'Versão ' + (o.version || '?') + (o.hasGhToken ? ' · token configurado' : ' · token não configurado (atualizações manuais)') + (o.portable ? ' · versão portátil (atualização manual)' : ' · versão instalada');
}
$('btSalvarToken').onclick = async () => {
  const t = $('tokenGh').value.trim();
  if (await chamar($('btSalvarToken'), 'salvarTokenGh', { token: t })) { toast(t ? 'Token salvo (cifrado no PC).' : 'Token apagado.'); $('tokenGh').value = ''; carregarOpcoes(); }
};
$('btVerificarAtualizacao').onclick = async () => { await api.verificarAtualizacao(); };
$('btCriarTokenGh').onclick = () => api.abrirTokenGh();
async function salvarOpcoes() {
  return chamar(null, 'salvarOpcoes', { autoMount: $('optAutoMount').checked, autoStart: $('optAutoStart').checked, cacheSizeGB: Number($('optCache').value), montaRede: $('optMontaRede').checked, autoRemount: $('optRemontar').checked, miniaturas: $('optMiniaturas').checked });
}
['optAutoMount','optAutoStart','optCache','optMiniaturas','optMontaRede','optRemontar'].forEach((id) => $(id).addEventListener('change', async () => { if (await salvarOpcoes()) toast('Opções salvas.'); }));
$('btBackup').onclick = async () => { if (await chamar($('btBackup'), 'backup')) toast('Índice salvo no canal.'); };
$('btCriarPastasPadrao').onclick = async () => {
  const r = await chamar($('btCriarPastasPadrao'), 'criarPastasPadrao');
  if (!r) return;
  const total = r.resultados.length, criadas = r.resultados.filter((x) => x.criado).length, icons = r.resultados.filter((x) => x.desktopIni).length, erros = r.resultados.filter((x) => x.erro).length;
  $('infoPastasPadrao').textContent = `${total} pasta(s) verificadas · ${criadas} criada(s) · ${icons} desktop.ini gravado(s) · ${erros} erro(s). Se os ícones não aparecerem, o Windows não aceitou desktop.ini na unidade.`;
  toast('Pastas padrão verificadas.');
};
$('btDados').onclick = () => api.abrirDados();
$('btLimparPrevias').onclick = async () => { if (await chamar($('btLimparPrevias'), 'limparPrevias')) toast('Cache de carregamento limpo.'); };

const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function espacoCarregar() {
  const box = $('espacoLista'); const drivesEl = $('espacoDrives');
  box.innerHTML = '<p class="vazio">Analisando… a primeira varredura pode levar alguns segundos.</p>';
  const r = await chamar($('btAnalisarDisco'), 'espacoDisco');
  if (!r) { box.innerHTML = '<p class="vazio">Não consegui analisar agora.</p>'; return; }
  drivesEl.innerHTML = (r.drives || []).map((d) => {
    const usado = d.total > 0 ? Math.min(100, Math.max(0, ((d.total - d.livre) / d.total) * 100)) : 0;
    return `<div class="espaco-drive"><div class="espaco-drive-top"><b>${esc(d.letra)}${d.rotulo ? ' · ' + esc(d.rotulo) : ''}</b><span>${fmt(d.livre)} livres de ${fmt(d.total)}</span></div><div class="espaco-barra"><i style="width:${usado.toFixed(1)}%"></i></div></div>`;
  }).join('');
  const max = Math.max(1, ...(r.itens || []).map((i) => i.bytes));
  box.innerHTML = (r.itens && r.itens.length) ? r.itens.map((i) => `<div class="espaco-row"><span class="espaco-nome">${esc(i.nome)}${i.ehPasta ? '\\' : ''}</span><span class="espaco-arq">${Number(i.arquivos).toLocaleString('pt-BR')} arquivo(s)</span><b class="espaco-tam">${fmt(i.bytes)}</b><div class="espaco-barra mini"><i style="width:${Math.max(2, Math.round((i.bytes / max) * 100))}%"></i></div></div>`).join('') : '<p class="vazio">Pasta de dados vazia — nada gastando disco. 🎉</p>';
  $('infoDisco').textContent = `Total do app: ${fmt(r.total)} em ${Number(r.arquivos).toLocaleString('pt-BR')} arquivo(s) — pasta de dados: ${r.base}${r.trabalho && r.trabalho !== r.base ? ' · pasta de trabalho: ' + r.trabalho : ''}`;
}
async function espacoLimpar(categoria, botao) {
  const r = await chamar(botao, 'limparDados', categoria);
  if (!r) return;
  toast(`Limpeza concluída: ${fmt(r.liberado)} liberados.`);
  espacoCarregar();
}
$('btAnalisarDisco').onclick = () => espacoCarregar();
$('btLimparCacheDisco').onclick = (e) => espacoLimpar('cache', e.currentTarget);
$('btLimparTempDisco').onclick = (e) => espacoLimpar('temp', e.currentTarget);
$('btLimparTudoDisco').onclick = (e) => espacoLimpar('tudo', e.currentTarget);

async function trabalhoInfo() {
  const r = await chamar(null, 'pastaTrabalho');
  if (!r) return;
  $('infoTrabalho').innerHTML = `Pasta atual: <b>${esc(r.atual)}</b>${r.ehPadrao ? ' (padrão: dentro do Windows)' : ''}`;
  $('infoTrabalhoLivre').textContent = (r.livre != null && r.total) ? `Livre nesse disco: ${fmt(r.livre)} de ${fmt(r.total)}` : 'Disco do Windows (sem leitura de espaço disponível).';
}
$('btEscolherTrabalho').onclick = async () => {
  const r = await chamar($('btEscolherTrabalho'), 'escolherPastaTrabalho');
  if (!r || r.cancelado) return;
  toast('Pasta de trabalho definida. O cache passa a usá-la na próxima montagem.');
  trabalhoInfo(); espacoCarregar();
};
$('btPadraoTrabalho').onclick = async () => {
  if (await chamar($('btPadraoTrabalho'), 'definirPastaTrabalho', '')) { toast('Pasta de trabalho de volta para o padrão.'); trabalhoInfo(); espacoCarregar(); }
};
$('btEnviarDireto').onclick = async () => {
  $('infoDireto').textContent = 'Escolha os arquivos…';
  const r = await chamar($('btEnviarDireto'), 'enviarArquivosDireto', $('destinoDireto').value);
  if (!r) { $('infoDireto').textContent = 'Não consegui enviar agora (veja o Registro).'; return; }
  if (r.cancelado) { $('infoDireto').textContent = 'Nada selecionado.'; return; }
  const falhas = (r.falhas && r.falhas.length) ? ' Falhou: ' + r.falhas.map(esc).join(' · ') : '';
  $('infoDireto').innerHTML = `Enviado: <b>${r.enviados} de ${r.total}</b> arquivo(s), ${fmt(r.bytes)} no total.${falhas}`;
  toast(r.enviados === r.total ? 'Arquivos enviados!' : `Enviados ${r.enviados}/${r.total}.`, !!(r.falhas && r.falhas.length));
};
$('btSair').onclick = async () => {
  if (!confirm('Sair da conta? A unidade será desmontada. Os arquivos continuam no canal do Telegram.')) return;
  await chamar($('btSair'), 'sair');
};

// ---------- sincronização ----------
let conversas = null;
const quando = (t) => (t ? new Date(t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
function renderSync(sy) {
  if (!sy) return;
  const st = $('syncStatus');
  if (sy.rodando) {
    const p = sy.progresso;
    st.textContent = p ? `Sincronizando "${p.conversa}"... ${p.vistos} verificados, ${p.novos} novos` : 'Sincronizando...';
  } else if (sy.ultimo) st.textContent = `Última sincronização: ${quando(sy.ultimo)} · ${sy.marcadas} conversa(s) marcada(s)`;
  else st.textContent = sy.marcadas ? `${sy.marcadas} conversa(s) marcada(s). Clique em Sincronizar agora.` : 'Ainda não sincronizado. Marque as conversas abaixo e clique em Sincronizar agora.';
  $('syncBarra').classList.toggle('oculto', !sy.rodando);
  $('btSincronizar').disabled = !!sy.rodando;
  if (document.activeElement !== $('optSyncAuto')) $('optSyncAuto').checked = sy.auto;
  desenharPastas(sy.pastas || []);
}
let pastasAssin = '';
function desenharPastas(lista) {
  const assin = JSON.stringify(lista);
  if (assin === pastasAssin) return;
  pastasAssin = assin;
  const el = $('listaPastas');
  if (!lista.length) { el.innerHTML = '<p class="vazio">Nenhuma pasta ainda. Crie uma pasta na unidade ou um canal privado no Telegram.</p>'; return; }
  el.innerHTML = '';
  for (const p of lista) {
    const row = document.createElement('div');
    row.className = 'conv';
    row.innerHTML = '<span class="t"></span><span class="tag"></span>';
    row.querySelector('.t').textContent = p.path.slice(1) + (p.title && p.title !== p.path.slice(1) ? `  (canal "${p.title}")` : '');
    row.querySelector('.tag').textContent = p.apagado ? 'canal apagado no Telegram' : p.off ? 'fora da unidade' : `${p.arquivos} arquivo(s) · sincronizada`;
    if (p.off && !p.apagado) {
      const b = document.createElement('button');
      b.className = 'sec'; b.textContent = 'Trazer de volta';
      b.onclick = async () => { if (await chamar(b, 'reativarPasta', p.chave)) toast('Pasta de volta na unidade. Os arquivos vão aparecendo.'); };
      row.appendChild(b);
    }
    el.appendChild(row);
  }
}
const rotulo = { salvas: 'Mensagens Salvas', canal: 'Canal', grupo: 'Grupo' };
function desenharConversas() {
  const lista = $('listaConv');
  const f = $('filtroConv').value.trim().toLowerCase();
  lista.innerHTML = '';
  const mostrar = conversas.filter((c) => !f || c.title.toLowerCase().includes(f));
  if (!mostrar.length) { lista.innerHTML = '<p class="vazio">Nenhuma conversa encontrada.</p>'; return; }
  for (const c of mostrar) {
    const el = document.createElement('label');
    el.className = 'conv';
    el.innerHTML = '<input type="checkbox"><span class="t"></span><span class="tag"></span>';
    el.querySelector('input').checked = c.on;
    el.querySelector('input').onchange = (e) => { c.on = e.target.checked; };
    el.querySelector('.t').textContent = c.title;
    el.querySelector('.tag').textContent = [rotulo[c.kind], c.kind !== 'salvas' && c.criador ? 'seu' : '', c.jaSincronizada ? 'sincronizada' : ''].filter(Boolean).join(' · ');
    lista.appendChild(el);
  }
}
async function carregarConversas() {
  $('listaConv').innerHTML = '<p class="vazio">Carregando suas conversas...</p>';
  const r = await chamar(null, 'conversas');
  if (!r) { $('listaConv').innerHTML = '<p class="vazio">Não consegui carregar as conversas.</p>'; return; }
  conversas = r;
  desenharConversas();
}
const escolha = () => (conversas || []).map(({ key, title, kind, ref, on }) => ({ key, title, kind, ref, on }));
$('filtroConv').addEventListener('input', () => conversas && desenharConversas());
$('btMarcarMeus').onclick = () => { if (!conversas) return; conversas.forEach((c) => { c.on = c.kind === 'salvas' || c.criador; }); desenharConversas(); };
$('btDesmarcar').onclick = () => { if (!conversas) return; conversas.forEach((c) => { c.on = false; }); desenharConversas(); };
$('btSalvarConv').onclick = async () => { if (conversas && await chamar($('btSalvarConv'), 'salvarSync', { conversas: escolha() })) toast('Escolha salva.'); };
$('optSyncAuto').onchange = () => chamar(null, 'salvarSync', { conversas: [], auto: $('optSyncAuto').checked });
$('btSincronizar').onclick = async () => {
  if (conversas && !(await chamar($('btSincronizar'), 'salvarSync', { conversas: escolha() }))) return;
  if (conversas && !conversas.some((c) => c.on)) return toast('Marque pelo menos uma conversa.', true);
  if (await chamar($('btSincronizar'), 'sincronizar')) toast('Sincronizando... os arquivos vão aparecendo na pasta Telegram da unidade.');
};
$('btBuscar').onclick = async () => {
  const r = await chamar($('btBuscar'), 'buscarMudancas');
  if (r !== null) toast(r === true ? 'Mudanças do outro computador aplicadas.' : 'Já está tudo igual.');
};

api.aoMudarEstado(render);
chamar(null, 'estado').then((s) => s && render(s));
