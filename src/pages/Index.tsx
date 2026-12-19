import { useFinance } from "@/contexts/FinanceContext";
import {
  getCurrentMonthTransactions,
  getTotalByType,
  getBalance,
  getDailyLimit,
  formatCurrency,
} from "@/lib/financial-utils";
import StatCard from "@/components/StatCard";
import ExpensePieChart from "@/components/charts/ExpensePieChart";
import BalanceLineChart from "@/components/charts/BalanceLineChart";
import MonthlyBarChart from "@/components/charts/MonthlyBarChart";
import TransactionList from "@/components/TransactionList";
import { Wallet, TrendingUp, TrendingDown, CalendarClock, Landmark, AlertTriangle } from "lucide-react";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";

export default function DashboardPage() {
  const { transactions, bancos, lancamentosDeExemplo } = useFinance();
  const contasBancarias = bancos?.contas ?? [];
  const saldoNosBancos =
    contasBancarias
      .filter((c) => c.tipo === "BANK" && c.subtipo !== "SAVINGS_ACCOUNT")
      .reduce((s, c) => s + Math.round(c.saldo * 100), 0) / 100;
  const monthly = getCurrentMonthTransactions(transactions);
  const income = getTotalByType(monthly, "income");
  const expenses = getTotalByType(monthly, "expense");
  const balance = getBalance(monthly);
  const dailyLimit = getDailyLimit(balance);

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
        <h1 className="text-2xl md:text-3xl font-heading font-bold mb-1">Dashboard</h1>
        <p className="text-muted-foreground text-sm">Visão geral das suas finanças</p>
      </motion.div>

      {lancamentosDeExemplo.length > 0 && (
        <Link
          to="/bancos"
          className="glass-card p-4 flex items-center gap-3 border border-amber-500/40 hover:bg-secondary/40 transition-colors"
        >
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
          <p className="text-sm">
            Há {lancamentosDeExemplo.length} lançamento(s) de exemplo criados por uma versão antiga do app.{" "}
            <span className="text-primary underline">Ver e remover</span>
          </p>
        </Link>
      )}

      {/* Saldo real dos bancos (Meu Pluggy) */}
      <Link
        to="/bancos"
        className="glass-card p-4 flex items-center justify-between gap-3 hover:bg-secondary/40 transition-colors"
      >
        {contasBancarias.length > 0 ? (
          <div>
            <p className="text-sm text-muted-foreground">Saldo nos bancos (contas, sem poupança)</p>
            <p className="text-2xl font-heading font-bold text-primary">{formatCurrency(saldoNosBancos)}</p>
            {bancos?.atualizadoEm && (
              <p className="text-xs text-muted-foreground">
                Atualizado em {new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(bancos.atualizadoEm))}
              </p>
            )}
          </div>
        ) : (
          <div>
            <p className="font-medium">Conecte seus bancos</p>
            <p className="text-sm text-muted-foreground">Saldos e transações reais pelo Meu Pluggy (gratuito).</p>
          </div>
        )}
        <Landmark className="w-6 h-6 text-muted-foreground shrink-0" />
      </Link>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard title="Saldo do mês" value={formatCurrency(balance)} icon={Wallet} trend={balance >= 0 ? "up" : "down"} delay={0} />
        <StatCard title="Receitas" value={formatCurrency(income)} icon={TrendingUp} trend="up" delay={0.05} />
        <StatCard title="Despesas" value={formatCurrency(expenses)} icon={TrendingDown} trend="down" delay={0.1} />
        <StatCard title="Limite diário" value={formatCurrency(Math.max(0, dailyLimit))} subtitle="para manter saldo positivo" icon={CalendarClock} delay={0.15} />
      </div>

      {/* Charts */}
      <div className="grid lg:grid-cols-2 gap-6">
        <BalanceLineChart />
        <ExpensePieChart />
      </div>

      <MonthlyBarChart />

      {/* Recent transactions */}
      <div className="glass-card p-6">
        <h3 className="font-heading font-semibold mb-4">Transações Recentes</h3>
        <TransactionList limit={8} />
      </div>
    </div>
  );
}
