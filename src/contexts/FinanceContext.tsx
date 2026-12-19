import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { Transaction, getBusinessDay } from "@/lib/financial-utils";
import { bancosApi } from "@/lib/bancos-api";
import { aplicarDadosDosBancos } from "@/lib/bancos-sync";
import type { ContaBanco, RespostaDados, ResumoIgnoradas } from "@/lib/bancos-tipos";
import { ehLancamentoDeExemplo } from "@/lib/dados-exemplo";

/** Último retrato dos bancos (saldos e resumo da sincronização). */
export interface ResumoBancos {
  contas: ContaBanco[];
  atualizadoEm: string;
  importadas: number;
  ignoradas: ResumoIgnoradas;
  erros: string[];
}

interface FinanceContextType {
  transactions: Transaction[];
  addTransaction: (t: Omit<Transaction, "id">) => void;
  removeTransaction: (id: string) => void;
  importTransactions: (items: Omit<Transaction, "id">[]) => void;
  /** Bancos (Meu Pluggy) */
  bancos: ResumoBancos | null;
  sincronizandoBancos: boolean;
  sincronizarBancos: () => Promise<ResumoBancos>;
  /** Lançamentos de exemplo criados por versões antigas do app. */
  lancamentosDeExemplo: Transaction[];
  removerLancamentosDeExemplo: () => number;
}

const FinanceContext = createContext<FinanceContextType | null>(null);

const STORAGE_KEY = "meu_investpath_transacoes";
const CHAVE_BANCOS = "meu_investpath_bancos_resumo";
const CHAVE_IGNORADAS = "meu_investpath_bancos_ignoradas";
const HORAS_AUTO_SYNC = 6;

function ler<T>(chave: string, padrao: T): T {
  try {
    const salvo = localStorage.getItem(chave);
    return salvo ? (JSON.parse(salvo) as T) : padrao;
  } catch (error) {
    console.error(`Erro ao ler ${chave} do localStorage`, error);
    return padrao;
  }
}

function gravar(chave: string, valor: unknown) {
  try {
    localStorage.setItem(chave, JSON.stringify(valor));
  } catch (error) {
    console.error(`Erro ao salvar ${chave} no localStorage`, error);
  }
}

export function FinanceProvider({ children }: { children: React.ReactNode }) {
  // Sem dados fictícios: começa vazio até você lançar algo ou conectar um banco.
  const [transactions, setTransactions] = useState<Transaction[]>(() => ler<Transaction[]>(STORAGE_KEY, []));
  const [bancos, setBancos] = useState<ResumoBancos | null>(() => ler<ResumoBancos | null>(CHAVE_BANCOS, null));
  const [sincronizandoBancos, setSincronizando] = useState(false);
  const ignoradasRef = useRef<Set<string>>(new Set(ler<string[]>(CHAVE_IGNORADAS, [])));

  // Salva no localStorage sempre que a lista de transações mudar
  useEffect(() => {
    gravar(STORAGE_KEY, transactions);
  }, [transactions]);

  // AUTOMATIZAÇÃO INTELIGENTE: Verifica recorrências individualmente
  useEffect(() => {
    if (transactions.length === 0) return;

    const today = new Date();
    const currentMonth = today.getMonth();
    const currentYear = today.getFullYear();

    const recurringTransactions = transactions.filter((t) => t.isRecurring);

    if (recurringTransactions.length > 0) {
      const newTransactions: Transaction[] = [];

      recurringTransactions.forEach((t) => {
        const originalDate = new Date(t.date);

        // 1. Se a transação for deste mês ou de um mês futuro, não precisamos gerar cópia
        if (
          originalDate.getFullYear() > currentYear ||
          (originalDate.getFullYear() === currentYear &&
            originalDate.getMonth() >= currentMonth)
        ) {
          return;
        }

        // 2. Verifica se JÁ GERÁMOS esta transação específica neste mês
        const isBiweekly =
          t.category === "Salário" && t.recurringFrequency === "biweekly";
        const expectedValue = isBiweekly ? t.value / 2 : t.value;

        const alreadyGenerated = transactions.some((existing) => {
          const d = new Date(existing.date);
          return (
            d.getMonth() === currentMonth &&
            d.getFullYear() === currentYear &&
            existing.description.includes(t.description) &&
            existing.value === expectedValue
          );
        });

        if (alreadyGenerated) return; // Se já gerou, salta para a próxima

        // 3. Calcula a nova data
        let newDateStr = t.date;
        if (
          t.category === "Salário" &&
          t.salaryReceiptType === "business_day" &&
          t.salaryBusinessDay
        ) {
          const newDate = getBusinessDay(
            today.getFullYear(),
            today.getMonth(),
            t.salaryBusinessDay,
          );
          newDateStr = newDate.toISOString();
        } else {
          const newDate = new Date(
            today.getFullYear(),
            today.getMonth(),
            originalDate.getDate(),
          );
          newDateStr = newDate.toISOString();
        }

        // 4. Lógica para salário quinzenal (cria duas transações)
        if (isBiweekly) {
          const date1 = getBusinessDay(
            today.getFullYear(),
            today.getMonth(),
            5,
          );
          newTransactions.push({
            ...t,
            id: Math.random().toString(36).substring(2, 9),
            value: t.value / 2,
            date: date1.toISOString(),
            description: `${t.description} (1ª Quinzena)`,
          });

          const date2 = new Date(today.getFullYear(), today.getMonth(), 20);
          newTransactions.push({
            ...t,
            id: Math.random().toString(36).substring(2, 9),
            value: t.value / 2,
            date: date2.toISOString(),
            description: `${t.description} (2ª Quinzena)`,
          });
          return;
        }

        // 5. Adiciona a transação normal recorrente
        newTransactions.push({
          ...t,
          id: Math.random().toString(36).substring(2, 9),
          date: newDateStr,
        });
      });

      // Se encontrou transações novas para gerar, adiciona à lista
      if (newTransactions.length > 0) {
        setTransactions((prev) => [...newTransactions, ...prev]);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // O array vazio faz com que corra apenas no refresh

  const addTransaction = useCallback((t: Omit<Transaction, "id">) => {
    setTransactions((prev) => [
      { ...t, id: Math.random().toString(36).substring(2, 9) },
      ...prev,
    ]);
  }, []);

  const removeTransaction = useCallback((id: string) => {
    setTransactions((prev) => {
      const alvo = prev.find((t) => t.id === id);
      // Transação do banco apagada por você não volta na próxima sincronização.
      if (alvo?.source === "bank" && alvo.externalId) {
        ignoradasRef.current.add(alvo.externalId);
        gravar(CHAVE_IGNORADAS, [...ignoradasRef.current]);
      }
      return prev.filter((t) => t.id !== id);
    });
  }, []);

  const importTransactions = useCallback((items: Omit<Transaction, "id">[]) => {
    const newItems: Transaction[] = items.map((t) => ({
      ...t,
      id: Math.random().toString(36).substring(2, 9),
    }));
    setTransactions((prev) => [...newItems, ...prev]);
  }, []);

  const sincronizarBancos = useCallback(async (): Promise<ResumoBancos> => {
    setSincronizando(true);
    try {
      const dados: RespostaDados = await bancosApi.dados();
      const contasOk = new Set(dados.contasSincronizadas);
      const resumo: ResumoBancos = {
        contas: dados.contas,
        atualizadoEm: dados.atualizadoEm,
        importadas: dados.transacoes.filter((t) => contasOk.has(t.accountId)).length,
        ignoradas: dados.ignoradas,
        erros: dados.erros,
      };
      setTransactions((prev) => aplicarDadosDosBancos(prev, dados, ignoradasRef.current));
      setBancos(resumo);
      gravar(CHAVE_BANCOS, resumo);
      return resumo;
    } finally {
      setSincronizando(false);
    }
  }, []);

  // Ao abrir o app: busca os bancos se a última sincronização tiver mais de 6 h.
  useEffect(() => {
    const ultima = bancos?.atualizadoEm ? Date.parse(bancos.atualizadoEm) : 0;
    if (Date.now() - ultima < HORAS_AUTO_SYNC * 3_600_000) return;
    sincronizarBancos().catch(() => {
      /* sem API local (ex.: build estático) ou Pluggy fora do ar: a tela Bancos mostra o erro */
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lancamentosDeExemplo = useMemo(() => transactions.filter(ehLancamentoDeExemplo), [transactions]);

  const removerLancamentosDeExemplo = useCallback(() => {
    const quantidade = lancamentosDeExemplo.length;
    const ids = new Set(lancamentosDeExemplo.map((t) => t.id));
    setTransactions((prev) => prev.filter((t) => !ids.has(t.id)));
    return quantidade;
  }, [lancamentosDeExemplo]);

  return (
    <FinanceContext.Provider
      value={{
        transactions,
        addTransaction,
        removeTransaction,
        importTransactions,
        bancos,
        sincronizandoBancos,
        sincronizarBancos,
        lancamentosDeExemplo,
        removerLancamentosDeExemplo,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
}

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error("useFinance must be used within FinanceProvider");
  return ctx;
}
