/**
 * saber-da-maestra.mjs — o que a maestra sabe e o plano não guarda, fora da sessão dela
 * (VEGA-43 T18, D-VEGA43-13).
 *
 * Um arquivo do ramo do ciclo, `<pasta do canonico>/notes/saber-da-maestra.md`, uma entrada por
 * linha, que qualquer agente lê ao retomar. Só ids e decisões: o texto passa pelo gate de PHI do
 * projeto quando ele declara um.
 *
 *   gravar  acrescenta a entrada, commita só esse arquivo e sobe a cópia do ciclo (cerca da posse)
 *   ler     lê do commit (`--ref`, default HEAD), nunca da árvore de trabalho; não exige posse
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pecasDoConsentimento } from "./consentimento.mjs";
import { git, tentarGit } from "./git-exec.mjs";
import { comCopia, exigirPosse, trailerDoCiclo } from "./git-conducao.mjs";
import { ErroPlano, caminhoDoCanonico } from "./ler-plano.mjs";

export const NOME_DO_SABER = "saber-da-maestra";
const ENTRADA_RE = /^- (\S+) · (.+)$/;

/** O caminho do arquivo, relativo à raiz, pela pasta do canonico no commit `ref`. */
export function caminhoDoSaber(repo, ref, ciclo) {
  return path.posix.join(path.posix.dirname(caminhoDoCanonico(repo, ref, ciclo)), "notes", `${NOME_DO_SABER}.md`);
}

/** O texto do arquivo no commit `ref`; `""` quando ele ainda não existe. Outra falha do git sobe. */
function textoNoCommit(repo, ref, caminho) {
  if (!git(repo, ["ls-tree", "--name-only", ref, "--", caminho])) return "";
  return git(repo, ["show", `${ref}:${caminho}`], { cru: true });
}

function entradas(texto) {
  return texto
    .split("\n")
    .map((l) => ENTRADA_RE.exec(l))
    .filter(Boolean)
    .map((m) => ({ quando: m[1], texto: m[2] }));
}

function exigirSemPhi({ repo, ciclo, texto, pecas }) {
  const { phi, falha } = pecas ?? pecasDoConsentimento(repo);
  // Gate declarado que não carrega não vira "sem filtro".
  if (falha?.codigo === "adaptador-nao-carrega") throw new ErroPlano("phi-sem-gate", `${falha.mensagem}: sem o gate de PHI nada se grava`);
  if (typeof phi !== "function") return;
  const v = phi({ ciclo, fase: "", task: "", motivo: "", corpo: texto });
  if (!v || v.recusar !== false) throw new ErroPlano("saber-com-phi", `texto recusado pelo gate de PHI do projeto: ${v?.mensagem ?? "forma desconhecida"} — só ids e decisões`);
}

export function lerSaber({ repo, ciclo, ref = "HEAD" }) {
  if (tentarGit(repo, ["rev-parse", "--verify", "-q", `${ref}^{commit}`]).status !== 0)
    throw new ErroPlano("ref-ausente", `${ref} não é um commit desta árvore: busque-o antes de ler`);
  const caminho = caminhoDoSaber(repo, ref, ciclo);
  return { acao: "saber-lido", ciclo, arquivo: caminho, saber: entradas(textoNoCommit(repo, ref, caminho)) };
}

export function gravarSaber({ repo, ciclo, texto, agora = new Date(), pecas = null }) {
  // Uma entrada por linha: quebra de linha vira espaço.
  const linha = String(texto ?? "").replace(/\s+/g, " ").trim();
  if (!linha) throw new ErroPlano("uso", "saber gravar exige --texto <o que a maestra sabe>");
  exigirSemPhi({ repo, ciclo, texto: linha, pecas });
  exigirPosse({ repo, ciclo });
  const caminho = caminhoDoSaber(repo, "HEAD", ciclo);
  const atual = textoNoCommit(repo, "HEAD", caminho);
  if (entradas(atual).some((e) => e.texto === linha)) return comCopia(repo, ciclo, { acao: "saber-ja-gravado", ciclo, arquivo: caminho });
  if (tentarGit(repo, ["diff", "--cached", "--quiet"]).status !== 0) throw new ErroPlano("indice-sujo", "há mudança no índice: o commit do saber leva só o arquivo dele");
  if (git(repo, ["status", "--porcelain", "--", caminho])) throw new ErroPlano("saber-sujo", `${caminho} tem mudança fora de commit: gravar por cima a perderia ou a levaria junto`);

  const instante = agora.toISOString();
  const base =
    atual ||
    [
      "---",
      `id: ciclo/${ciclo}/notes/${NOME_DO_SABER}`,
      "type: ciclo-nota",
      `cycle: ${ciclo}`,
      `opened: ${instante.slice(0, 10)}`,
      "---",
      "",
      `# O que a maestra sabe — ${ciclo}`,
      "",
      "",
    ].join("\n");
  const absoluto = path.join(repo, caminho);
  mkdirSync(path.dirname(absoluto), { recursive: true });
  writeFileSync(absoluto, `${base.replace(/\n*$/, "\n")}${entradas(base).length ? "" : "\n"}- ${instante} · ${linha}\n`);
  git(repo, ["add", "--", caminho]);
  const trailers = Object.entries(trailerDoCiclo(repo, ciclo)).map(([k, v]) => `${k}: ${v}`);
  git(repo, ["commit", "-q", "-m", "Conducao: saber gravado", ...(trailers.length ? ["-m", trailers.join("\n")] : [])]);
  return comCopia(repo, ciclo, { acao: "saber-gravado", ciclo, arquivo: caminho, sha: git(repo, ["rev-parse", "HEAD"]) });
}
