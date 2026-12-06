# Disco G

Telegram vira uma unidade de disco no Windows (ex.: `T:`), com tudo guardado num canal privado da sua própria conta. Uso pessoal, repositório privado, chave própria: **nada de terceiros embutido no app**.

Derivado do **Xerife TeleDisco** (Criado por Xerife Tech), com as mudanças abaixo. Créditos mantidos em [LICENCA.txt](LICENCA.txt).

## ⬇ Baixar (só você vê — repositório privado)

1. Abra https://github.com/GBVILLE/disco-g/releases/latest
2. Em **Assets**, clique em `Disco-G-<versão>-instalador.exe` (instala e **se atualiza sozinho**) ou `Disco-G-<versão>-portatil.exe` (roda sem instalar).

Sem release ainda? Aba **Actions** → último build verde → **Artifacts** → `disco-g`.

## O que muda em relação ao original

- **Sem chave embutida**: o app não traz api_id/api_hash de ninguém. Na primeira abertura, você cola a sua própria chave do [my.telegram.org](https://my.telegram.org) (fica cifrada no seu PC pelo Windows).
- **Sem promoção**: removidos o auto-abrir do YouTube ao fechar, os links de canal/Telegram na interface e qualquer telefone/link de divulgação.
- **Arte e nome próprios**.
- **Build auditável**: o executável é gerado pelo GitHub Actions a cada push, com **SHA-256 publicado** nos logs, nos artifacts e nas releases. Você confere o hash antes de rodar.
- **Atualização automática**: o app confere o repositório privado ao abrir e instala sozinho a versão nova (precisa do seu token de leitura, veja Opções → Atualizações automáticas dentro do app).

## Como funciona (resumo)

1. Você faz login no Telegram por QR Code ou telefone (a sessão fica só no seu PC).
2. O app cria um canal privado **Disco G** na sua conta.
3. A unidade é montada com **rclone + WinFsp**. Cada arquivo vira mensagem no canal; arquivos maiores que 2 GB são divididos e emendados.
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
4. Abra o Disco G → cole os dois na tela inicial → **Salvar e continuar**.
5. Pronto: a unidade **Disco G (T:)** é montada e o canal privado é criado sozinho.


## Verificar o download (SHA-256)

No PowerShell (terminal, não editor):

```powershell
Get-FileHash "C:\caminho\Disco-G-1.0.0-instalador.exe" -Algorithm SHA256
```

Compare com o hash impresso no log do build (passo "Hashes") e nos artifacts.

## Rodando em modo desenvolvedor (Windows)

```powershell
git clone https://github.com/GBVILLE/disco-g.git
cd disco-g
npm install
```

1. Baixe os componentes de apoio em `vendor/` (não vão para o repositório):
   - `vendor/rclone.exe` — https://rclone.org/downloads/ (Windows 64 bits)
   - `vendor/winfsp.msi` — https://github.com/winfsp/winfsp/releases (2.x)
2. `npm start` (desenvolvimento) · `npm test` (testes) · `npm run dist` (gera o instalador e o portátil em `dist\`)

## Estrutura

| Pasta / arquivo | O que é |
|---|---|
| `main.js`, `preload.js` | processo principal do Electron, bandeja e ponte segura com a tela |
| `renderer/` | interface (HTML, CSS, JS) |
| `src/engine.js` | liga tudo: login, índice, servidor, montagem |
| `src/telegram.js` | conexão com o Telegram (GramJS), envio/leitura em pedaços |
| `src/webdav.js` | servidor WebDAV local que a unidade usa |
| `src/mount.js` | montagem com rclone + WinFsp (ou `net use`) |
| `src/index-store.js` | índice de pastas e arquivos |
| `.github/workflows/build.yml` | build do Windows + SHA-256 a cada push |

## Segurança e privacidade

- Tudo fica na **sua conta do Telegram** e no **seu PC**; não há servidor nosso no meio.
- Sessão cifrada pelo Windows (DPAPI, via `safeStorage`). Perdeu o PC? Encerre a sessão no celular em Configurações › Dispositivos.
- Sem telemetria. O app só fala com o Telegram e com o loopback do seu PC.
- Seu `api_hash` fica cifrado em `dados/config.json`; nunca é commitado nem vai em logs.

## Licença e créditos

Derivado de Xerife TeleDisco © 2026 Xerife Tech — veja [LICENCA.txt](LICENCA.txt). Uso pessoal; não vender nem redistribuir como se fosse o original.

Usa: Electron (MIT), GramJS (MIT), rclone (MIT), WinFsp (GPLv3 com exceção FLOSS).
