/**
 * cycle-yes.mjs — no modo novo, qual fase pediu o sim do ciclo (VEGA-38 T71). Um commit sem pai e de
 * árvore vazia em `refs/conducao-brief/<ciclo>/sim-do-ciclo`, criado com lease vazio: a primeira fase
 * fica, as outras esperam. Sem pai e sem arquivo, a varredura antes do push não lê o repositório nem
 * leva commit da linha. Não é prova do sim, que segue sendo a marca com a pergunta citada.
 */
import { scanBeforePush } from "./git-conducao.mjs";
import { tentarGit } from "./git-exec.mjs";

const refOf = (ciclo) => `refs/conducao-brief/${ciclo}/sim-do-ciclo`;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** A fase que pediu, ou `null` se ninguém pediu. Origin que não se lê lança: não é "ninguém". */
export function cycleYesHolder(repo, ciclo) {
  const read = (args, rede = false) => {
    const r = tentarGit(repo, args, { rede });
    if (r.status !== 0) throw new Error(`o pedido do sim do ciclo não se leu do origin: ${String(r.erro ?? "").split("\n")[0]}`);
    return r.saida.trim();
  };
  if (!read(["ls-remote", "origin", refOf(ciclo)], true)) return null;
  read(["fetch", "--no-tags", "--quiet", "origin", refOf(ciclo)], true);
  return /^Sim do ciclo pedido pela (F\d{1,2})$/.exec(read(["log", "-1", "--format=%s", "FETCH_HEAD"]))?.[1] ?? null;
}

/**
 * A fase que fica com a pergunta. A de fase que saiu do plano não segura ninguém. Falha em ler ou
 * gravar ⇒ `null`: a fase pergunta, como antes, e o stderr diz por quê.
 */
export function claimCycleYes({ repo, ciclo, phase, phases }) {
  try {
    const held = cycleYesHolder(repo, ciclo);
    if (held) return phases.includes(held) ? held : null;
    const commit = tentarGit(repo, ["commit-tree", EMPTY_TREE, "-m", `Sim do ciclo pedido pela ${phase}`]);
    if (commit.status !== 0) throw new Error("o commit do pedido não se criou");
    const sha = commit.saida.trim();
    scanBeforePush({ repo, tips: [sha] });
    if (tentarGit(repo, ["push", "--quiet", `--force-with-lease=${refOf(ciclo)}:`, "origin", `${sha}:${refOf(ciclo)}`], { rede: true }).status === 0) return phase;
    // Perdeu a corrida ou o push falhou: quem vale é o que o origin disser.
    const now = cycleYesHolder(repo, ciclo);
    if (now) return phases.includes(now) ? now : null;
    throw new Error("o push do pedido falhou");
  } catch (e) {
    process.stderr.write(`conducao: o pedido do sim do ciclo não se gravou (${String(e?.codigo ?? e?.message ?? e).split("\n")[0]}): a ${phase} pergunta assim mesmo\n`);
    return null;
  }
}
