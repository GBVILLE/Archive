'use strict';
// Chave do app no Telegram (api_id/api_hash de my.telegram.org).
// Nada embutido no build: cada usuário usa a SUA chave.
// Ela fica cifrada em dados/config.json pelo Windows (safeStorage).
// Útil para automação/CI: defina DISCOG_API_ID e DISCOG_API_HASH no ambiente.
function lerChave() {
  if (process.env.DISCOG_API_ID && process.env.DISCOG_API_HASH) {
    return { apiId: String(process.env.DISCOG_API_ID), apiHash: String(process.env.DISCOG_API_HASH) };
  }
  return null;
}
module.exports = { lerChave };
