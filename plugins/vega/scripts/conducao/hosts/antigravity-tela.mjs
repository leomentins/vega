/**
 * antigravity-tela.mjs — dirige a tela do aplicativo do Antigravity pela porta de depuração
 * (VEGA-43 T29, D-VEGA43-17).
 *
 * Processo à parte porque os verbos da porta são síncronos: o adaptador o chama por `spawnSync` com
 * o pedido em JSON no stdin, e lê uma linha JSON no stdout. Fala com a página pelo `WebSocket` do
 * Node (CDP), por `127.0.0.1` (a ponta local do túnel). Elemento ausente sai com motivo, nunca segue.
 *
 * Os `data-testid` e os rótulos são os lidos no app 2.43.0 nas medidas de 23/12
 * (`notes/medida-app-antigravity-20261223.md`, `medida-app-T28.md` e `app-real-T32.md`). O app segue
 * o idioma do Windows: vale inglês e português, comparados pela forma de `semEnfeite`. Sem o painel
 * de uso (seletor de modelo → "View Usage" / "Ver uso") a cota sai desconhecida, e a condução
 * pergunta.
 */

import { pathToFileURL } from "node:url";

export const SELETORES = Object.freeze({
  nova: '[data-testid="new-conversation-button"]',
  projeto: '[data-testid="project-selector-trigger"]',
  modelo: '[data-testid="model-selector-trigger"]',
  permissao: '[data-testid="permissions-selector-trigger"]',
  caixa: '[data-testid="agent-input-box"] [contenteditable="true"],[data-testid="agent-input-box"] textarea',
  cancelar: '[data-testid="input-cancel-button"]',
  linha: '[data-testid="conversation-row-sidebar"]',
  arquivar: '[data-testid="conversation-archive-button"]',
  opcao: '[role="option"],[role="menuitem"],[role="menuitemradio"],[data-radix-popper-content-wrapper] *',
  painelDeCota: '[data-testid="model-quota-panel"],[data-testid*="usage"],[role="dialog"]',
  atualizarCota: '[aria-label="Atualizar plano e cota"],[data-testid="model-quota-panel"] button[aria-label*="efresh"],[data-testid*="usage"] button[aria-label*="efresh"],[role="dialog"] button[aria-label*="efresh"]',
});

/** O número do painel chega atrasado (T28): respiro depois do botão de atualizar, a medir na T32. */
const RESPIRO_DA_COTA_MS = 2_000;
const RESPIRO_DO_MENU_MS = 500;

/** A espera por elemento; a medida de 23/12 teve 2 a 4 s do clique ao id, e o teto dobra os 4 s do pior caso duas vezes. */
export const PRAZO_DO_ELEMENTO_MS = 16_000;

/** O que o app em português escreve no lugar do nome que o adaptador pede. */
const EM_INGLES = Object.freeze({ alto: "high", medio: "medium", baixo: "low", automatico: "auto" });
const semEnfeite = (t) =>
  String(t ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\b(alto|medio|baixo|automatico)\b/g, (p) => EM_INGLES[p])
    .replace(/[^a-z0-9]/g, "");
/** `Select model, current: Gemini Helium High` (ou `…, atual: Gemini Helium Alto`) → `geminiheliumhigh`. */
export const atualDoRotulo = (rotulo) => semEnfeite(String(rotulo ?? "").split(/(?:current|atual):/i).pop());

class ErroTela extends Error {
  constructor(codigo, mensagem) {
    super(mensagem);
    this.codigo = codigo;
  }
}
const falhar = (codigo, mensagem) => {
  throw new ErroTela(codigo, mensagem);
};

const dormir = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Roda na página: os elementos visíveis do seletor, com o rótulo, o texto e o centro. */
function naPagina(seletor) {
  return [...document.querySelectorAll(seletor)]
    .map((e, indice) => {
      const r = e.getBoundingClientRect();
      return { indice, visivel: r.width > 0 && r.height > 0, x: r.x + r.width / 2, y: r.y + r.height / 2, rotulo: e.getAttribute("aria-label") || e.innerText || "", texto: e.innerText || "" };
    })
    .filter((e) => e.visivel);
}

async function conectar(porta) {
  let alvos;
  try {
    alvos = await (await fetch(`http://127.0.0.1:${porta}/json/list`, { signal: AbortSignal.timeout(PRAZO_DO_ELEMENTO_MS) })).json();
  } catch (e) {
    falhar("porta-fechada", `a porta de depuração ${porta} não respondeu: ${String(e.message).slice(0, 120)}`);
  }
  const alvo = alvos.find((a) => a.type === "page" && /^http:\/\/127\.0\.0\.1[:/]/.test(a.url));
  if (!alvo) falhar("sem-pagina", "a porta de depuração não tem a página do aplicativo");
  // O endereço que a página anuncia é o do PC: vale só o caminho, na ponta local do túnel.
  const ws = new WebSocket(`ws://127.0.0.1:${porta}${new URL(alvo.webSocketDebuggerUrl).pathname}`);
  await new Promise((ok, erro) => {
    ws.addEventListener("open", ok, { once: true });
    ws.addEventListener("error", () => erro(new ErroTela("sem-pagina", "o WebSocket da página não abriu")), { once: true });
  });
  const espera = new Map();
  let proximoId = 0;
  ws.addEventListener("message", (m) => {
    const r = JSON.parse(m.data);
    espera.get(r.id)?.(r);
    espera.delete(r.id);
  });
  const chamar = (method, params = {}) =>
    new Promise((ok, erro) => {
      const id = ++proximoId;
      const prazo = setTimeout(() => erro(new ErroTela("pagina-muda", `a página não respondeu a ${method}`)), PRAZO_DO_ELEMENTO_MS);
      espera.set(id, (r) => {
        clearTimeout(prazo);
        if (r.error || r.result?.exceptionDetails) erro(new ErroTela("pagina-recusou", `${method}: ${r.error?.message ?? r.result.exceptionDetails.text}`));
        else ok(r.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  // A janela abre minimizada e, assim, a página não desenha: os menus não fecham e o painel de uso não
  // aparece. A emulação de foco a mantém desenhando enquanto a conexão durar.
  await chamar("Emulation.setFocusEmulationEnabled", { enabled: true });
  return { chamar, fechar: () => ws.close() };
}

function pagina({ chamar }, prazoMs) {
  const avaliar = async (expressao) => (await chamar("Runtime.evaluate", { expression: expressao, returnByValue: true, awaitPromise: true })).result.value;
  const todos = (seletor) => avaliar(`(${naPagina})(${JSON.stringify(seletor)})`);

  async function esperar(fn, codigo, motivo) {
    const limite = Date.now() + prazoMs;
    for (;;) {
      const r = await fn();
      if (r) return r;
      if (Date.now() > limite) falhar(codigo, motivo);
      await dormir(100);
    }
  }
  const um = (nome) => esperar(async () => (await todos(SELETORES[nome])).at(-1), "elemento-ausente", `elemento ausente na tela: ${nome} (${SELETORES[nome]})`);

  async function clicarEm({ x, y }) {
    // O ponteiro chega antes: item de menu que abre painel não responde a clique sem ele.
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await chamar("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  }
  const clicar = async (nome) => clicarEm(await um(nome));

  const tecla = async (key, code, windowsVirtualKeyCode, text) => {
    await chamar("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, ...(text ? { text } : {}) });
    await chamar("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
  };

  const rotulo = async (nome) => atualDoRotulo((await um(nome)).rotulo);

  /** Abre o seletor e clica a opção cujo texto começa por `valor`; a releitura do rótulo é quem prova. */
  async function escolher(nome, valor, codigo) {
    const alvo = semEnfeite(valor);
    if ((await rotulo(nome)) === alvo) return;
    await clicar(nome);
    const opcao = await esperar(async () => (await todos(SELETORES.opcao)).filter((o) => semEnfeite(o.texto).startsWith(alvo)).at(-1), codigo, `a opção ${JSON.stringify(valor)} não está no seletor de ${nome}`);
    await clicarEm(opcao);
    await esperar(async () => (await rotulo(nome)) === alvo, codigo, `o seletor de ${nome} não ficou em ${JSON.stringify(valor)}`);
  }

  async function conferir({ projeto, modelo, modo }) {
    for (const [nome, valor, codigo] of [["projeto", projeto, "fora-do-projeto"], ["modelo", modelo, "modelo-errado"], ["permissao", modo, "sem-auto"]]) {
      if (valor === undefined) continue;
      const atual = await rotulo(nome);
      if (atual !== semEnfeite(valor)) falhar(codigo, `${nome} na tela é ${JSON.stringify(atual)}, não ${JSON.stringify(valor)}: nada enviado`);
    }
  }

  const idDaRota = async () => /^\/c\/([0-9a-f-]{8,})/.exec(await avaliar("location.pathname"))?.[1] ?? null;

  async function irPara(id) {
    await avaliar(`history.pushState({},"",${JSON.stringify(`/c/${id}`)});dispatchEvent(new PopStateEvent("popstate"));true`);
    await esperar(async () => (await idDaRota()) === id, "conversa-ausente", `a conversa ${id} não abriu`);
    await um("caixa");
  }

  return { avaliar, todos, um, clicar, clicarEm, tecla, escolher, conferir, idDaRota, irPara, esperar };
}

const OPERACOES = {
  /** Conversa nova com projeto, modelo e modo escolhidos e relidos. Não envia. */
  async escolher(p, { projeto, modelo, modo }) {
    await p.clicar("nova");
    await p.escolher("projeto", projeto, "fora-do-projeto");
    await p.escolher("modelo", modelo, "modelo-errado");
    await p.escolher("permissao", modo, "sem-auto");
    await p.conferir({ projeto, modelo, modo });
    return {};
  },

  /** Encerra o aplicativo inteiro: fechar a janela só o manda para a bandeja. */
  async fechar(p) {
    // A conexão cai junto com o app, e a resposta pode não chegar.
    await Promise.race([p.chamar("Browser.close").catch(() => {}), dormir(RESPIRO_DA_COTA_MS)]);
    return {};
  },

  /** Abre o painel de uso, atualiza e devolve o texto dele. Não envia nada. */
  async cota(p) {
    await p.clicar("modelo");
    try {
      // No app, o botão de atualizar fica no cabeçalho do seletor e clicar nele fecha o painel: vai antes.
      const atualizarSeHouver = async () => {
        const botao = (await p.todos(SELETORES.atualizarCota)).at(-1);
        if (!botao) return false;
        await p.clicarEm(botao);
        await dormir(RESPIRO_DA_COTA_MS);
        return true;
      };
      const verUso = () => p.esperar(async () => (await p.todos(SELETORES.opcao)).filter((o) => /^(viewusage|veruso)/.test(semEnfeite(o.texto))).at(-1), "cota-ilegivel", "o seletor de modelo não tem o painel de uso");
      await verUso();
      const antes = await atualizarSeHouver();
      await p.clicarEm(await verUso());
      // Todos os trechos do painel: cada limite pode ser um elemento, e vale o menor. Enquanto ele
      // diz que está atualizando, o número é o velho.
      const painel = () => p.esperar(async () => (await p.todos(SELETORES.painelDeCota)).map((e) => e.texto).filter((t) => t.includes("%") && !/atualizando|refreshing/i.test(t)).join("\n"), "cota-ilegivel", "o painel de uso não mostrou percentual");
      await painel();
      // Onde o botão mora dentro do painel, só agora ele existe.
      const atualizado = antes || (await atualizarSeHouver());
      return { texto: await painel(), atualizado };
    } finally {
      // O primeiro fecha o painel de uso; o segundo, o seletor.
      await p.tecla("Escape", "Escape", 27);
      await p.tecla("Escape", "Escape", 27);
      // A animação de fechar precisa da página desenhando, o que acaba com a conexão.
      await dormir(RESPIRO_DO_MENU_MS);
    }
  },

  /** Digita e envia. Sem `id`, é a conversa nova que o `escolher` deixou pronta; com `id`, vai até ela. */
  async enviar(p, { id, texto, projeto, modelo, modo }) {
    if (id) await p.irPara(id);
    await p.conferir({ projeto: id ? undefined : projeto, modelo: id ? undefined : modelo, modo });
    await p.clicar("caixa");
    await p.chamar("Input.insertText", { text: texto });
    await p.tecla("Enter", "Enter", 13, "\r");
    if (id) return { id };
    const novo = await p.esperar(p.idDaRota, "sem-conversa", "o envio não abriu conversa (a rota não virou /c/<id>)");
    return { id: novo };
  },

  /** Cancela se estiver rodando. */
  async cancelar(p, { id }) {
    await p.irPara(id);
    const botao = (await p.todos(SELETORES.cancelar)).at(-1);
    if (!botao) return { rodava: false };
    await p.clicarEm(botao);
    await p.esperar(async () => !(await p.todos(SELETORES.cancelar)).length, "nao-cancelou", `a conversa ${id} continua rodando depois do cancelar`);
    return { rodava: true };
  },

  /** Arquiva pela linha da barra lateral que cita o id, ou pela que está marcada como a aberta. */
  async arquivar(p, { id }) {
    await p.irPara(id);
    const linha = `${SELETORES.linha}[aria-current],${SELETORES.linha}[aria-selected="true"],${SELETORES.linha}[data-selected="true"],${SELETORES.linha}:has([href*="${id}"])`;
    const achada = (await p.todos(linha)).at(-1);
    if (!achada) falhar("linha-nao-achada", `não achei a linha da conversa ${id} na barra lateral`);
    await p.chamar("Input.dispatchMouseEvent", { type: "mouseMoved", x: achada.x, y: achada.y });
    const botao = await p.esperar(async () => (await p.todos(SELETORES.arquivar)).filter((b) => Math.abs(b.y - achada.y) < 24).at(-1), "elemento-ausente", "elemento ausente na tela: arquivar");
    await p.clicarEm(botao);
    return {};
  },
};

export async function rodar({ porta, operacao, args = {}, prazoMs = PRAZO_DO_ELEMENTO_MS }) {
  if (!Number.isInteger(porta)) falhar("uso", "porta inválida");
  if (!Object.hasOwn(OPERACOES, operacao)) falhar("uso", `operação desconhecida: ${operacao}`);
  const conexao = await conectar(porta);
  try {
    const p = { ...pagina(conexao, prazoMs), chamar: conexao.chamar };
    return await OPERACOES[operacao](p, args);
  } finally {
    conexao.fechar();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let entrada = "";
  process.stdin.setEncoding("utf8");
  for await (const parte of process.stdin) entrada += parte;
  let saida;
  try {
    saida = { ok: true, ...(await rodar(JSON.parse(entrada))) };
  } catch (e) {
    saida = { ok: false, codigo: e.codigo ?? "tela", motivo: String(e.message).slice(0, 300) };
  }
  process.stdout.write(`${JSON.stringify(saida)}\n`, () => process.exit(saida.ok ? 0 : 1));
}
