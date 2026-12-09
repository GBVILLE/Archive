<p align="center">
  <img src="assets/gb.svg" width="170" alt="GBVILLE">
</p>

<h1 align="center">GBVILLE | Archive 📂</h1>

<p align="center"><b>Feito por GUSTAVO “GB” BASTOS</b> · desenvolvimento assistido por Arena.ai</p>

<p align="center">Telegram vira uma unidade de disco <b>G:</b> no Windows, com tudo guardado num canal privado da sua própria conta. Código aberto (MIT) · chave própria: <b>nada de terceiros embutido no app</b>. Cada pessoa que instalar usa a própria conta do Telegram.</p>

## ⬇ Baixar

No navegador:
1. Abra https://github.com/GBVILLE/Archive/releases/latest
2. Em **Assets**, baixe `GBVILLE-Archive-<versão>-instalador.exe` (instala e **se atualiza sozinho**) ou `GBVILLE-Archive-<versão>-portatil.exe` (roda sem instalar).

No PowerShell (Windows):
```powershell
irm https://raw.githubusercontent.com/GBVILLE/Archive/main/instalar.ps1 | iex
```
O script baixa o instalador mais recente, confere o SHA-256 publicado nas notas da release e instala. Não pede senha.

## O que há de novo na 1.5.1

- **Travamento do Explorador/Start ao abrir a G: mitigado de verdade**: prévia de ícones/miniaturas e pré-carregamento de pasta não podem mais enfileirar centenas de arquivos. Limite rígido: 120 itens analisados por listagem, fila de prévia no máximo 240, miniaturas em lotes de 4 e prioridade curta (120). A G: continua virtual — use-a como arquivo, não como navegação normal.
- Se o Explorador travar com a G: aberta: feche a janela de erro, reinicie o Explorador e abra “Este Computador” de novo; nunca fixe a G: no Acesso Rápido.

## O que há de novo na 1.5.0

- **Código aberto (MIT)** e repositório **público**: qualquer pessoa pode baixar e ver o código; cada instalação usa o **próprio Telegram** (como o WhatsApp: mesmo app, login de cada um).
- **Download via terminal**: `irm https://raw.githubusercontent.com/GBVILLE/Archive/main/instalar.ps1 | iex`
- **Interface refeita**: tema neutro/profissional, menos gradiente roxo, controles mais densos, Opções em seções (uma por vez), sem barra flutuante de salvar (salva sozinho), sem anotações no meio da tela.
- **Atualização automática sem token** (repo público). Token fine-grained é opcional só para limite maior da API.

## O que há de novo na 1.4.2

- **Correção do sumiço após atualizar**: o nome de **arquivo** volta ao estável (`GBVILLE Archive`), porque o Windows não aceita o caractere `|` no nome de atalho/executável — por isso o 1.4.1 instalou o programa mas não criou atalho na Área de Trabalho/Menu Iniciar.
- O nome de **exibição** continua **GBVILLE | Archive 📂** na janela, bandeja, README e no “Apps instalados” do Windows.
- **G: só fica disponível com o app aberto e a unidade montada**; depois de reiniciar o PC, abra o GBVILLE | Archive 📂 e clique em **Montar** (ou deixe o app abrir sozinho).

## O que há de novo na 1.4.0

- **Outra nuvem (opcional)**: monte qualquer remoto compatível com o **rclone** — **Google Drive** (15 GB grátis, com a sua client_id), **Nextcloud** (o seu próprio servidor), **Backblaze B2**, OneDrive… — como uma letra extra do Windows. É uma unidade **crua**: os arquivos ficam exatamente onde estão na nuvem, sem índice, sync nem canais do GBVILLE | Archive 📂. Abre o assistente do rclone pelo próprio app (Opções → Outra nuvem → “Abrir assistente rclone…”); o app testa a conexão, monta e desmonta. **Não serve para rodar jogos/DAWs** — é disco virtual como todos; o ganho real: **upload retomável de arquivos grandes** e nuvem de verdade a custo zero.
- **Transferências gigantes EM PARALELO**: as partes de ~1,9 GB passam a subir **3 de cada vez** (era uma por uma, uma fila lenta) pelo caminho da unidade **e** pela Transferência direta. Para arquivos grandes, a espera pode cair bastante — mas nada ultrapassa o teto da sua internet nem a velocidade do lado da nuvem.
- **Desligar com segurança**: a pergunta de confirmação na saída agora mostra **quantos GB faltam subir** para o Telegram antes de realmente sair.
- **Nome padronizado** daí onde der: GBVILLE | Archive 📂 sempre com maiúsculas, traço e emoji — é a identidade do programa.

> Limites honestos: o jogo/DAW **não** roda de nuvem virtual nenhum (nem desta). O Google Drive exige a sua própria client_id do Google Cloud Console (15 GB grátis; sem ela o pedido de API cai num limite compartilhado). E a velocidade máxima ainda é a da sua conexão — o paralelismo ajuda, não faz milagre.

## O que há de novo na 1.0.5

- **A unidade caiu? O app agora avisa de verdade.** Se a letra sumir do Windows (cópia interrompida/travada), a Visão geral e a bandeja avisam, e o app **remonta sozinho** (até 3 tentativas; desligável em Opções → Unidade e cache). Antes, a tela dizia “montado” e a unidade não existia.
- **Opções reorganizadas por seção** (Geral · Unidade e cache · Transferência direta · Disco e limpeza · Atualizações · Conta e dados), com atalhos no topo e barra de salvar fixa — antes era uma pilha única de opções.
- **Visão geral com hierarquia**: alerta de queda em destaque, ações rápidas (Enviar arquivos · Limpar o C: · Sincronizar), números e transferências em seguida.
- **Barra lateral com grupos** (Seu acervo / Sistema) e ícones por seção.
- **Timeout HTTP da unidade ampliado (2 min → 30 min)**: cópias grandes pela unidade tinham mais chance de terminar. Ainda assim, **arquivo gigante? Use Opções → Transferência direta** — copiar e colar na G: pela janela é o caminho errado (o arquivo inteiro precisa subir ao Telegram antes da unidade responder).
- **Estados vazios com contexto**, foco visível mantido, prefers-reduced-motion respeitado.

## Recursos

- **Sem chave embutida**: o app não traz api_id/api_hash de ninguém. Na primeira abertura, você cola a sua própria chave do [my.telegram.org](https://my.telegram.org) (fica cifrada no seu PC pelo Windows).
- **Sem promoção**: nenhuma abertura automática de páginas e nenhum link de divulgação na interface.
- **Arte e nome próprios** (logos em `assets/gb.svg` e `assets/archive.svg`).
- **Unidade G:** (antes era T:).
- **Build auditável**: o executável é gerado pelo GitHub Actions a cada push, com **SHA-256 publicado** nos logs, nos artifacts e nas releases. Você confere o hash antes de rodar.
- **Atualização automática**: o app confere a release pública ao abrir e instala sozinho a versão nova. Sem token por padrão; token fine-grained é opcional só para limite maior da API do GitHub.

## Uso com família / outras contas Windows

Funciona como o WhatsApp: **o app é o mesmo; o login é de cada um**.

1. Instale em cada PC ou em cada conta Windows que for usar.
2. Cada pessoa entra com o **próprio Telegram**.
3. Cada pessoa cria a própria chave em [my.telegram.org](https://my.telegram.org) (grátis, 1 minuto).
4. Cada instalação cria o seu próprio canal privado; nada é compartilhado automaticamente entre vocês.

Isso **não** cria um Archive compartilhado. Para uma pasta compartilhada de verdade, use **Opções → Outra nuvem** com um Google Drive/Nextcloud compartilhado.

## Como funciona (resumo)

1. Você faz login no Telegram por QR Code ou telefone (a sessão fica só no seu PC).
2. O app cria o canal privado **GBVILLE | Archive 📂** na sua conta.
3. A unidade **Archive (G:)** é montada com **rclone + WinFsp**. Cada arquivo vira mensagem no canal; arquivos maiores que 2 GB são divididos e emendados.
4. O índice (pastas/nomes) é um JSON salvo no próprio canal — dá pra usar em outro PC com a mesma conta.

Não é afiliado ao Telegram. O uso fica sujeito aos Termos do Telegram. Mantenha cópia do que é insubstituível em outro lugar.

## Requisitos

- Windows 10 ou 11 (64 bits)
- Conta do Telegram
- Chave de API própria (passo a passo abaixo)

## Passo a passo: sua chave do Telegram (1 vez só)

1. Abra https://my.telegram.org e entre com o seu número.
2. Vá em **API development tools** → **Create application** (nome e descrição quaisquer).
3. Copie o **api_id** (números) e o **api_hash** (32 caracteres).
4. Abra o GBVILLE | Archive 📂 → cole os dois na tela inicial → **Salvar e continuar**.
5. Pronto: a unidade **Archive (G:)** é montada e o canal privado é criado sozinho.

## Verificar o download (SHA-256)

No PowerShell (terminal, não editor):

```powershell
Get-FileHash "C:\caminho\GBVILLE-Archive-<versão>-instalador.exe" -Algorithm SHA256
```

Compare com o hash publicado na página da release (e impresso no log do build, passo "Hashes").

## Rodando em modo desenvolvedor (Windows)

```powershell
git clone https://github.com/GBVILLE/Archive.git
cd Archive
npm install
```

1. Baixe os componentes de apoio em `vendor/` (não vão para o repositório):
   - `vendor/rclone.exe` — https://rclone.org/downloads/ (Windows 64 bits)
   - `vendor/winfsp.msi` — https://github.com/winfsp/winfsp/releases (2.x)
2. `npm start` (desenvolvimento) · `npm test` (testes) · `npm run dist` (gera o instalador e o portátil em `dist\`)

## Estrutura

| Pasta / arquivo | O que é |
|---|---|
| `assets/gb.svg` | Logo oficial GB 📂 |
| `assets/archive.svg` | Logo do app 📂 |
| `main.js`, `preload.js` | processo principal do Electron, bandeja e ponte segura com a tela |
| `renderer/` | interface (HTML, CSS, JS) |
| `src/engine.js` | liga tudo: login, índice, servidor, montagem |
| `src/telegram.js` | conexão com o Telegram (GramJS), envio/leitura em pedaços |
| `src/webdav.js` | servidor WebDAV local que a unidade usa |
| `src/mount.js` | montagem com rclone + WinFsp (ou `net use`) |
| `src/index-store.js` | índice de pastas e arquivos |
| `src/atualizador.js` | atualização automática via releases públicas |
| `.github/workflows/build.yml` | build do Windows + SHA-256 + release em tags `v*` |

## Segurança e privacidade

- Tudo fica na **sua conta do Telegram** e no **seu PC**; não há servidor nosso no meio.
- Sessão cifrada pelo Windows (DPAPI, via `safeStorage`). Perdeu o PC? Encerre a sessão no celular em Configurações › Dispositivos.
- Sem telemetria. O app só fala com o Telegram e com o loopback do seu PC.
- Seu `api_hash` fica cifrado em `dados/config.json`; nunca é commitado nem vai em logs.
- Token das atualizações é opcional (só para rate limit maior). Fica cifrado no PC, nunca no repositório.

## Licença

MIT — veja [LICENSE](LICENSE). Avisos e componentes de terceiros: [LICENCA.txt](LICENCA.txt).

Usa: Electron (MIT), GramJS (MIT), rclone (MIT), WinFsp (GPLv3 com exceção FLOSS).

## Instalação via PowerShell

Repositório público — não precisa de token.

Rodado direto no PowerShell (Windows 10/11), ele busca a versão mais recente, confere o SHA-256 publicado e instala silenciosamente:

```powershell
irm https://raw.githubusercontent.com/GBVILLE/Archive/main/instalar.ps1 -Headers @{ Authorization = 'Bearer SEU_TOKEN' } | iex
```

ou baixe o arquivo `instalar.ps1` desta pasta e execute `.\instalar.ps1`. Sem token, a instalação normal continua sendo o instalador da página de Releases (abra o link, baixe o `-instalador.exe` e execute).
