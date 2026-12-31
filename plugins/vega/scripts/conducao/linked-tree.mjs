/**
 * linked-tree.mjs — o atalho para dependência numa árvore temporária, e a retirada dessa árvore.
 *
 * O Windows recusa link simbólico sem privilégio (EPERM); a junction de pasta passa. Mas o
 * `git worktree remove --force` do Windows entra na junction e apaga o conteúdo do alvo (medido em
 * 30/12/2026, git 2.53.0.windows.2): seria o `node_modules` de verdade. O `rmSync` do Node tira só o
 * atalho. Por isso a pasta sai sempre pelo Node ANTES de o git tirar o registro.
 */
import { copyFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import path from "node:path";
import { tentarGit } from "./git-exec.mjs";

/** Liga `para` a `alvo`: link simbólico; no Windows, junction para pasta e cópia para arquivo. */
export function linkEntry(alvo, para, { plataforma = process.platform, ligar = symlinkSync } = {}) {
  if (plataforma !== "win32") return ligar(alvo, para);
  if (statSync(alvo, { throwIfNoEntry: false })?.isFile()) return copyFileSync(alvo, para);
  return ligar(path.resolve(alvo), para, "junction");
}

/**
 * Tira a árvore temporária `dir` de `repo`; `folder` é a pasta que a contém, quando sai junto. O
 * `rmSync` que falha lança, e o git não chega a rodar sobre um atalho ainda de pé.
 */
export function removeLinkedTree(repo, dir, { folder = dir, git = tentarGit } = {}) {
  // No Windows o antivírus ou um processo que está saindo segura arquivo por instantes.
  rmSync(folder, { recursive: true, force: true, maxRetries: 3 });
  git(repo, ["worktree", "remove", "--force", dir]);
  git(repo, ["worktree", "prune"]);
}
