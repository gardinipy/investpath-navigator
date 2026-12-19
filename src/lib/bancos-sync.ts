import type { RespostaDados, TransacaoBanco } from "./bancos-tipos";
import type { Transaction } from "./financial-utils";

export function transacaoDoBanco(t: TransacaoBanco): Transaction {
  return {
    id: `bank-${t.externalId}`,
    value: t.value,
    category: t.category,
    type: t.type,
    description: t.description,
    date: t.date,
    source: "bank",
    externalId: t.externalId,
    bankAccountId: t.accountId,
    account: t.conta,
    pending: t.pending,
  };
}

/**
 * Aplica o que veio dos bancos sem bagunçar o resto:
 * - lançamentos seus (manuais ou de arquivo) nunca são tocados;
 * - só as transações bancárias das contas lidas SEM erro, dentro da janela
 *   sincronizada, são substituídas (a Pluggy às vezes troca o id de transações
 *   de cartão no fechamento da fatura — substituir a janela evita duplicatas);
 * - transações bancárias que você apagou (ignoradas) não voltam.
 */
export function aplicarDadosDosBancos(
  atuais: Transaction[],
  dados: Pick<RespostaDados, "desde" | "contasSincronizadas" | "transacoes">,
  ignoradas: ReadonlySet<string>,
): Transaction[] {
  const inicioJanela = new Date(`${dados.desde}T00:00:00-03:00`).getTime();
  const contasOk = new Set(dados.contasSincronizadas);
  const mantidas = atuais.filter(
    (t) =>
      !(
        t.source === "bank" &&
        t.bankAccountId &&
        contasOk.has(t.bankAccountId) &&
        new Date(t.date).getTime() >= inicioJanela
      ),
  );
  const presentes = new Set(mantidas.filter((t) => t.source === "bank").map((t) => t.externalId));
  const novas = dados.transacoes
    .filter((t) => contasOk.has(t.accountId) && !ignoradas.has(t.externalId) && !presentes.has(t.externalId))
    .map(transacaoDoBanco);
  return [...novas, ...mantidas];
}
