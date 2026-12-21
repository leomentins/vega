/**
 * tropeco.mjs — o tropeço da condução vira débito `ae-*` estruturado no ato (VEGA-42 T18, AC-VEGA42-7).
 *
 * Três pontos, todos paradas que chegaram ao operador pelo `perguntar` da condução:
 *   - `conserto-no-teto`: a espécie de protocolo que a condução conserta sozinha estourou o teto da fase;
 *   - `tentativa-falha-repetida`: a task bateu o teto de falhas (ou a terceira falha);
 *   - `parada-de-protocolo`: integridade da faixa, linhagem ou níveis, que protocolo nenhum conserta.
 *
 * O registro passa pelos 6 testes da porta (`porta-de-entrada.md`, ao lado do `estado.mjs`): é fato já
 * ocorrido (não há o que consertar na hora, a parada já aconteceu), alguém se machuca por não saber
 * (o passe, T19, lê a repetição), a severidade vem da contagem (`ocorrencias`), o que não se mediu
 * fica declarado no gatilho e o gatilho é observável (`estado.mjs ler --tipo debito`, campo
 * `gatilho.ocorrencias`). Mesmo ciclo e mesma espécie = mesmo id: a repetição acrescenta ocorrência.
 *
 * Só contagem e id opacos entram; todo texto passa pelo `phi` injetado (o recusador de paciente do projeto,
 * que lança; o corpo exportado não importa arquivo da Sistoli, VEGA-42 T38). Sem `phi` nada se grava (`phi-sem-gate`). Falha ao gravar
 * nunca interrompe o laço nem se engole: devolve `{ gravado: false, motivo }` e quem chama loga.
 * Corrida entre duas gravações pode perder um incremento: aceito e declarado no gatilho.
 */
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
/** A raiz do repositório a que este script pertence: o `estado.mjs` e o banco do harness são os dela, nunca os do cwd. */
export const RAIZ_DO_REPO = path.resolve(AQUI, "..", "..", "..", "..", "..");
const ESTADO_MJS = path.resolve(AQUI, "..", "..", "..", "..", "scripts", "estado", "estado.mjs");

export const ESCOPO_DO_TROPECO = "vega";
export const EVENTO_NAO_GRAVADO = "tropeco-nao-gravado";
export const MOTIVO_SOB_TESTE = "sob-runner-de-teste";

export const ESPECIES_DE_TROPECO = Object.freeze({
  "conserto-no-teto": Object.freeze({ motivos: ["entrada-invalida", "trazida-sem-conferencia", "marcador-invalido", "posse-alheia"], titulo: "o conserto de protocolo estourou o teto da fase e a parada chegou ao operador" }),
  "tentativa-falha-repetida": Object.freeze({ motivos: ["teto-de-falhas", "teto-de-falhas-ambiente", "terceira-falha"], titulo: "a tentativa de task falhou até o teto e a parada chegou ao operador" }),
  "parada-de-protocolo": Object.freeze({ motivos: ["faixa-com-marca-da-conducao", "faixa-fora-do-marcador", "faixa-com-merge", "plano-divergente", "linhagem-ausente", "niveis-nao-tres", "teto-de-linhagem"], titulo: "a condução parou por protocolo que ela não conserta e a parada chegou ao operador" }),
});

/** A espécie do tropeço de uma saída da condução, ou `null` (só `perguntar` com motivo conhecido conta). */
export function especieDaSaida(saida) {
  if (saida?.acao !== "perguntar" || typeof saida.motivo !== "string") return null;
  for (const [especie, def] of Object.entries(ESPECIES_DE_TROPECO)) if (def.motivos.includes(saida.motivo)) return especie;
  return null;
}

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** O id determinístico: do ciclo e da espécie. */
export function idDoTropeco({ ciclo, especie }) {
  return `ae-tropeco-${slug(ciclo)}-${especie}`.slice(0, 127).replace(/-+$/, "");
}

function hojeBrt(agora) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(agora);
  const g = (t) => p.find((x) => x.type === t).value;
  return `${g("year")}-${g("month")}-${g("day")}`;
}

function estacaoDaMaquina() {
  const s = slug(os.hostname());
  return /^[a-z][a-z0-9-]{2,63}$/.test(s) ? s : "servidor";
}

/** O executor padrão: roda o `estado.mjs` do repositório; `executar(args, stdin)` → `{ status, stdout, stderr }`. */
export function executorPadrao(repo) {
  return (args, stdin) => {
    const r = spawnSync(process.execPath, [ESTADO_MJS, ...args], { cwd: repo, input: stdin, encoding: "utf8", timeout: 60_000 });
    return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.error ? String(r.error.message) : (r.stderr ?? "") };
  };
}

function lerLista(executar) {
  const r = executar(["ler", "--tipo", "debito", "--escopo", ESCOPO_DO_TROPECO, "--json"]);
  if (r.status !== 0) throw new Error(`ler saiu ${r.status}: ${String(r.stderr).trim().slice(0, 160)}`);
  const lista = JSON.parse(r.stdout);
  return Array.isArray(lista) ? lista : [];
}

function gatilho({ especie, ciclo, ocorrencias, motivos }) {
  return {
    texto: `Tropeço ${especie} no ciclo ${ciclo}: ${ocorrencias} ocorrência(s), motivos ${motivos.join(", ") || "n/d"}. Quem descobre: o passe de harness (T19) e quem lê \`estado.mjs ler --tipo debito --escopo ${ESCOPO_DO_TROPECO}\` (gatilho.ocorrencias >= 2 = repetição que o sim não pegou). Não medido: a causa de cada ocorrência; a contagem pode perder um incremento em gravações simultâneas (aceito).`,
    ocorrencias,
    motivos,
  };
}

/**
 * Grava (ou acrescenta ocorrência a) o débito do tropeço da saída. Nunca lança.
 * `{ gravado: true, id, ocorrencias, repetido }` ou `{ gravado: false, motivo }` (`sem-tropeco` = a saída não é um).
 */
export function registrarTropeco({ saida, ciclo, phi, repo = RAIZ_DO_REPO, executar: executarInjetado, agora = new Date(), env = process.env }) {
  const especie = especieDaSaida(saida);
  if (!especie) return { gravado: false, motivo: "sem-tropeco" };
  // Sob o runner de teste (`node --test` exporta NODE_TEST_CONTEXT, inclusive aos filhos), o executor padrão do banco
  // do harness NÃO corre: teste que não injeta o escritor não alcança o banco real (hotfix tropeco-teste-nao-grava-no-banco).
  if (executarInjetado === undefined && env.NODE_TEST_CONTEXT) return { gravado: false, motivo: MOTIVO_SOB_TESTE };
  const executar = executarInjetado ?? executorPadrao(repo);
  if (typeof phi !== "function") return { gravado: false, motivo: "phi-sem-gate" };
  try {
    const id = idDoTropeco({ ciclo, especie });
    const motivo = saida.motivo;
    phi({ ciclo, motivo, especie });
    const lista = lerLista(executar);
    const anterior = lista.find((x) => x?.id === id) ?? null;
    // Ocorrências que o registro recusou re-gravar no id aberto ficam em `duplicado-de`: contam, e dão id novo a cada uma.
    const duplicadas = lista.filter((x) => x?.superseded_by === id).length;
    const motivos = [...new Set([...(anterior?.gatilho?.motivos ?? []), motivo])];
    const ocorrencias = (Number(anterior?.gatilho?.ocorrencias) || (anterior ? 1 : 0)) + duplicadas + 1;
    const g = gatilho({ especie, ciclo, ocorrencias, motivos });
    phi({ gatilho: g.texto });
    const registro = {
      schema_version: 1,
      id,
      tipo: "debito",
      escopo: ESCOPO_DO_TROPECO,
      estado: "aberto",
      titulo: ESPECIES_DE_TROPECO[especie].titulo,
      proveniencia: { estacao: estacaoDaMaquina(), registrado_em: hojeBrt(agora), ciclo: slug(ciclo) },
      severidade: "baixa",
      gatilho: g,
    };
    let r = executar(["registrar", "--tipo", "debito", "--arquivo", "-"], JSON.stringify(registro));
    if (r.status !== 0 && anterior) {
      // O registro recusou o re-registro do id aberto: a ocorrência vai por id novo, `duplicado-de` o primeiro.
      const dup = { schema_version: 1, id: `${id}-oc${ocorrencias}`.slice(0, 127), tipo: "debito", escopo: ESCOPO_DO_TROPECO, estado: "duplicado-de", titulo: registro.titulo, proveniencia: registro.proveniencia, superseded_by: id };
      r = executar(["registrar", "--tipo", "debito", "--arquivo", "-"], JSON.stringify(dup));
      if (r.status !== 0) return { gravado: false, motivo: `registrar saiu ${r.status}: ${String(r.stderr).trim().slice(0, 160)}` };
      return { gravado: true, id: dup.id, ocorrencias, repetido: true, duplicadoDe: id };
    }
    if (r.status !== 0) return { gravado: false, motivo: `registrar saiu ${r.status}: ${String(r.stderr).trim().slice(0, 160)}` };
    return { gravado: true, id, ocorrencias, repetido: Boolean(anterior) };
  } catch (e) {
    return { gravado: false, motivo: String(e?.message ?? e).slice(0, 200) };
  }
}
