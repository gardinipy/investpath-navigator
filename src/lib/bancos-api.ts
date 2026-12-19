/**
 * Chamadas do navegador para a API local de bancos (server/pluggy/plugin.ts).
 * O navegador nunca fala direto com a Pluggy nem vê o Client Secret.
 */
import type { Conexao, RespostaConexoes, RespostaDados } from "./bancos-tipos";

const INDISPONIVEL =
  'A conexão com os bancos só funciona com o app rodando neste computador ("npm run dev" ou "npm run preview") e aberto em http://localhost:8080.';

async function pedir<T>(caminho: string, init: RequestInit = {}): Promise<T> {
  let resposta: Response;
  try {
    resposta = await fetch(caminho, {
      ...init,
      headers: { "x-financaspro": "1", Accept: "application/json", ...(init.headers ?? {}) },
    });
  } catch {
    throw new Error(INDISPONIVEL);
  }
  const tipo = resposta.headers.get("content-type") ?? "";
  if (!tipo.includes("application/json")) throw new Error(INDISPONIVEL);
  const corpo = (await resposta.json()) as T & { erro?: string };
  if (!resposta.ok) throw new Error(corpo.erro ?? `Erro ${resposta.status} na API de bancos`);
  return corpo;
}

export const bancosApi = {
  listar: () => pedir<RespostaConexoes>("/api/bancos"),
  conectar: () => pedir<Conexao>("/api/bancos/conectar", { method: "POST" }),
  status: (itemId: string) => pedir<Conexao>(`/api/bancos/conexoes/${encodeURIComponent(itemId)}`),
  remover: (itemId: string) =>
    pedir<{ ok: true }>(`/api/bancos/conexoes/${encodeURIComponent(itemId)}`, { method: "DELETE" }),
  dados: (dias = 90) => pedir<RespostaDados>(`/api/bancos/dados?dias=${dias}`),
};
