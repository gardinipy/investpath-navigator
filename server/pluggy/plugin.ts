/**
 * Plugin do Vite que cria a API local /api/bancos (só em `npm run dev` e `npm run preview`).
 *
 * Roda no Node: o Client ID/Secret ficam aqui e NUNCA vão para o navegador.
 * Só aceita pedidos do próprio computador (localhost) — o servidor do Vite
 * escuta na rede inteira, mas seus dados bancários não.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type { Conexao, RespostaConexoes, RespostaDados } from "../../src/lib/bancos-tipos";
import { ArmazenamentoConexoes, LIMITE_CONEXOES } from "./armazenamento";
import { PluggyClient, PluggyError, type PluggyAccount, type PluggyItem, type PluggyTransaction } from "./client";
import {
  classificar,
  hojeSP,
  identificarBanco,
  itemLegivel,
  mapearConta,
  paraInterna,
  somarDias,
  statusDaConexao,
  type TransacaoInterna,
} from "./mapeamento";

/** O que o handler precisa da Pluggy (facilita testar com um dublê). */
export interface ApiPluggy {
  criarConexaoMeuPluggy(): Promise<PluggyItem>;
  obterItem(itemId: string): Promise<PluggyItem>;
  excluirItem(itemId: string): Promise<void>;
  listarContas(itemId: string): Promise<PluggyAccount[]>;
  listarTransacoes(accountId: string, dateFrom: string): Promise<PluggyTransaction[]>;
}

export interface Dependencias {
  api: ApiPluggy | null;
  armazenamento: Pick<ArmazenamentoConexoes, "listar" | "adicionar" | "remover">;
  agora?: () => Date;
  esperar?: (ms: number) => Promise<void>;
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIAS_PADRAO = 90;
const HOSTS_LOCAIS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const ENDERECOS_LOCAIS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
export const CABECALHO_APP = "x-financaspro";

/** Aceita só pedidos feitos do próprio computador, pelo próprio app. */
export function pedidoPermitido(req: IncomingMessage): boolean {
  const remoto = req.socket?.remoteAddress ?? "";
  const host = (req.headers.host ?? "").toLowerCase();
  const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  if (!ENDERECOS_LOCAIS.has(remoto) || !HOSTS_LOCAIS.has(hostname)) return false;
  const origem = req.headers.origin;
  if (origem) {
    try {
      if (new URL(origem).host.toLowerCase() !== host) return false;
    } catch {
      return false;
    }
  }
  // Ações que alteram algo exigem um cabeçalho próprio (outro site não consegue enviá-lo sem CORS).
  if (req.method !== "GET" && req.headers[CABECALHO_APP] !== "1") return false;
  return true;
}

function responder(res: ServerResponse, status: number, corpo: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(corpo));
}

function mensagemSegura(e: unknown): string {
  return e instanceof PluggyError ? e.message : "Erro inesperado ao falar com a Pluggy";
}

const SEM_CREDENCIAIS =
  "Pluggy não configurada: preencha PLUGGY_CLIENT_ID e PLUGGY_CLIENT_SECRET no arquivo .env e reinicie o `npm run dev`.";

export function criarHandler(deps: Dependencias) {
  const agora = deps.agora ?? (() => new Date());
  const esperar = deps.esperar ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const nomesDosBancos = new Map<string, string>();

  async function nomeDoBanco(api: ApiPluggy, item: PluggyItem): Promise<string | null> {
    if (nomesDosBancos.has(item.id)) return nomesDosBancos.get(item.id) ?? null;
    const nome = identificarBanco(item, []);
    if (nome !== "Banco" && !/meu\s*pluggy/i.test(nome)) {
      nomesDosBancos.set(item.id, nome);
      return nome;
    }
    if (statusDaConexao(item, agora().getTime()).status !== "conectado") return null;
    const contas = await api.listarContas(item.id).catch(() => []);
    if (contas.length === 0) return null;
    const nomeReal = identificarBanco(item, contas);
    nomesDosBancos.set(item.id, nomeReal);
    return nomeReal;
  }

  async function descreverConexao(api: ApiPluggy, itemId: string): Promise<Conexao> {
    try {
      const item = await api.obterItem(itemId);
      return { ...statusDaConexao(item, agora().getTime()), banco: await nomeDoBanco(api, item) };
    } catch (e) {
      const naoExiste = e instanceof PluggyError && (e.status === 404 || e.status === 400);
      return {
        itemId,
        banco: null,
        status: "erro",
        mensagem: naoExiste ? "Esta conexão não existe mais na Pluggy. Remova-a." : mensagemSegura(e),
        urlAutorizacao: null,
        urlExpiraEm: null,
        consentimentoExpiraEm: null,
        atualizadoEm: null,
      };
    }
  }

  async function listarConexoes(): Promise<RespostaConexoes> {
    const salvas = await deps.armazenamento.listar();
    if (!deps.api) return { configurado: false, limite: LIMITE_CONEXOES, conexoes: [] };
    const api = deps.api;
    const conexoes = await Promise.all(salvas.map((c) => descreverConexao(api, c.itemId)));
    return { configurado: true, limite: LIMITE_CONEXOES, conexoes };
  }

  async function conectar(): Promise<[number, unknown]> {
    if (!deps.api) return [400, { erro: SEM_CREDENCIAIS }];
    const salvas = await deps.armazenamento.listar();
    if (salvas.length >= LIMITE_CONEXOES) {
      return [409, { erro: `O plano gratuito permite no máximo ${LIMITE_CONEXOES} conexões. Remova uma antes.` }];
    }
    const item = await deps.api.criarConexaoMeuPluggy();
    await deps.armazenamento.adicionar(item.id, agora());
    // O link de autorização aparece alguns segundos depois da criação.
    let atual = item;
    for (let i = 0; i < 10 && !(atual.parameter?.type === "oauth" && atual.parameter.data); i++) {
      await esperar(2000);
      atual = await deps.api.obterItem(item.id);
    }
    return [200, { ...statusDaConexao(atual, agora().getTime()), banco: null } satisfies Conexao];
  }

  async function dados(dias: number): Promise<RespostaDados> {
    const hoje = hojeSP(agora());
    const desde = somarDias(hoje, -dias);
    const resposta: RespostaDados = {
      desde,
      atualizadoEm: agora().toISOString(),
      contas: [],
      contasSincronizadas: [],
      transacoes: [],
      ignoradas: { transferenciasEntreContas: 0, pagamentosDeFatura: 0, reservasEAplicacoes: 0, futuras: 0 },
      erros: [],
    };
    if (!deps.api) {
      resposta.erros.push(SEM_CREDENCIAIS);
      return resposta;
    }
    const internas: TransacaoInterna[] = [];
    for (const { itemId } of await deps.armazenamento.listar()) {
      try {
        const item = await deps.api.obterItem(itemId);
        if (!itemLegivel(item, agora().getTime())) {
          const s = statusDaConexao(item, agora().getTime());
          if (s.status !== "aguardando_autorizacao" && s.status !== "atualizando") {
            resposta.erros.push(`Conexão ${itemId.slice(0, 8)}…: ${s.mensagem ?? "indisponível"}`);
          }
          continue;
        }
        const contasPluggy = await deps.api.listarContas(itemId);
        const banco = identificarBanco(item, contasPluggy);
        nomesDosBancos.set(itemId, banco);
        for (const p of contasPluggy) {
          const conta = mapearConta(p, banco);
          resposta.contas.push(conta);
          try {
            const txs = await deps.api.listarTransacoes(conta.id, desde);
            internas.push(...txs.map((t) => paraInterna(t, conta)));
            resposta.contasSincronizadas.push(conta.id);
          } catch (e) {
            resposta.erros.push(`${banco} · ${conta.nome}: ${mensagemSegura(e)}`);
          }
        }
      } catch (e) {
        resposta.erros.push(`Conexão ${itemId.slice(0, 8)}…: ${mensagemSegura(e)}`);
      }
    }
    const { transacoes, ignoradas } = classificar(
      internas.filter((t) => t.dia >= desde),
      hoje,
    );
    resposta.transacoes = transacoes;
    resposta.ignoradas = ignoradas;
    return resposta;
  }

  return async function handler(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!url.pathname.startsWith("/api/bancos")) return next();
    if (!pedidoPermitido(req)) {
      return responder(res, 403, { erro: "Acesso aos dados bancários só é permitido pelo app aberto neste computador (localhost)." });
    }
    try {
      const caminho = url.pathname.replace(/\/+$/, "");
      if (caminho === "/api/bancos" && req.method === "GET") return responder(res, 200, await listarConexoes());
      if (caminho === "/api/bancos/conectar" && req.method === "POST") {
        const [status, corpo] = await conectar();
        return responder(res, status, corpo);
      }
      if (caminho === "/api/bancos/dados" && req.method === "GET") {
        const dias = Math.min(365, Math.max(7, Number(url.searchParams.get("dias")) || DIAS_PADRAO));
        return responder(res, 200, await dados(dias));
      }
      const m = /^\/api\/bancos\/conexoes\/([^/]+)$/.exec(caminho);
      if (m) {
        const itemId = decodeURIComponent(m[1]);
        const salvas = await deps.armazenamento.listar();
        if (!RE_UUID.test(itemId) || !salvas.some((c) => c.itemId === itemId)) {
          return responder(res, 404, { erro: "Conexão não encontrada." });
        }
        if (!deps.api) return responder(res, 400, { erro: SEM_CREDENCIAIS });
        if (req.method === "GET") return responder(res, 200, await descreverConexao(deps.api, itemId));
        if (req.method === "DELETE") {
          try {
            await deps.api.excluirItem(itemId);
          } catch (e) {
            if (!(e instanceof PluggyError && (e.status === 404 || e.status === 400))) throw e;
          }
          await deps.armazenamento.remover(itemId);
          nomesDosBancos.delete(itemId);
          return responder(res, 200, { ok: true });
        }
      }
      return responder(res, 404, { erro: "Rota não encontrada." });
    } catch (e) {
      console.error(`[bancos] ${mensagemSegura(e)}`);
      return responder(res, 502, { erro: mensagemSegura(e) });
    }
  };
}

export interface OpcoesPlugin {
  clientId?: string;
  clientSecret?: string;
  /** Pasta onde ficam os itemIds (ignorada pelo git). */
  pastaDados: string;
}

export function pluggyBancos(opcoes: OpcoesPlugin): Plugin {
  const clientId = opcoes.clientId?.trim();
  const clientSecret = opcoes.clientSecret?.trim();
  const api = clientId && clientSecret ? new PluggyClient({ clientId, clientSecret }) : null;
  const handler = criarHandler({ api, armazenamento: new ArmazenamentoConexoes(opcoes.pastaDados) });
  return {
    name: "financaspro-pluggy-bancos",
    configureServer(server) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler);
    },
  };
}
