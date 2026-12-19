/**
 * Tipos trocados entre o servidor local (server/pluggy) e a tela Bancos.
 * Nenhum segredo trafega por aqui: só dados das suas contas.
 */

export type StatusConexao =
  | "conectado"
  | "aguardando_autorizacao"
  | "atualizando"
  | "autorizacao_vencida"
  | "erro";

export interface Conexao {
  itemId: string;
  banco: string | null;
  status: StatusConexao;
  /** Mensagem amigável quando há problema. */
  mensagem: string | null;
  /** Link para autorizar no Meu Pluggy (só enquanto aguarda autorização). */
  urlAutorizacao: string | null;
  urlExpiraEm: string | null;
  consentimentoExpiraEm: string | null;
  atualizadoEm: string | null;
}

export interface RespostaConexoes {
  configurado: boolean;
  limite: number;
  conexoes: Conexao[];
}

export interface ContaBanco {
  id: string;
  itemId: string;
  banco: string;
  nome: string;
  tipo: "BANK" | "CREDIT";
  subtipo: string;
  /** Conta: saldo disponível. Cartão: fatura em aberto (valor usado). Em reais. */
  saldo: number;
  limite: number | null;
  disponivel: number | null;
  vencimentoFatura: string | null; // AAAA-MM-DD
}

export interface TransacaoBanco {
  /** id da transação na Pluggy (para não duplicar). */
  externalId: string;
  accountId: string;
  conta: string; // "Banco · Conta"
  date: string; // ISO ao meio-dia de Brasília do dia da transação
  description: string;
  value: number; // positivo, em reais
  type: "income" | "expense";
  category: string;
  pending: boolean;
}

export interface ResumoIgnoradas {
  transferenciasEntreContas: number;
  pagamentosDeFatura: number;
  reservasEAplicacoes: number;
  futuras: number;
}

export interface RespostaDados {
  desde: string; // AAAA-MM-DD
  atualizadoEm: string; // ISO
  contas: ContaBanco[];
  /** Contas cujas transações foram lidas sem erro (só elas são substituídas no app). */
  contasSincronizadas: string[];
  transacoes: TransacaoBanco[];
  ignoradas: ResumoIgnoradas;
  erros: string[];
}
