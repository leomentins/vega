/**
 * molde.mjs — monta o repositório de um teste uma vez por `chave` e copia a pasta nos casos
 * seguintes, sem abrir `git`. `chave` leva tudo o que muda o que `montar(pasta)` grava; `repos`
 * diz onde estão as árvores com origin, quando não são a pasta nem as filhas diretas dela.
 */
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

const moldes = new Map();

export function doMolde(raiz, chave, montar, repos) {
  const k = JSON.stringify(chave);
  let molde = moldes.get(k);
  if (!molde) {
    molde = pastaTemporaria("conducao-molde-");
    montar(molde);
    moldes.set(k, molde);
  }
  cpSync(molde, raiz, { recursive: true, preserveTimestamps: true });
  // O clone guarda o origin com caminho absoluto: reaponta para a cópia.
  for (const d of repos ?? [".", ...readdirSync(raiz)]) {
    const config = path.join(raiz, d, ".git", "config");
    if (!existsSync(config)) continue;
    // No Windows o git grava `\\` no lugar de cada `\` do caminho.
    const noConfig = (p) => p.replaceAll("\\", "\\\\");
    writeFileSync(config, readFileSync(config, "utf8").replaceAll(noConfig(molde), noConfig(raiz)));
  }
}
