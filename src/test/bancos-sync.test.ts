import { describe, expect, it } from "vitest";
import { aplicarDadosDosBancos, transacaoDoBanco } from "@/lib/bancos-sync";
import type { TransacaoBanco } from "@/lib/bancos-tipos";
import { ehLancamentoDeExemplo } from "@/lib/dados-exemplo";
import type { Transaction } from "@/lib/financial-utils";
import { generateDemoTransactions } from "./fixtures/lancamentos-exemplo";

function doBanco(p: Partial<TransacaoBanco> & { externalId: string }): TransacaoBanco {
  return {
    accountId: "cc",
    conta: "Nubank · Conta",
    date: "2026-12-05T12:00:00-03:00",
    description: "PADARIA",
    value: 45.9,
    type: "expense",
    category: "Alimentação",
    pending: false,
    ...p,
  };
}

const manual: Transaction = { id: "m1", value: 30, category: "Alimentação", type: "expense", description: "Feira", date: "2026-12-04T12:00:00.000Z" };

describe("sincronização com os bancos", () => {
  it("nunca mexe nos seus lançamentos e não duplica ao sincronizar de novo", () => {
    const dados = { desde: "2026-09-15", contasSincronizadas: ["cc"], transacoes: [doBanco({ externalId: "t1" })] };
    const uma = aplicarDadosDosBancos([manual], dados, new Set());
    const duas = aplicarDadosDosBancos(uma, dados, new Set());
    expect(duas).toHaveLength(2);
    expect(duas.find((t) => t.id === "m1")).toEqual(manual);
    expect(duas.find((t) => t.externalId === "t1")).toMatchObject({ source: "bank", account: "Nubank · Conta", value: 45.9 });
  });

  it("substitui a janela: transação de cartão que mudou de id na Pluggy não fica duplicada", () => {
    const antes = aplicarDadosDosBancos([], { desde: "2026-09-15", contasSincronizadas: ["card"], transacoes: [doBanco({ externalId: "velha", accountId: "card" })] }, new Set());
    const depois = aplicarDadosDosBancos(antes, { desde: "2026-09-15", contasSincronizadas: ["card"], transacoes: [doBanco({ externalId: "nova", accountId: "card" })] }, new Set());
    expect(depois.map((t) => t.externalId)).toEqual(["nova"]);
  });

  it("conta que falhou na sincronização mantém as transações que já tinha", () => {
    const antes = [transacaoDoBanco(doBanco({ externalId: "t1", accountId: "cc2" }))];
    const depois = aplicarDadosDosBancos(antes, { desde: "2026-09-15", contasSincronizadas: ["cc"], transacoes: [] }, new Set());
    expect(depois.map((t) => t.externalId)).toEqual(["t1"]);
  });

  it("transação do banco que você apagou não volta", () => {
    const depois = aplicarDadosDosBancos([], { desde: "2026-09-15", contasSincronizadas: ["cc"], transacoes: [doBanco({ externalId: "t1" })] }, new Set(["t1"]));
    expect(depois).toHaveLength(0);
  });
});

describe("lançamentos de exemplo das versões antigas", () => {
  it("reconhece os exemplos e não confunde com os seus nem com os do banco", () => {
    const exemplos = generateDemoTransactions();
    expect(exemplos.every(ehLancamentoDeExemplo)).toBe(true);
    expect(ehLancamentoDeExemplo(manual)).toBe(false);
    expect(ehLancamentoDeExemplo({ ...exemplos[0], source: "bank" })).toBe(false);
    expect(ehLancamentoDeExemplo({ ...exemplos[2], value: 1750 })).toBe(false);
  });
});
