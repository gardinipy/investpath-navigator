// @vitest-environment node
// API local /api/bancos com uma Pluggy falsa (nada é enviado para a Pluggy de verdade).
import { EventEmitter } from "node:events";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { criarHandler, pedidoPermitido, type ApiPluggy } from "../../server/pluggy/plugin";
import { PluggyClient, PluggyError, calcularEspera, type PluggyItem } from "../../server/pluggy/client";
import type { ConexaoSalva } from "../../server/pluggy/armazenamento";

const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

function pedido(opcoes: {
  url: string;
  method?: string;
  remoto?: string;
  host?: string;
  origin?: string;
  semCabecalhoApp?: boolean;
}): IncomingMessage {
  const req = new EventEmitter() as IncomingMessage;
  Object.assign(req, {
    url: opcoes.url,
    method: opcoes.method ?? "GET",
    socket: { remoteAddress: opcoes.remoto ?? "127.0.0.1" },
    headers: {
      host: opcoes.host ?? "localhost:8080",
      ...(opcoes.origin ? { origin: opcoes.origin } : {}),
      ...(opcoes.semCabecalhoApp ? {} : { "x-financaspro": "1" }),
    },
  });
  return req;
}

async function chamar(handler: ReturnType<typeof criarHandler>, req: IncomingMessage) {
  const resposta = { status: 0, corpo: undefined as unknown, passouAdiante: false };
  await new Promise<void>((resolve) => {
    const res = {
      statusCode: 200,
      setHeader() {},
      end(texto: string) {
        resposta.status = this.statusCode;
        resposta.corpo = JSON.parse(texto);
        resolve();
      },
    } as unknown as ServerResponse;
    void handler(req, res, () => {
      resposta.passouAdiante = true;
      resolve();
    });
  });
  return resposta;
}

function armazenamentoEmMemoria(inicial: string[] = []) {
  let lista: ConexaoSalva[] = inicial.map((itemId) => ({ itemId, criadoEm: "x" }));
  return {
    listar: async () => lista,
    adicionar: async (itemId: string) => {
      lista = [...lista, { itemId, criadoEm: "x" }];
    },
    remover: async (itemId: string) => {
      lista = lista.filter((c) => c.itemId !== itemId);
    },
    get ids() {
      return lista.map((c) => c.itemId);
    },
  };
}

function pluggyFalsa(): ApiPluggy & { excluidos: string[]; chamadas: number } {
  let consultas = 0;
  const itens: Record<string, PluggyItem> = {
    [ID1]: { id: ID1, status: "UPDATED", executionStatus: "SUCCESS", connector: { name: "MeuPluggy" }, consentExpiresAt: "2027-12-01T00:00:00Z" },
  };
  return {
    excluidos: [],
    chamadas: 0,
    async criarConexaoMeuPluggy() {
      itens[ID2] = { id: ID2, status: "UPDATING", executionStatus: "CREATED" };
      return itens[ID2];
    },
    async obterItem(id) {
      if (!itens[id]) throw new PluggyError("A Pluggy respondeu 404 em /items/{id}", 404);
      if (id === ID2 && ++consultas >= 2) {
        itens[ID2] = {
          id: ID2,
          status: "WAITING_USER_INPUT",
          executionStatus: "WAITING_USER_INPUT",
          parameter: { type: "oauth", data: "https://my.pluggy.ai/autorizar", expiresAt: "2099-01-01T00:00:00Z" },
        };
      }
      return itens[id];
    },
    async excluirItem(id) {
      this.excluidos.push(id);
    },
    async listarContas(itemId) {
      return [
        { id: "cc", itemId, type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta", balance: 1500.5, bankData: { transferNumber: "260/0001/1-2" } },
        { id: "cc2", itemId, type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Outra", balance: 10 },
        { id: "card", itemId, type: "CREDIT", subtype: "CREDIT_CARD", name: "Cartão", balance: 300, creditData: { creditLimit: 1000 } },
      ];
    },
    async listarTransacoes(accountId) {
      if (accountId === "cc2") throw new PluggyError("A Pluggy respondeu 500 em /v2/transactions", 500);
      if (accountId === "card") return [{ id: "c1", accountId, description: "MERCADO", amount: 120, type: "DEBIT", date: "2026-12-03T00:00:00.000Z" }];
      return [
        { id: "t1", accountId, description: "PADARIA", amount: -45.9, type: "DEBIT", date: "2026-12-05T00:00:00.000Z" },
        { id: "t2", accountId, description: "PAGAMENTO FATURA CARTAO", amount: -300, type: "DEBIT", date: "2026-12-09T00:00:00.000Z" },
        { id: "t3", accountId, description: "LANCHE", amount: -10, type: "DEBIT", date: "2026-12-14T02:30:00.000Z", status: "PENDING" },
      ];
    },
  };
}

const agora = () => new Date("2026-12-14T15:00:00.000Z");
const semEspera = async () => {};

describe("proteção de acesso", () => {
  it("só aceita pedidos do próprio computador, pelo próprio app", () => {
    expect(pedidoPermitido(pedido({ url: "/api/bancos" }))).toBe(true);
    expect(pedidoPermitido(pedido({ url: "/api/bancos", remoto: "192.168.0.20" }))).toBe(false); // outro aparelho da rede
    expect(pedidoPermitido(pedido({ url: "/api/bancos", host: "192.168.0.10:8080" }))).toBe(false);
    expect(pedidoPermitido(pedido({ url: "/api/bancos", host: "evil.com" }))).toBe(false); // DNS rebinding
    expect(pedidoPermitido(pedido({ url: "/api/bancos", origin: "https://site-malicioso.com" }))).toBe(false);
    expect(pedidoPermitido(pedido({ url: "/api/bancos/conectar", method: "POST", semCabecalhoApp: true }))).toBe(false);
    expect(pedidoPermitido(pedido({ url: "/api/bancos", origin: "http://localhost:8080" }))).toBe(true);
  });

  it("responde 403 de fora e deixa as outras rotas para o Vite", async () => {
    const h = criarHandler({ api: pluggyFalsa(), armazenamento: armazenamentoEmMemoria(), agora });
    expect((await chamar(h, pedido({ url: "/api/bancos", remoto: "10.0.0.5" }))).status).toBe(403);
    expect((await chamar(h, pedido({ url: "/transactions" }))).passouAdiante).toBe(true);
  });
});

describe("fluxo de conexão sem copiar itemId", () => {
  it("conectar cria o item, guarda o itemId sozinho e devolve o link de autorização", async () => {
    const arm = armazenamentoEmMemoria([ID1]);
    const h = criarHandler({ api: pluggyFalsa(), armazenamento: arm, agora, esperar: semEspera });
    const r = await chamar(h, pedido({ url: "/api/bancos/conectar", method: "POST" }));
    expect(r.status).toBe(200);
    expect(r.corpo).toMatchObject({ itemId: ID2, status: "aguardando_autorizacao", urlAutorizacao: "https://my.pluggy.ai/autorizar" });
    expect(arm.ids).toEqual([ID1, ID2]);
  });

  it("respeita o limite de 5 conexões do plano gratuito", async () => {
    const ids = [1, 2, 3, 4, 5].map((n) => `${n}${ID1.slice(1)}`);
    const h = criarHandler({ api: pluggyFalsa(), armazenamento: armazenamentoEmMemoria(ids), agora });
    expect((await chamar(h, pedido({ url: "/api/bancos/conectar", method: "POST" }))).status).toBe(409);
  });

  it("lista conexões com o nome do banco e remove (apagando também na Pluggy)", async () => {
    const api = pluggyFalsa();
    const arm = armazenamentoEmMemoria([ID1]);
    const h = criarHandler({ api, armazenamento: arm, agora });
    const lista = await chamar(h, pedido({ url: "/api/bancos" }));
    expect(lista.corpo).toMatchObject({ configurado: true, conexoes: [{ itemId: ID1, banco: "Nubank", status: "conectado" }] });
    const del = await chamar(h, pedido({ url: `/api/bancos/conexoes/${ID1}`, method: "DELETE" }));
    expect(del.status).toBe(200);
    expect(api.excluidos).toEqual([ID1]);
    expect(arm.ids).toEqual([]);
    expect((await chamar(h, pedido({ url: `/api/bancos/conexoes/${ID2}` }))).status).toBe(404); // só ids salvos
  });

  it("sem credenciais no .env avisa em vez de inventar dados", async () => {
    const h = criarHandler({ api: null, armazenamento: armazenamentoEmMemoria() });
    expect((await chamar(h, pedido({ url: "/api/bancos" }))).corpo).toMatchObject({ configurado: false, conexoes: [] });
    const r = await chamar(h, pedido({ url: "/api/bancos/conectar", method: "POST" }));
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.corpo)).toMatch(/PLUGGY_CLIENT_ID/);
  });
});

describe("dados dos bancos", () => {
  it("traz saldos e transações classificadas; conta com erro não entra em contasSincronizadas", async () => {
    const h = criarHandler({ api: pluggyFalsa(), armazenamento: armazenamentoEmMemoria([ID1]), agora });
    const r = await chamar(h, pedido({ url: "/api/bancos/dados?dias=90" }));
    const d = r.corpo as import("@/lib/bancos-tipos").RespostaDados;
    expect(d.desde).toBe("2026-09-15");
    expect(d.contas.map((c) => [c.nome, c.saldo])).toEqual([
      ["Conta", 1500.5],
      ["Outra", 10],
      ["Cartão", 300],
    ]);
    expect(d.contasSincronizadas).toEqual(["cc", "card"]);
    expect(d.erros.join()).toMatch(/Outra/);
    // padaria e compra no cartão entram; pagamento de fatura (banco + cartão não veio) fica de fora
    expect(d.transacoes.map((t) => [t.externalId, t.type, t.value, t.date.slice(0, 10)])).toEqual([
      ["t1", "expense", 45.9, "2026-12-05"],
      ["t3", "expense", 10, "2026-12-13"],
      ["c1", "expense", 120, "2026-12-03"],
    ]);
    expect(d.transacoes.find((t) => t.externalId === "t3")?.pending).toBe(true);
    expect(d.ignoradas.pagamentosDeFatura).toBe(1);
  });
});

describe("cliente da Pluggy", () => {
  it("reusa a apiKey, segue o cursor next e tenta de novo em 429", async () => {
    let auths = 0;
    let n429 = 0;
    const esperas: number[] = [];
    const fetchFn = async (entrada: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(String(entrada));
      const json = (c: unknown, status = 200, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(c), { status, headers: { "Content-Type": "application/json", ...headers } });
      if (url.pathname === "/auth") {
        auths++;
        expect(JSON.parse(String(init.body))).toEqual({ clientId: "id", clientSecret: "segredo-teste" });
        return json({ apiKey: "chave" });
      }
      expect(new Headers(init.headers).get("X-API-KEY")).toBe("chave");
      if (url.searchParams.get("after") === "B") return json({ results: [{ id: "2", accountId: "a", description: "y", amount: 2, date: "2026-12-02" }], next: null });
      if (n429++ === 0) return json({ code: 429 }, 429, { "RateLimit-Reset": "3" });
      return json({ results: [{ id: "1", accountId: "a", description: "x", amount: 1, date: "2026-12-01" }], next: "?accountId=a&after=B" });
    };
    const c = new PluggyClient({ clientId: "id", clientSecret: "segredo-teste", fetchFn: fetchFn as typeof fetch, esperar: async (ms) => void esperas.push(ms) });
    const txs = await c.listarTransacoes("a", "2026-12-01");
    expect(txs.map((t) => t.id)).toEqual(["1", "2"]);
    expect(auths).toBe(1);
    expect(esperas).toEqual([3000]);
    expect(calcularEspera(new Headers(), 2)).toBe(2000);
  });

  it("erros não vazam o segredo", async () => {
    const fetchFn = async () => new Response(JSON.stringify({ codeDescription: "CLIENT_KEYS_UNAUTHORIZED" }), { status: 401 });
    const c = new PluggyClient({ clientId: "id", clientSecret: "segredo-teste", fetchFn: fetchFn as typeof fetch });
    const erro = (await c.obterApiKey().catch((e: unknown) => e)) as PluggyError;
    expect(erro.codigo).toBe("CLIENT_KEYS_UNAUTHORIZED");
    expect(erro.message).not.toContain("segredo-teste");
  });
});
