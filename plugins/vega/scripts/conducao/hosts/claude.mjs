/**
 * claude.mjs — o adaptador de host do Claude (VEGA-43 T14, D-VEGA43-8).
 *
 * Implementa a porta devolvendo CHAMADAS DE FERRAMENTA ao agente, pelas mesmas ferramentas de sessão
 * de hoje (`create_session`, `send_message`, `list_events`, `archive_session`): é o que mantém a
 * barra de sessões igual. Puro: não chama nada, só descreve a chamada.
 */

import { exigirAdaptador } from "./porta.mjs";

const comValor = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null));

const claude = {
  nome: "claude",
  // O conector de hoje dá os cinco campos.
  naoDa: [],
  // A pasta de configuração do projeto neste host, e o sinal de que o processo roda dentro dele.
  pastaDeConfig: ".claude",
  presente: (env) => env.CLAUDECODE === "1",
  abrir: ({ acao, nonce, pedido, pasta, modelo, esforco }) => comValor({ ferramenta: "create_session", acao, nonce, argumento: pedido, pasta, modelo, esforco }),
  acompanhar: ({ id, estado }) => comValor({ ferramenta: "list_events", argumento: { session_id: id, kinds: ["result"], limit: 100 }, estado }),
  avisar: ({ acao, nonce, id, mensagem }) => comValor({ ferramenta: "send_message", acao, nonce, argumento: mensagem, sessao: id }),
  encerrar: ({ acao, nonce, id }) => comValor({ ferramenta: "archive_session", acao, nonce, argumento: id }),
};

export const hostClaude = exigirAdaptador(Object.freeze(claude));
