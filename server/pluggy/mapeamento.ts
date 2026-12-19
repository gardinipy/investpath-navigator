/**
 * Mapeamento Pluggy → FinançasPro (funções puras, testadas em src/test/bancos-mapeamento.test.ts).
 *
 * Convenções confirmadas na documentação da Pluggy:
 * - `amount` em reais. Conta BANK: negativo = saída. Cartão: POSITIVO = compra.
 *   O campo `type` (DEBIT = saiu dinheiro/compra, CREDIT = entrou/pagamento) é a fonte preferida.
 * - `date` em UTC. Meia-noite UTC exata = data sem horário (não volta um dia).
 * - Cartão: `balance` = fatura em aberto; creditData traz limite, disponível e vencimento.
 */
import type {
  Conexao,
  ContaBanco,
  ResumoIgnoradas,
  StatusConexao,
  TransacaoBanco,
} from "../../src/lib/bancos-tipos";
import type { PluggyAccount, PluggyItem, PluggyTransaction } from "./client";

// ------------------------------------------------------------------ datas (America/Sao_Paulo)

const formatoSP = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function diaSP(instante: Date): string {
  return formatoSP.format(instante); // AAAA-MM-DD
}

export function hojeSP(agora: Date = new Date()): string {
  return diaSP(agora);
}

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const RE_MEIA_NOITE = /^(\d{4}-\d{2}-\d{2})T00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/;

/** Dia (Brasília) de uma data da Pluggy. "…T00:00:00.000Z" é data pura; instantes são convertidos. */
export function diaDaPluggy(valor: string): string {
  const t = valor.trim();
  if (RE_DIA.test(t)) return t;
  const m = RE_MEIA_NOITE.exec(t);
  if (m) return m[1];
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) throw new Error("Data inválida recebida da Pluggy");
  return diaSP(d);
}

export function somarDias(dia: string, n: number): string {
  const [a, m, d] = dia.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d) + n * 86_400_000).toISOString().slice(0, 10);
}

function diferencaDias(a: string, b: string): number {
  const ms = (dia: string) => {
    const [x, y, z] = dia.split("-").map(Number);
    return Date.UTC(x, y - 1, z);
  };
  return Math.round((ms(b) - ms(a)) / 86_400_000);
}

/** ISO ao meio-dia de Brasília: `new Date()` no navegador cai sempre no dia certo. */
export function isoDoDia(dia: string): string {
  return `${dia}T12:00:00-03:00`;
}

// ------------------------------------------------------------------ dinheiro

/** Reais (float da API) → centavos inteiros. A conta é feita em centavos e só vira reais no fim. */
export function centavos(reais: number): number {
  return Math.round(reais * 100);
}

export function reais(centavosInteiros: number): number {
  return centavosInteiros / 100;
}

// ------------------------------------------------------------------ banco

const BANCOS_POR_COMPE: Record<string, string> = {
  "001": "Banco do Brasil",
  "033": "Santander",
  "077": "Inter",
  "104": "Caixa",
  "208": "BTG Pactual",
  "212": "Banco Original",
  "237": "Bradesco",
  "260": "Nubank",
  "290": "PagBank",
  "323": "Mercado Pago",
  "336": "C6 Bank",
  "341": "Itaú",
  "348": "XP",
  "380": "PicPay",
  "422": "Safra",
  "748": "Sicredi",
  "756": "Sicoob",
};

/** No conector MeuPluggy o nome do conector é "MeuPluggy"; usa o código COMPE da conta. */
export function identificarBanco(item: PluggyItem | null, contas: PluggyAccount[]): string {
  const nome = item?.connector?.name?.trim();
  if (nome && !/meu\s*pluggy/i.test(nome)) return nome;
  for (const c of contas) {
    const partes = c.bankData?.transferNumber?.split("/") ?? [];
    if (partes.length >= 3 && BANCOS_POR_COMPE[partes[0]]) return BANCOS_POR_COMPE[partes[0]];
  }
  const primeira = contas.find((c) => c.type === "BANK") ?? contas[0];
  return primeira?.marketingName || primeira?.name || "Banco";
}

// ------------------------------------------------------------------ status da conexão

export function statusDaConexao(item: PluggyItem, agoraMs: number): Omit<Conexao, "banco"> {
  const base = {
    itemId: item.id,
    urlAutorizacao: null as string | null,
    urlExpiraEm: null as string | null,
    consentimentoExpiraEm: item.consentExpiresAt ?? null,
    atualizadoEm: item.lastUpdatedAt ?? item.updatedAt ?? null,
  };
  const consentVencido = item.consentExpiresAt ? Date.parse(item.consentExpiresAt) <= agoraMs : false;
  const codigo = item.error?.code ?? item.executionStatus ?? "";
  const com = (status: StatusConexao, mensagem: string | null) => ({ ...base, status, mensagem });

  if (codigo === "USER_AUTHORIZATION_EXPIRED" || (consentVencido && item.status !== "WAITING_USER_INPUT")) {
    return com("autorizacao_vencida", "A autorização venceu (dura 1 ano). Conecte este banco de novo.");
  }
  if (item.parameter?.type === "oauth" && item.parameter.data && item.status === "WAITING_USER_INPUT") {
    const expira = item.parameter.expiresAt ?? null;
    if (expira && Date.parse(expira) <= agoraMs) {
      return com("erro", "O link de autorização expirou. Cancele e conecte de novo.");
    }
    return { ...com("aguardando_autorizacao", null), urlAutorizacao: item.parameter.data, urlExpiraEm: expira };
  }
  if (item.status === "UPDATING" || item.status === "WAITING_USER_INPUT") return com("atualizando", null);
  if (item.status === "LOGIN_ERROR") {
    return com("erro", "A autorização não foi concluída ou foi recusada. Cancele e conecte de novo.");
  }
  if (item.status === "OUTDATED" && !["SUCCESS", "PARTIAL_SUCCESS"].includes(item.executionStatus ?? "")) {
    return com("erro", "A Pluggy não conseguiu atualizar este banco na última tentativa. Os dados anteriores continuam disponíveis.");
  }
  return com("conectado", null);
}

/** Dá para ler contas e transações? (Autorização vencida devolve leituras vazias.) */
export function itemLegivel(item: PluggyItem, agoraMs: number): boolean {
  const s = statusDaConexao(item, agoraMs).status;
  return s === "conectado" || (s === "erro" && item.status === "OUTDATED");
}

// ------------------------------------------------------------------ contas

export function mapearConta(p: PluggyAccount, banco: string): ContaBanco {
  const cartao = p.type === "CREDIT";
  const opcional = (v: number | null | undefined) => (v === null || v === undefined ? null : reais(centavos(v)));
  return {
    id: p.id,
    itemId: p.itemId,
    banco,
    nome: p.name || p.marketingName || (cartao ? "Cartão" : "Conta"),
    tipo: p.type,
    subtipo: p.subtype,
    saldo: reais(centavos(p.balance)),
    limite: cartao ? opcional(p.creditData?.creditLimit) : null,
    disponivel: cartao ? opcional(p.creditData?.availableCreditLimit) : null,
    vencimentoFatura: cartao && p.creditData?.balanceDueDate ? diaDaPluggy(p.creditData.balanceDueDate) : null,
  };
}

// ------------------------------------------------------------------ categorias (Pluggy → FinançasPro)

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
}

const CATEGORIAS_DESPESA: [RegExp, string][] = [
  [/GROCER|SUPERMARKET|EATING|RESTAURANT|FOOD|BAKER|FAST FOOD|MERCADO|IFOOD|PADARIA|RESTAURANTE|LANCHONETE/, "Alimentação"],
  [/RENT|HOUSING|UTILIT|ELECTRIC|WATER|GAS SUPPLY|TELECOM|INTERNET|ALUGUEL|CONDOMINIO|ENERGIA|SABESP|ENEL|CEMIG|COPEL/, "Moradia"],
  [/TRANSPORT|TAXI|RIDE|GAS STATION|FUEL|PARKING|TOLL|VEHICLE|UBER|99APP|POSTO|COMBUSTIVEL|ESTACIONAMENTO|PEDAGIO/, "Transporte"],
  [/HEALTH|PHARMAC|DRUGSTORE|HOSPITAL|DENTIST|MEDICAL|DROGASIL|DROGARIA|FARMACIA|RAIA|LABORATORIO/, "Saúde"],
  [/EDUCATION|SCHOOL|COURSE|BOOK|UNIVERSIDADE|FACULDADE|CURSO|ESCOLA|LIVRARIA/, "Educação"],
  [/STREAMING|DIGITAL SERVICE|SUBSCRIPTION|SOFTWARE|NETFLIX|SPOTIFY|PRIME VIDEO|DISNEY|YOUTUBE|APPLE\.COM|GOOGLE \*/, "Assinaturas"],
  [/CLOTHING|SHOES|APPAREL|RENNER|RIACHUELO|C&A|ZARA|VESTUARIO|CALCADO/, "Vestuário"],
  [/LEISURE|ENTERTAINMENT|TRAVEL|TICKET|BAR|CINEMA|GAMES|STEAM|HOTEL|SHOW|INGRESSO/, "Lazer"],
];

export function categoriaDespesa(categoriaPluggy: string | null | undefined, descricao: string): string {
  const alvos = [normalizar(categoriaPluggy ?? ""), normalizar(descricao)];
  for (const alvo of alvos) {
    if (!alvo) continue;
    for (const [re, cat] of CATEGORIAS_DESPESA) if (re.test(alvo)) return cat;
  }
  return "Outros";
}

export function categoriaReceita(
  categoriaPluggy: string | null | undefined,
  descricao: string,
  operacao: string | null | undefined,
): string {
  const cat = normalizar(categoriaPluggy ?? "");
  const desc = normalizar(descricao);
  if (operacao === "FOLHA_PAGAMENTO" || /SALAR|PAYROLL/.test(cat) || /SALARIO|FOLHA DE PAGAMENTO|PROVENTOS/.test(desc)) return "Salário";
  if (operacao === "RENDIMENTO_APLIC_FINANCEIRA" || /INVEST|INTEREST|DIVIDEND/.test(cat) || /RENDIMENTO|DIVIDENDO|JUROS SOBRE/.test(desc)) {
    return "Investimentos";
  }
  return "Outros";
}

// ------------------------------------------------------------------ transações + classificação

/** Valor com sinal do ponto de vista do seu bolso, em centavos: negativo = saiu / compra. */
export function valorInternoCentavos(p: PluggyTransaction, tipoConta: "BANK" | "CREDIT"): number {
  const bruto = p.amountInAccountCurrency ?? p.amount;
  const abs = Math.abs(centavos(bruto));
  if (p.type === "DEBIT") return -abs;
  if (p.type === "CREDIT") return abs;
  return tipoConta === "CREDIT" ? -centavos(bruto) : centavos(bruto);
}

export interface TransacaoInterna {
  externalId: string;
  accountId: string;
  conta: string;
  tipoConta: "BANK" | "CREDIT";
  ehPoupanca: boolean;
  dia: string;
  descricao: string;
  valorCentavos: number;
  categoriaPluggy: string | null;
  operacao: string | null;
  pending: boolean;
}

export function paraInterna(p: PluggyTransaction, conta: ContaBanco): TransacaoInterna {
  const meta = p.creditCardMetadata;
  const parcelado = (meta?.totalInstallments ?? 0) > 1;
  // Compra no cartão conta pela data da compra; cada parcela, pela data da parcela.
  const data = conta.tipo === "CREDIT" && !parcelado && meta?.purchaseDate ? meta.purchaseDate : p.date;
  let descricao = (p.description || p.descriptionRaw || "Sem descrição").trim();
  if (parcelado && meta?.installmentNumber && meta.totalInstallments) {
    descricao = `${descricao} (${meta.installmentNumber}/${meta.totalInstallments})`;
  }
  return {
    externalId: p.id,
    accountId: p.accountId,
    conta: `${conta.banco} · ${conta.nome}`,
    tipoConta: conta.tipo,
    ehPoupanca: conta.subtipo === "SAVINGS_ACCOUNT",
    dia: diaDaPluggy(data),
    descricao,
    valorCentavos: valorInternoCentavos(p, conta.tipo),
    categoriaPluggy: p.category ?? null,
    operacao: p.operationType ?? null,
    pending: p.status === "PENDING",
  };
}

const RE_PAGAMENTO_FATURA = /PAGAMENTO (DE |DA )?FATURA|PAG\.? ?(DE )?FATURA|PGTO\.? ?(DE )?FATURA|FATURA (DO |DE )?CARTAO|PAGAMENTO (DE |DO )?CARTAO/;
const RE_PAGAMENTO_NO_CARTAO = /PAGAMENTO|PAGTO|PGTO/;
const RE_RESERVA = /APLICACAO|RESGATE|CAIXINHA|COFRINHO|POUPANCA/;

export interface ResultadoClassificacao {
  transacoes: TransacaoBanco[];
  ignoradas: ResumoIgnoradas;
}

/**
 * Evita contar dinheiro em dobro: transferências entre suas contas, pagamentos
 * de fatura (as compras do cartão já entram uma a uma) e aplicações/resgates
 * não viram receita nem despesa. Lançamentos com data futura ficam de fora.
 */
export function classificar(txs: TransacaoInterna[], hoje: string): ResultadoClassificacao {
  const ignoradas: ResumoIgnoradas = { transferenciasEntreContas: 0, pagamentosDeFatura: 0, reservasEAplicacoes: 0, futuras: 0 };
  const fora = new Set<string>();
  const ignorar = (t: TransacaoInterna, motivo: keyof ResumoIgnoradas) => {
    if (fora.has(t.externalId)) return;
    fora.add(t.externalId);
    ignoradas[motivo]++;
  };

  for (const t of txs) {
    if (t.dia > hoje) ignorar(t, "futuras");
    else if (t.ehPoupanca) ignorar(t, "reservasEAplicacoes");
  }

  for (const t of txs) {
    if (fora.has(t.externalId)) continue;
    const desc = normalizar(t.descricao);
    if (t.tipoConta === "CREDIT" && t.valorCentavos > 0 && (t.operacao === "PAGAMENTO_FATURA" || RE_PAGAMENTO_NO_CARTAO.test(desc))) {
      ignorar(t, "pagamentosDeFatura");
    } else if (t.tipoConta === "BANK" && t.valorCentavos < 0 && RE_PAGAMENTO_FATURA.test(desc)) {
      ignorar(t, "pagamentosDeFatura");
    }
  }

  // Pares débito/crédito de mesmo valor entre contas suas (até 1 dia de diferença).
  const ordenar = (a: TransacaoInterna, b: TransacaoInterna) =>
    a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : a.externalId.localeCompare(b.externalId);
  const doBanco = txs.filter((t) => t.tipoConta === "BANK" && t.dia <= hoje).sort(ordenar);
  const usados = new Set<string>();
  for (const debito of doBanco) {
    if (debito.valorCentavos >= 0 || fora.has(debito.externalId) || usados.has(debito.externalId)) continue;
    const par = doBanco.find(
      (c) =>
        c.valorCentavos === -debito.valorCentavos &&
        c.accountId !== debito.accountId &&
        !usados.has(c.externalId) &&
        Math.abs(diferencaDias(debito.dia, c.dia)) <= 1,
    );
    if (!par) continue;
    usados.add(debito.externalId);
    usados.add(par.externalId);
    const motivo = debito.ehPoupanca || par.ehPoupanca ? "reservasEAplicacoes" : "transferenciasEntreContas";
    ignorar(debito, motivo);
    ignorar(par, motivo);
  }

  const resultado: TransacaoBanco[] = [];
  for (const t of txs) {
    if (fora.has(t.externalId)) continue;
    const desc = normalizar(t.descricao);
    if (t.tipoConta === "BANK" && (RE_RESERVA.test(desc) || t.operacao === "RESGATE_APLIC_FINANCEIRA")) {
      ignorar(t, "reservasEAplicacoes");
      continue;
    }
    const estorno = t.tipoConta === "CREDIT" && t.valorCentavos > 0;
    const tipo: TransacaoBanco["type"] = t.valorCentavos < 0 ? "expense" : "income";
    resultado.push({
      externalId: t.externalId,
      accountId: t.accountId,
      conta: t.conta,
      date: isoDoDia(t.dia),
      description: estorno ? `Estorno · ${t.descricao}` : t.descricao,
      value: reais(Math.abs(t.valorCentavos)),
      type: tipo,
      category:
        tipo === "expense" ? categoriaDespesa(t.categoriaPluggy, t.descricao) : categoriaReceita(t.categoriaPluggy, t.descricao, t.operacao),
      pending: t.pending,
    });
  }
  return { transacoes: resultado, ignoradas };
}
