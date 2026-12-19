/**
 * Guarda os itemIds das conexões num arquivo local (.dados-bancos/conexoes.json,
 * ignorado pelo git). itemId não é segredo, mas é seu: fica só no seu computador.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const LIMITE_CONEXOES = 5; // plano gratuito do Meu Pluggy

export interface ConexaoSalva {
  itemId: string;
  criadoEm: string;
}

interface Arquivo {
  conexoes: ConexaoSalva[];
}

export class ArmazenamentoConexoes {
  private readonly arquivo: string;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(pasta: string) {
    this.arquivo = path.join(pasta, "conexoes.json");
  }

  async listar(): Promise<ConexaoSalva[]> {
    try {
      const dados = JSON.parse(await readFile(this.arquivo, "utf8")) as Partial<Arquivo>;
      return Array.isArray(dados.conexoes)
        ? dados.conexoes.filter((c): c is ConexaoSalva => typeof c?.itemId === "string")
        : [];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error("Não foi possível ler .dados-bancos/conexoes.json");
    }
  }

  async adicionar(itemId: string, agora = new Date()): Promise<void> {
    await this.alterar((lista) => (lista.some((c) => c.itemId === itemId) ? lista : [...lista, { itemId, criadoEm: agora.toISOString() }]));
  }

  async remover(itemId: string): Promise<void> {
    await this.alterar((lista) => lista.filter((c) => c.itemId !== itemId));
  }

  /** Escritas em fila e atômicas (arquivo temporário + rename). */
  private alterar(fn: (lista: ConexaoSalva[]) => ConexaoSalva[]): Promise<void> {
    const tarefa = this.fila.then(async () => {
      const nova = fn(await this.listar());
      await mkdir(path.dirname(this.arquivo), { recursive: true });
      const temp = `${this.arquivo}.tmp`;
      await writeFile(temp, JSON.stringify({ conexoes: nova } satisfies Arquivo, null, 2), "utf8");
      await rename(temp, this.arquivo);
    });
    this.fila = tarefa.catch(() => undefined);
    return tarefa;
  }
}
