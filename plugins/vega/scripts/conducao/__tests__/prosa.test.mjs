/**
 * Prosa viva da condução (VEGA-29 T23 e T24, AC-VEGA29-10): a skill, o contrato
 * genérico, o brief da operária e o INSTALL dos hooks falam do papel, nunca da
 * pessoa, e não carregam história.
 *
 * - Tamanho: a soma das palavras dos dois corpos (sem o frontmatter, contadas
 *   como o `wc -w`) fica na faixa; acima dela o texto voltou a inchar, abaixo
 *   dela algo do laço saiu sem destino. Só a skill e o contrato contam: o brief
 *   e o INSTALL passam pela mesma régua de pessoa e de história, sem faixa.
 * - Pessoa: nenhum nome nem handle de operador que o projeto declara em
 *   `.altair/adaptador.json`, nem nome de quem decide fora da condução — sem
 *   distinguir maiúscula de minúscula (flag `iu`).
 * - História: nenhuma data, nenhum id de decisão ou de ciclo, nenhuma citação
 *   de ruling. A história fica com o projeto de origem; o que é
 *   de um projeto, na página dele (o campo `pagina` da declaração).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.resolve(AQUI, "..", "..", "..");
const TEXTOS = ["skills/conducao/SKILL.md", "skills/conducao/references/contrato.md"];
const COM_A_REGUA = [...TEXTOS, "skills/troca/SKILL.md", "skills/conducao/references/brief-operaria.md", "INSTALL.md"];
/** As declarações que as suítes leem: o projeto de teste e o projeto de exemplo do plugin. */
const DECLARACOES = [path.resolve(AQUI, "fixtures", "projeto-de-teste", ".altair", "adaptador.json"), path.resolve(RAIZ, "exemplo", ".vega", "declaracao.json")];
// Teto ao medido na VEGA-19 T43 (a skill e o contrato com o re-plano que segue sozinho): 6670 palavras.
// Hotfix vega-conducao-niveis: a condução em 3 níveis (papel novo, a pergunta dos níveis e o
// `pedir-herdeira`, a ordem do fechar-ciclo em 3 níveis) somou 275 palavras à skill, com o corpo
// da maestra em references/maestra.md, fora da soma: 6661 → 6936 medidas. Teto ao medido.
// Hotfix vega-maestra-leva-pergunta: em 3 níveis o operador responde na sessão da maestra (o papel
// na tabela, a linha da §Três níveis, o ponteiro da §3.1 e a regra do send_message) somou 30
// palavras, com o passo a passo em references/maestra.md §A pergunta: 6936 → 6966. Teto ao medido.
// Hotfix vega-troca-assumir-adota-sozinho: o preparo sozinho do `assumir` e o ponteiro das duas
// ordens curtas da troca de conta somaram 28 palavras à skill, com o passo a passo em
// references/maestra.md §Troca de conta, fora da soma: 6959 → 6987. Teto ao medido.
// Hotfix vega-nomes-de-sessao: o `abrir` devolve o `nome` da operária, e a skill manda usá-lo
// como título do create_session (5 palavras): 6987 → 6992. Teto ao medido.
// Hotfix publicacao-pela-maestra: em 3 níveis a publicação é da maestra (a linha da Condutora no
// contrato dividida por níveis e o subpasso Publicar da skill), com o passo a passo em
// references/maestra.md §O laço, fora da soma: 6992 → 7021. Teto ao medido.
// Hotfix conducao-paradas-fabricadas (ATRM-60 D39/D41): a linha do caso `migration-renumerada` no
// contrato, que o trazer grava byte a byte (16 palavras): 7021 → 7037. Teto ao medido.
// Hotfix conducao-trazer-ponta-de-outro-ciclo: o item do `trazer` para a ponta de outro ramo que o
// plano da task nomeia, com o detalhe (marca, trailer, leitores) em scripts/conducao/contrato-atual.md,
// fora da soma, e o que o `--aprovado` cobre na pergunta da faixa (66 palavras): 7037 → 7103. Teto ao medido.
// Hotfix trazer-sem-pergunta: o trazer avisa em vez de perguntar, e sai a prosa do `--aprovado`
// e da tela dos Steps: 7103 → 7075. Teto ao medido.
// VEGA-40 T5: o `abrir` e a `criar-condutora` levam o esforço junto do modelo, e a vigia reabre um
// degrau acima até a terceira falha (3 palavras líquidas), absorvido junto com o main: 7075 → 7078. Teto ao medido.
// Folga declarada (hotfix passagem-a-herdeira): o teto estava no medido exato, e qualquer nota somava e quebrava.
// 28 = mediana dos sete acréscimos líquidos registrados acima (30, 28, 5, 29, 16, 66, 3), sem a introdução do
// papel de 3 níveis (275) e sem a poda (-28): 7078 + 28 = 7106. Daqui em diante o teto sobe ao medido + 28.
// Hotfix conducao-prazo-com-progresso: o campo `andamentoEm` da filha na entrada (18 palavras): 7106 → 7124; teto ao medido + 28 = 7152.
// T36 (VEGA-42): a tentativa refeita por rebase sobre a cópia do ramo, na skill (22 palavras): 7124 → 7176 (a conta da skill 7148 + 28 de antes já passava do teto); teto ao medido + 28 = 7204.
// Hotfix vega-sessao-da-marca: a conferência grava a sessão da operária, nunca a de quem conduz, e o
// `corrigir-sessao` (46 palavras): 7151 → 7197; teto ao medido + 28 = 7225.
// Mescla da main no ramo da VEGA-42: as duas notas acima somadas medem 7239; teto ao medido + 28 = 7267.
// VEGA-44 T44: o CI devido entre fases (vereditos novos da entrada, os ramos do `encerrar-sessao`, o
// `consertar-ci` e o carimbo do push antecipado, e a regra no contrato): 7214 → 7505; teto ao medido + 28 = 7533.
const FAIXA = { min: 5500, max: 7533 };
// Gente que decide fora da condução e não é operador declarado.
const OUTRAS_PESSOAS = ["Fulano", "Beltrano"];

const ler = (rel) => readFileSync(path.join(RAIZ, rel), "utf8");

/** Separa o frontmatter (`---` … `---` no topo) do corpo. */
export function partes(texto) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(texto);
  return m ? { frontmatter: m[1], corpo: texto.slice(m[0].length) } : { frontmatter: "", corpo: texto };
}

export function palavras(texto) {
  return texto.split(/\s+/).filter(Boolean).length;
}

function nomesDeclarados() {
  // A declaração do `.vega/` traz o adaptador em `conducao`; a do `.altair/` é o próprio adaptador.
  const operadores = DECLARACOES.flatMap((f) => {
    const d = JSON.parse(readFileSync(f, "utf8"));
    return (d.conducao ?? d).operadores;
  });
  return [...operadores.flatMap((o) => [o.nome, o.handle]), ...OUTRAS_PESSOAS];
}

const escapar = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const HISTORIA = [
  ["data", /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/],
  ["data ISO", /\b\d{4}-\d{2}-\d{2}\b/],
  ["ruling", /\bruling\b/i],
  ["id de decisão", /\bD-[A-Z0-9]+-\d+\b/],
  ["id de ciclo", /\b[A-Z]{2,6}-\d+\b/],
  ["item de gate", /\b(?:F\d+\.\d+[a-z]?|\d+\.\d+[a-z])\b/],
];

/** Achados de pessoa e de história num texto; vazio = texto vivo limpo. */
export function achados(texto, nomes) {
  const { corpo } = partes(texto);
  const saida = [];
  for (const nome of nomes) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_-])${escapar(nome)}(?![\\p{L}\\p{N}_-])`, "iu");
    const m = re.exec(texto);
    if (m) saida.push(`pessoa ${JSON.stringify(nome)}: …${texto.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
  }
  for (const [tipo, re] of HISTORIA) {
    const m = re.exec(corpo);
    if (m) saida.push(`${tipo} ${JSON.stringify(m[0])}: …${corpo.slice(Math.max(0, m.index - 30), m.index + 30)}…`);
  }
  return saida;
}

test("skill e contrato somam palavras dentro da faixa", () => {
  const contagem = TEXTOS.map((rel) => [rel, palavras(partes(ler(rel)).corpo)]);
  const soma = contagem.reduce((s, [, n]) => s + n, 0);
  assert.ok(soma >= FAIXA.min && soma <= FAIXA.max, `soma ${soma} fora de ${FAIXA.min}–${FAIXA.max}: ${JSON.stringify(contagem)}`);
});

test("skill, contrato, brief e INSTALL não citam pessoa nem história", () => {
  const nomes = nomesDeclarados();
  assert.ok(nomes.length >= OUTRAS_PESSOAS.length + 2, "a declaração do projeto não trouxe operador");
  for (const rel of COM_A_REGUA) assert.deepEqual(achados(ler(rel), nomes), [], rel);
});

test("o detector acha o que procura (contraprova)", () => {
  const nomes = ["Fulana", "fulana99"];
  const limpo = "---\nupdated: 2026-01-01\n---\n\nO operador dá o sim, num turno dele.\n";
  assert.deepEqual(achados(limpo, nomes), []);
  for (const sujo of [
    "a Fulana deu o sim",
    "a fulana deu o sim",
    "como pediu FULANA99",
    "como pediu fulana99",
    "decidido em 23/10",
    "medido em 2026-10-23",
    "pelo ruling da fase",
    "ver D-ABC12-3",
    "como no VEGA-22",
    "item F4.17 da sessão",
    "o 18.4a mandou",
  ])
    assert.equal(achados(sujo, nomes).length, 1, sujo);
  assert.equal(palavras("um  dois\ntrês\tquatro"), 4);
  assert.deepEqual(partes(limpo).frontmatter, "updated: 2026-01-01");
});
