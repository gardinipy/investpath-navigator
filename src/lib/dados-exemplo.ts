import type { Transaction } from "./financial-utils";

/**
 * Versões anteriores do app criavam lançamentos de EXEMPLO quando o navegador
 * estava vazio (e os recorrentes se copiavam todo mês). Estas são as
 * "assinaturas" exatas deles, para você poder identificá-los e removê-los.
 * O app não cria mais nenhum dado fictício.
 */
const ASSINATURAS: { description: string; value: number; category: string; type: Transaction["type"] }[] = [
  { description: "Salário mensal", value: 5500, category: "Salário", type: "income" },
  { description: "Projeto web", value: 1200, category: "Freelance", type: "income" },
  { description: "Aluguel", value: 1800, category: "Moradia", type: "expense" },
  { description: "Supermercado", value: 850, category: "Alimentação", type: "expense" },
  { description: "Combustível e transporte", value: 350, category: "Transporte", type: "expense" },
  { description: "Plano de saúde", value: 200, category: "Saúde", type: "expense" },
];

export function ehLancamentoDeExemplo(t: Transaction): boolean {
  if (t.source === "bank") return false;
  return ASSINATURAS.some(
    (a) => a.description === t.description && a.value === t.value && a.category === t.category && a.type === t.type,
  );
}
