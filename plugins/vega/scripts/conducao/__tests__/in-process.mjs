/**
 * in-process.mjs — chama o `main` da condução dentro do teste e devolve o que o processo devolveria:
 * `{ status, stdout, stderr }` (o `maestra-laco`, a promessa disso). Durante a chamada, o
 * `process.env` e a pasta são os de quem pede, e as memórias do git e do adaptador nascem vazias,
 * como num processo novo. Caso que reescreve o código do adaptador no mesmo caminho precisa de
 * processo: o `require` do Node guarda o módulo.
 *
 * Quem importa daqui ganha um `TMPDIR` só do processo, que os filhos herdam: sob o `node --test` o log
 * de eventos mora no tmpdir, numa pasta única que crescia a cada rodada; cada verbo a lê inteira, e o
 * processo do teste passava de 400 MB, preço que todo `git` aberto por ele pagava.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";
import { esquecerCodigos } from "../adaptador.mjs";
import { main } from "../conducao.mjs";
import { esquecerMemoriaGit } from "../git-exec.mjs";
import { pastaTemporaria } from "../../testes/pasta-temporaria.mjs";

process.env.TMPDIR = pastaTemporaria("conducao-tmp-");

// A captura segue a chamada (e não o relógio): o que o executor de testes escreve durante um `await` sai normal.
const captura = new AsyncLocalStorage();
for (const nome of ["stdout", "stderr"]) {
  const original = process[nome].write;
  process[nome].write = function (pedaco, codificacao, feito) {
    const saida = captura.getStore();
    if (!saida) return original.call(this, pedaco, codificacao, feito);
    saida[nome] += Buffer.isBuffer(pedaco) || pedaco instanceof Uint8Array ? Buffer.from(pedaco).toString("utf8") : pedaco;
    const avisar = typeof codificacao === "function" ? codificacao : feito;
    if (avisar) process.nextTick(avisar);
    return true;
  };
}

/** Troca o conteúdo do `process.env`, nunca o objeto: o `os.homedir()` lê o ambiente de verdade. */
function trocarAmbiente(novo) {
  for (const k of Object.keys(process.env)) if (!(k in novo)) delete process.env[k];
  for (const [k, v] of Object.entries(novo)) if (v !== undefined) process.env[k] = v;
}

export function rodar(argv, { env = process.env, cwd = process.cwd() } = {}) {
  const ambiente = { ...process.env };
  const pasta = process.cwd();
  const saida = { stdout: "", stderr: "" };
  const devolver = () => {
    trocarAmbiente(ambiente);
    process.chdir(pasta);
  };
  const fim = (status) => ({ status, ...saida });
  const morreu = (e) => {
    saida.stderr += `${e?.stack ?? inspect(e)}\n`;
    return fim(1);
  };

  let codigo;
  try {
    trocarAmbiente({ ...env });
    process.chdir(cwd);
    esquecerMemoriaGit();
    esquecerCodigos();
    codigo = captura.run(saida, () => main(argv));
  } catch (e) {
    devolver();
    return morreu(e);
  }
  if (typeof codigo?.then !== "function") {
    devolver();
    return fim(codigo);
  }
  return codigo.then(fim, morreu).finally(devolver);
}
