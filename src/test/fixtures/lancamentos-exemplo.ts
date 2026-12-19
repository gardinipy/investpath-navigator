// Lançamentos FICTÍCIOS usados só nos testes (antes o app os criava quando o navegador estava vazio).
// O app não importa este arquivo.
import type { Transaction } from "@/lib/financial-utils";

export function generateDemoTransactions(): Transaction[] {
  const now = new Date();
  const transactions: Transaction[] = [];
  const id = () => Math.random().toString(36).substring(2, 9);

  // Current month income
  transactions.push({
    id: id(),
    value: 5500,
    category: "Salário",
    type: "income",
    description: "Salário mensal",
    date: new Date(now.getFullYear(), now.getMonth(), 5).toISOString(),
    isRecurring: true,
    recurringFrequency: "monthly",
    salaryReceiptType: "business_day",
    salaryBusinessDay: 5,
  });
  transactions.push({
    id: id(),
    value: 1200,
    category: "Freelance",
    type: "income",
    description: "Projeto web",
    date: new Date(now.getFullYear(), now.getMonth(), 12).toISOString(),
  });

  // Expenses
  const expenses = [
    {
      value: 1800,
      category: "Moradia",
      desc: "Aluguel",
      day: 5,
      recurring: true,
    },
    {
      value: 850,
      category: "Alimentação",
      desc: "Supermercado",
      day: 7,
      recurring: false,
    },
    {
      value: 350,
      category: "Transporte",
      desc: "Combustível e transporte",
      day: 3,
      recurring: false,
    },
    {
      value: 200,
      category: "Saúde",
      desc: "Plano de saúde",
      day: 10,
      recurring: true,
    },
  ];

  expenses.forEach((e) => {
    transactions.push({
      id: id(),
      value: e.value,
      category: e.category,
      type: "expense",
      description: e.desc,
      date: new Date(
        now.getFullYear(),
        now.getMonth(),
        Math.min(e.day, now.getDate()),
      ).toISOString(),
      isRecurring: e.recurring,
      recurringFrequency: e.recurring ? "monthly" : undefined,
    });
  });

  return transactions;
}
