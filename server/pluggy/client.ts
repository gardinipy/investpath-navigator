/**
 * Cliente HTTP da Pluggy — roda SÓ no Node (servidor do Vite), nunca no navegador.
 *
 * - apiKey (POST /auth) em cache: vale 2 h e só é renovada quando faltam < 10 min.
 * - Todas as chamadas usam o header X-API-KEY.
 * - 429: espera RateLimit-Reset/Retry-After (backoff exponencial como piso), até 3 tentativas.
 * - Mensagens de erro nunca contêm clientSecret, apiKey nem o corpo das respostas.
 */
import { z } from "zod";

export const PLUGGY_API_URL = "https://api.pluggy.ai";
/** Conector "MeuPluggy": OAuth, sem credenciais (confirmado em GET /connectors/200). */
export const CONECTOR_MEU_PLUGGY = 200;
const DURACAO_API_KEY_MS = 2 * 60 * 60 * 1000;
const MARGEM_RENOVACAO_MS = 10 * 60 * 1000;
const MAX_TENTATIVAS = 3;

export class PluggyError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly codigo: string | null = null,
  ) {
    super(message);
    this.name = "PluggyError";
  }
}

const textoOpcional = z.string().nullish();
const numeroOpcional = z.number().nullish();

export const itemSchema = z.object({
  id: z.string(),
  status: z.string(),
  executionStatus: textoOpcional,
  error: z.object({ code: z.string(), message: textoOpcional }).nullish(),
  connector: z.object({ id: z.number().nullish(), name: textoOpcional, primaryColor: textoOpcional }).nullish(),
  parameter: z
    .object({ name: textoOpcional, type: textoOpcional, data: textoOpcional, expiresAt: textoOpcional })
    .nullish(),
  lastUpdatedAt: textoOpcional,
  updatedAt: textoOpcional,
  consentExpiresAt: textoOpcional,
});
export type PluggyItem = z.infer<typeof itemSchema>;

export const accountSchema = z.object({
  id: z.string(),
  itemId: z.string(),
  type: z.enum(["BANK", "CREDIT"]),
  subtype: z.string(),
  number: textoOpcional,
  name: z.string(),
  marketingName: textoOpcional,
  balance: z.number(),
  bankData: z.object({ transferNumber: textoOpcional }).nullish(),
  creditData: z
    .object({
      balanceDueDate: textoOpcional,
      availableCreditLimit: numeroOpcional,
      creditLimit: numeroOpcional,
    })
    .nullish(),
});
export type PluggyAccount = z.infer<typeof accountSchema>;
const accountsPageSchema = z.object({ totalPages: z.number().nullish(), results: z.array(accountSchema) });

export const transactionSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  description: z.string(),
  descriptionRaw: textoOpcional,
  amount: z.number(),
  amountInAccountCurrency: numeroOpcional,
  date: z.string(),
  type: z.enum(["DEBIT", "CREDIT"]).nullish(),
  status: z.enum(["POSTED", "PENDING"]).nullish(),
  category: textoOpcional,
  operationType: textoOpcional,
  creditCardMetadata: z
    .object({ installmentNumber: numeroOpcional, totalInstallments: numeroOpcional, purchaseDate: textoOpcional })
    .nullish(),
});
export type PluggyTransaction = z.infer<typeof transactionSchema>;
const transactionsPageSchema = z.object({ results: z.array(transactionSchema), next: z.string().nullish() });

const erroSchema = z.object({ codeDescription: textoOpcional });

export interface ConfigCliente {
  clientId: string;
  clientSecret: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  agora?: () => number;
  esperar?: (ms: number) => Promise<void>;
}

interface CacheChave {
  clientId: string | null;
  apiKey: string | null;
  expiraEm: number;
  emAndamento: Promise<string> | null;
}

const esperarPadrao = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** max(RateLimit-Reset, Retry-After, 1 s × 2^(n−1)), limitado a 60 s. */
export function calcularEspera(headers: Headers, tentativa: number): number {
  const exponencial = 1000 * 2 ** (tentativa - 1);
  const reset = Number(headers.get("RateLimit-Reset"));
  const retry = Number(headers.get("Retry-After"));
  const indicado = Number.isFinite(reset) && reset > 0 ? reset * 1000 : Number.isFinite(retry) && retry > 0 ? retry * 1000 : 0;
  return Math.min(60_000, Math.max(indicado, exponencial));
}

export class PluggyClient {
  private readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly agora: () => number;
  private readonly esperar: (ms: number) => Promise<void>;
  private readonly cache: CacheChave = { clientId: null, apiKey: null, expiraEm: 0, emAndamento: null };

  constructor(private readonly config: ConfigCliente) {
    if (!config.clientId || !config.clientSecret) {
      throw new PluggyError("Credenciais da Pluggy não configuradas no .env", 0, "SEM_CREDENCIAIS");
    }
    this.baseUrl = (config.baseUrl ?? PLUGGY_API_URL).replace(/\/+$/, "");
    this.fetchFn = config.fetchFn ?? ((entrada, init) => fetch(entrada, init));
    this.agora = config.agora ?? Date.now;
    this.esperar = config.esperar ?? esperarPadrao;
  }

  async obterApiKey(): Promise<string> {
    const c = this.cache;
    if (c.apiKey && c.expiraEm - this.agora() > MARGEM_RENOVACAO_MS) return c.apiKey;
    if (c.emAndamento) return c.emAndamento;
    c.emAndamento = (async () => {
      const emitidaEm = this.agora();
      const res = await this.requisicao(`${this.baseUrl}/auth`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId: this.config.clientId, clientSecret: this.config.clientSecret }),
      });
      if (!res.ok) throw await this.erroDe(res, "/auth");
      const dados = await this.validar(res, z.object({ apiKey: z.string().min(1) }), "/auth");
      c.apiKey = dados.apiKey;
      c.expiraEm = emitidaEm + DURACAO_API_KEY_MS;
      return dados.apiKey;
    })().finally(() => {
      c.emAndamento = null;
    });
    return c.emAndamento;
  }

  /** Cria a conexão MeuPluggy (OAuth). A resposta já traz o itemId. */
  async criarConexaoMeuPluggy(): Promise<PluggyItem> {
    return this.chamar("POST", "/items", itemSchema, "/items", { connectorId: CONECTOR_MEU_PLUGGY, parameters: {} });
  }

  async obterItem(itemId: string): Promise<PluggyItem> {
    return this.chamar("GET", `/items/${encodeURIComponent(itemId)}`, itemSchema, "/items/{id}");
  }

  async excluirItem(itemId: string): Promise<void> {
    await this.chamar("DELETE", `/items/${encodeURIComponent(itemId)}`, z.unknown(), "/items/{id}");
  }

  async listarContas(itemId: string): Promise<PluggyAccount[]> {
    const contas: PluggyAccount[] = [];
    for (let pagina = 1; pagina <= 50; pagina++) {
      const q = new URLSearchParams({ itemId, page: String(pagina) });
      const dados = await this.chamar("GET", `/accounts?${q}`, accountsPageSchema, "/accounts");
      contas.push(...dados.results);
      if (!dados.totalPages || pagina >= dados.totalPages || dados.results.length === 0) break;
    }
    return contas;
  }

  /** GET /v2/transactions seguindo o cursor `next` até vir null. */
  async listarTransacoes(accountId: string, dateFrom: string): Promise<PluggyTransaction[]> {
    let caminho: string | null = `/v2/transactions?${new URLSearchParams({ accountId, dateFrom })}`;
    const vistos = new Set<string>();
    const todas: PluggyTransaction[] = [];
    for (let i = 0; caminho && i < 200; i++) {
      if (vistos.has(caminho)) throw new PluggyError("Cursor de paginação repetido", 0, "CURSOR_REPETIDO");
      vistos.add(caminho);
      const pagina: z.infer<typeof transactionsPageSchema> = await this.chamar(
        "GET",
        caminho,
        transactionsPageSchema,
        "/v2/transactions",
      );
      todas.push(...pagina.results);
      const next = pagina.next;
      caminho = !next
        ? null
        : next.startsWith("?")
          ? `/v2/transactions${next}`
          : /^https?:\/\//i.test(next)
            ? new URL(next).pathname + new URL(next).search
            : `/v2/transactions?${new URLSearchParams({ accountId, after: next })}`;
    }
    return todas;
  }

  // ------------------------------------------------------------------ internos

  private async chamar<S extends z.ZodTypeAny>(
    metodo: "GET" | "POST" | "DELETE",
    caminho: string,
    schema: S,
    nome: string,
    corpo?: unknown,
  ): Promise<z.infer<S>> {
    const fazer = async (chave: string) =>
      this.requisicao(`${this.baseUrl}${caminho}`, {
        method: metodo,
        headers: { "X-API-KEY": chave, Accept: "application/json", ...(corpo ? { "Content-Type": "application/json" } : {}) },
        body: corpo ? JSON.stringify(corpo) : undefined,
      });
    let res = await fazer(await this.obterApiKey());
    if (res.status === 401) {
      this.cache.apiKey = null;
      this.cache.expiraEm = 0;
      res = await fazer(await this.obterApiKey());
    }
    if (!res.ok) throw await this.erroDe(res, nome);
    if (res.status === 204 || metodo === "DELETE") {
      await res.body?.cancel().catch(() => undefined);
      return undefined as z.infer<S>;
    }
    return this.validar(res, schema, nome);
  }

  private async requisicao(url: string, init: RequestInit): Promise<Response> {
    for (let tentativa = 1; ; tentativa++) {
      let res: Response;
      try {
        res = await this.fetchFn(url, { ...init, signal: AbortSignal.timeout(30_000) });
      } catch {
        throw new PluggyError("Não foi possível falar com a Pluggy (rede ou tempo esgotado)", 0, "REDE");
      }
      if (res.status !== 429 || tentativa >= MAX_TENTATIVAS) return res;
      await res.body?.cancel().catch(() => undefined);
      await this.esperar(calcularEspera(res.headers, tentativa));
    }
  }

  private async validar<S extends z.ZodTypeAny>(res: Response, schema: S, nome: string): Promise<z.infer<S>> {
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      throw new PluggyError(`Resposta inválida da Pluggy em ${nome}`, res.status, "JSON_INVALIDO");
    }
    const r = schema.safeParse(json);
    if (!r.success) {
      const campos = r.error.issues.slice(0, 3).map((i) => i.path.join(".") || "(raiz)").join(", ");
      throw new PluggyError(`Formato inesperado na resposta de ${nome} (${campos})`, res.status, "RESPOSTA_INVALIDA");
    }
    return r.data;
  }

  private async erroDe(res: Response, nome: string): Promise<PluggyError> {
    let codigo: string | null = null;
    try {
      const corpo = erroSchema.safeParse(await res.json());
      if (corpo.success) codigo = corpo.data.codeDescription ?? null;
    } catch {
      /* corpo não é JSON */
    }
    if (res.status === 429) return new PluggyError(`Limite de requisições da Pluggy atingido em ${nome}`, 429, codigo);
    return new PluggyError(`A Pluggy respondeu ${res.status} em ${nome}${codigo ? ` (${codigo})` : ""}`, res.status, codigo);
  }
}
