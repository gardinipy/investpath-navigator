// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  categoriaDespesa,
  categoriaReceita,
  classificar,
  diaDaPluggy,
  identificarBanco,
  isoDoDia,
  mapearConta,
  paraInterna,
  statusDaConexao,
  valorInternoCentavos,
  type TransacaoInterna,
} from "../../server/pluggy/mapeamento";
import type { PluggyAccount, PluggyItem, PluggyTransaction } from "../../server/pluggy/client";
import type { ContaBanco } from "@/lib/bancos-tipos";

const contaCorrente: ContaBanco = {
  id: "cc",
  itemId: "i1",
  banco: "Nubank",
  nome: "Conta",
  tipo: "BANK",
  subtipo: "CHECKING_ACCOUNT",
  saldo: 100,
  limite: null,
  disponivel: null,
  vencimentoFatura: null,
};

function tx(p: Partial<TransacaoInterna> & { externalId: string; valorCentavos: number }): TransacaoInterna {
  return {
    accountId: "cc",
    conta: "Nubank · Conta",
    tipoConta: "BANK",
    ehPoupanca: false,
    dia: "2026-12-10",
    descricao: "COMPRA",
    categoriaPluggy: null,
    operacao: null,
    pending: false,
    ...p,
  };
}

describe("datas", () => {
  it("meia-noite UTC é data pura; 02:30 UTC é 23:30 do dia anterior em Brasília", () => {
    expect(diaDaPluggy("2020-10-15T00:00:00.000Z")).toBe("2020-10-15");
    expect(diaDaPluggy("2025-12-14T02:30:00.000Z")).toBe("2025-12-13");
    expect(diaDaPluggy("2023-07-20T00:00:00")).toBe("2023-07-20");
  });
  it("data exibida ao meio-dia de Brasília cai no dia certo no navegador", () => {
    expect(new Date(isoDoDia("2026-12-01")).toISOString()).toBe("2026-12-01T15:00:00.000Z");
  });
});

describe("valores (convenção de sinal da Pluggy)", () => {
  const base: PluggyTransaction = { id: "t", accountId: "a", description: "X", amount: 75, date: "2025-06-05" };
  it("conta: negativo é saída; cartão: positivo é compra", () => {
    expect(valorInternoCentavos({ ...base, amount: -212.45 }, "BANK")).toBe(-21245);
    expect(valorInternoCentavos({ ...base, amount: 75 }, "CREDIT")).toBe(-7500);
    expect(valorInternoCentavos({ ...base, amount: -150 }, "CREDIT")).toBe(15000);
  });
  it("o campo type (DEBIT/CREDIT) tem prioridade", () => {
    expect(valorInternoCentavos({ ...base, amount: 112.48, type: "DEBIT" }, "BANK")).toBe(-11248);
    expect(valorInternoCentavos({ ...base, amount: -0.29, type: "CREDIT" }, "BANK")).toBe(29);
  });
  it("parcela leva o número no texto; compra à vista usa a data da compra", () => {
    const cartao = { ...contaCorrente, id: "card", tipo: "CREDIT" as const, subtipo: "CREDIT_CARD", nome: "Cartão" };
    const parcela = paraInterna(
      { ...base, accountId: "card", creditCardMetadata: { installmentNumber: 2, totalInstallments: 6 } },
      cartao,
    );
    expect(parcela.descricao).toBe("X (2/6)");
    const avista = paraInterna(
      { ...base, date: "2025-06-08T00:00:00.000Z", creditCardMetadata: { purchaseDate: "2025-06-05T15:00:00.000Z" } },
      cartao,
    );
    expect(avista.dia).toBe("2025-06-05");
  });
});

describe("contas e banco", () => {
  const conta: PluggyAccount = {
    id: "a",
    itemId: "i",
    type: "CREDIT",
    subtype: "CREDIT_CARD",
    name: "Mastercard Black",
    balance: 1209.5,
    creditData: { creditLimit: 3000, availableCreditLimit: 2000, balanceDueDate: "2022-01-03" },
  };
  it("cartão: fatura, limite, disponível e vencimento", () => {
    expect(mapearConta(conta, "Itaú")).toMatchObject({ saldo: 1209.5, limite: 3000, disponivel: 2000, vencimentoFatura: "2022-01-03" });
  });
  it("conector MeuPluggy: nome do banco pelo código COMPE", () => {
    const item = { id: "i", status: "UPDATED", connector: { name: "MeuPluggy" } } as PluggyItem;
    expect(identificarBanco(item, [{ ...conta, type: "BANK", bankData: { transferNumber: "260/0001/123-4" } }])).toBe("Nubank");
    expect(identificarBanco({ ...item, connector: { name: "Itaú" } }, [])).toBe("Itaú");
  });
});

describe("status da conexão", () => {
  const agora = Date.parse("2026-12-13T18:00:00Z");
  const item: PluggyItem = { id: "i", status: "UPDATED", executionStatus: "SUCCESS" };
  it("aguardando autorização expõe o link do Meu Pluggy", () => {
    const s = statusDaConexao(
      {
        ...item,
        status: "WAITING_USER_INPUT",
        executionStatus: "WAITING_USER_INPUT",
        parameter: { type: "oauth", data: "https://my.pluggy.ai/x", expiresAt: "2026-12-13T18:10:00Z" },
      },
      agora,
    );
    expect(s).toMatchObject({ status: "aguardando_autorizacao", urlAutorizacao: "https://my.pluggy.ai/x" });
  });
  it("link expirado vira erro; autorização vencida é sinalizada", () => {
    expect(
      statusDaConexao(
        { ...item, status: "WAITING_USER_INPUT", parameter: { type: "oauth", data: "u", expiresAt: "2026-12-13T17:00:00Z" } },
        agora,
      ).status,
    ).toBe("erro");
    expect(
      statusDaConexao({ ...item, status: "LOGIN_ERROR", error: { code: "USER_AUTHORIZATION_EXPIRED" } }, agora).status,
    ).toBe("autorizacao_vencida");
    expect(statusDaConexao(item, agora).status).toBe("conectado");
  });
});

describe("classificação (sem contar dinheiro em dobro)", () => {
  const hoje = "2026-12-13";
  it("transferência entre contas suas não vira receita nem despesa", () => {
    const r = classificar(
      [
        tx({ externalId: "sai", accountId: "cc", valorCentavos: -20000, dia: "2026-12-05" }),
        tx({ externalId: "entra", accountId: "cc2", valorCentavos: 20000, dia: "2026-12-06" }),
      ],
      hoje,
    );
    expect(r.transacoes).toHaveLength(0);
    expect(r.ignoradas.transferenciasEntreContas).toBe(2);
  });
  it("pagamento de fatura (no banco e no cartão) fica de fora; a compra no cartão entra", () => {
    const r = classificar(
      [
        tx({ externalId: "compra", accountId: "card", tipoConta: "CREDIT", valorCentavos: -45000, descricao: "LOJA X" }),
        tx({ externalId: "pag", valorCentavos: -45000, descricao: "PAGAMENTO FATURA CARTAO" }),
        tx({ externalId: "rec", accountId: "card", tipoConta: "CREDIT", valorCentavos: 45000, descricao: "Pagamento recebido" }),
      ],
      hoje,
    );
    expect(r.transacoes.map((t) => t.externalId)).toEqual(["compra"]);
    expect(r.transacoes[0]).toMatchObject({ type: "expense", value: 450 });
    expect(r.ignoradas.pagamentosDeFatura).toBe(2);
  });
  it("aplicação na caixinha/poupança e lançamentos futuros ficam de fora", () => {
    const r = classificar(
      [
        tx({ externalId: "apl", valorCentavos: -10000, descricao: "APLICACAO CAIXINHA" }),
        tx({ externalId: "poup", accountId: "pp", ehPoupanca: true, valorCentavos: 312, descricao: "RENDIMENTO" }),
        tx({ externalId: "fut", valorCentavos: -5000, dia: "2026-12-20" }),
      ],
      hoje,
    );
    expect(r.transacoes).toHaveLength(0);
    expect(r.ignoradas).toMatchObject({ reservasEAplicacoes: 2, futuras: 1 });
  });
  it("estorno no cartão entra como receita marcada; salário e compras ganham categoria", () => {
    const r = classificar(
      [
        tx({ externalId: "est", accountId: "card", tipoConta: "CREDIT", valorCentavos: 2000, descricao: "LOJA Y" }),
        tx({ externalId: "sal", valorCentavos: 180000, descricao: "SALARIO ACME LTDA" }),
        tx({ externalId: "uber", valorCentavos: -2370, descricao: "UBER *TRIP" }),
      ],
      hoje,
    );
    const porId = Object.fromEntries(r.transacoes.map((t) => [t.externalId, t]));
    expect(porId.est).toMatchObject({ type: "income", description: "Estorno · LOJA Y" });
    expect(porId.sal).toMatchObject({ type: "income", category: "Salário", value: 1800 });
    expect(porId.uber).toMatchObject({ type: "expense", category: "Transporte", value: 23.7 });
  });
  it("categorias da Pluggy em inglês viram as do app", () => {
    expect(categoriaDespesa("Groceries", "X")).toBe("Alimentação");
    expect(categoriaDespesa("Video streaming", "X")).toBe("Assinaturas");
    expect(categoriaDespesa(null, "DROGASIL 123")).toBe("Saúde");
    expect(categoriaDespesa("Algo novo", "Y")).toBe("Outros");
    expect(categoriaReceita(null, "RENDIMENTO CDB", null)).toBe("Investimentos");
  });
});
