import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Landmark,
  Link2,
  Loader2,
  PiggyBank,
  RefreshCw,
  Trash2,
  Wallet,
} from "lucide-react";
import { useFinance } from "@/contexts/FinanceContext";
import { bancosApi } from "@/lib/bancos-api";
import type { Conexao, ContaBanco, RespostaConexoes, StatusConexao } from "@/lib/bancos-tipos";
import { formatCurrency, formatDate } from "@/lib/financial-utils";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { cn } from "@/lib/utils";

const ROTULO_STATUS: Record<StatusConexao, { texto: string; classe: string }> = {
  conectado: { texto: "Conectado", classe: "bg-primary/15 text-primary" },
  aguardando_autorizacao: { texto: "Aguardando sua autorização", classe: "bg-amber-500/15 text-amber-400" },
  atualizando: { texto: "Atualizando na Pluggy", classe: "bg-sky-500/15 text-sky-400" },
  autorizacao_vencida: { texto: "Autorização vencida", classe: "bg-destructive/15 text-destructive" },
  erro: { texto: "Com erro", classe: "bg-destructive/15 text-destructive" },
};

const DIA_MS = 86_400_000;
const INTERVALO_ACOMPANHAMENTO_MS = 3000;
const LIMITE_ACOMPANHAMENTO_MS = 12 * 60_000;

function dataHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
    .format(new Date(iso))
    .replace(",", " às");
}

interface Fluxo {
  itemId: string | null;
  url: string | null;
  etapa: "criando" | "aguardando" | "concluido" | "erro";
  mensagem?: string;
}

export default function BancosPage() {
  const { bancos, sincronizandoBancos, sincronizarBancos, lancamentosDeExemplo, removerLancamentosDeExemplo } =
    useFinance();
  const [lista, setLista] = useState<RespostaConexoes | null>(null);
  const [erroLista, setErroLista] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [fluxo, setFluxo] = useState<Fluxo | null>(null);
  const [removendo, setRemovendo] = useState<string | null>(null);
  const inicioAcompanhamento = useRef(0);

  const carregar = useCallback(async () => {
    try {
      setLista(await bancosApi.listar());
      setErroLista(null);
    } catch (e) {
      setErroLista(e instanceof Error ? e.message : "Não foi possível carregar as conexões.");
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const sincronizar = useCallback(async () => {
    try {
      const r = await sincronizarBancos();
      if (r.erros.length) toast.warning(`Sincronizado com avisos: ${r.erros[0]}`);
      else toast.success(`Bancos sincronizados: ${r.importadas} transações no período.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível sincronizar.");
    }
  }, [sincronizarBancos]);

  // Acompanha a autorização no Meu Pluggy até concluir (ou dar erro / expirar).
  useEffect(() => {
    if (!fluxo?.itemId || fluxo.etapa !== "aguardando") return;
    const itemId = fluxo.itemId;
    const timer = window.setInterval(async () => {
      if (Date.now() - inicioAcompanhamento.current > LIMITE_ACOMPANHAMENTO_MS) {
        setFluxo((f) => f && { ...f, etapa: "erro", mensagem: "O tempo para autorizar acabou. Cancele e tente de novo." });
        return;
      }
      try {
        const c = await bancosApi.status(itemId);
        if (c.status === "conectado") {
          setFluxo((f) => f && { ...f, etapa: "concluido" });
          toast.success(`${c.banco ?? "Banco"} conectado! Buscando as transações…`);
          await carregar();
          await sincronizar();
        } else if (c.status === "erro" || c.status === "autorizacao_vencida") {
          setFluxo((f) => f && { ...f, etapa: "erro", mensagem: c.mensagem ?? "A autorização não foi concluída." });
        } else if (c.urlAutorizacao) {
          setFluxo((f) => (f && f.url !== c.urlAutorizacao ? { ...f, url: c.urlAutorizacao } : f));
        }
      } catch {
        /* falha momentânea: tenta de novo no próximo ciclo */
      }
    }, INTERVALO_ACOMPANHAMENTO_MS);
    return () => window.clearInterval(timer);
  }, [fluxo?.itemId, fluxo?.etapa, carregar, sincronizar]);

  const conectar = async () => {
    // A janela é aberta já no clique (senão o navegador bloqueia o pop-up).
    const janela = window.open("about:blank", "meu-pluggy", "width=520,height=780");
    if (janela) janela.opener = null;
    setFluxo({ itemId: null, url: null, etapa: "criando" });
    try {
      const c = await bancosApi.conectar();
      inicioAcompanhamento.current = Date.now();
      setFluxo({ itemId: c.itemId, url: c.urlAutorizacao, etapa: "aguardando" });
      if (c.urlAutorizacao && janela && !janela.closed) janela.location.href = c.urlAutorizacao;
      else janela?.close();
      await carregar();
    } catch (e) {
      janela?.close();
      const mensagem = e instanceof Error ? e.message : "Não foi possível iniciar a conexão.";
      setFluxo({ itemId: null, url: null, etapa: "erro", mensagem });
      toast.error(mensagem);
    }
  };

  const remover = async (itemId: string) => {
    setRemovendo(itemId);
    try {
      await bancosApi.remover(itemId);
      if (fluxo?.itemId === itemId) setFluxo(null);
      toast.success("Conexão removida.");
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível remover.");
    } finally {
      setRemovendo(null);
    }
  };

  const contas = bancos?.contas ?? [];
  const saldoContas = contas
    .filter((c) => c.tipo === "BANK" && c.subtipo !== "SAVINGS_ACCOUNT")
    .reduce((s, c) => s + Math.round(c.saldo * 100), 0) / 100;
  const reservas = contas.filter((c) => c.subtipo === "SAVINGS_ACCOUNT").reduce((s, c) => s + Math.round(c.saldo * 100), 0) / 100;
  const faturas = contas.filter((c) => c.tipo === "CREDIT").reduce((s, c) => s + Math.round(c.saldo * 100), 0) / 100;
  const porBanco = contas.reduce<Record<string, ContaBanco[]>>((acc, c) => {
    (acc[c.banco] ??= []).push(c);
    return acc;
  }, {});
  const conexoes = lista?.conexoes ?? [];
  const limite = lista?.limite ?? 5;

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
        <h1 className="text-2xl md:text-3xl font-heading font-bold mb-1">Bancos</h1>
        <p className="text-muted-foreground text-sm">
          Seus bancos via Meu Pluggy (gratuito). Só dados reais: nada aqui é inventado.
        </p>
      </motion.div>

      {lancamentosDeExemplo.length > 0 && (
        <div className="glass-card p-4 border border-amber-500/40">
          <div className="flex flex-col md:flex-row md:items-center gap-3 justify-between">
            <div className="flex gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <p className="font-medium">
                  {lancamentosDeExemplo.length} lançamento(s) de exemplo criados por uma versão antiga do app
                </p>
                <p className="text-sm text-muted-foreground">
                  Ex.: {[...new Set(lancamentosDeExemplo.map((t) => `${t.description} (${formatCurrency(t.value)})`))].slice(0, 4).join(", ")}
                </p>
              </div>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline">Remover exemplos</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remover {lancamentosDeExemplo.length} lançamento(s) de exemplo?</AlertDialogTitle>
                  <AlertDialogDescription>
                    São os valores fictícios que o app criava sozinho (salário de R$ 5.500, aluguel de R$ 1.800, etc.).
                    Lançamentos seus e transações dos bancos não são afetados.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancelar</AlertDialogCancel>
                  <AlertDialogAction onClick={() => toast.success(`${removerLancamentosDeExemplo()} lançamento(s) de exemplo removido(s).`)}>
                    Remover
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      )}

      {/* Conexões */}
      <div className="glass-card p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="font-heading font-semibold">
              Conexões ({conexoes.length}/{limite})
            </h3>
            <p className="text-sm text-muted-foreground">
              Cada banco é autorizado uma vez no Meu Pluggy. O app guarda a conexão sozinho — não precisa copiar nada.
            </p>
          </div>
          <Button
            onClick={conectar}
            disabled={!lista?.configurado || fluxo?.etapa === "criando" || conexoes.length >= limite}
          >
            {fluxo?.etapa === "criando" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Link2 className="w-4 h-4" />}
            Conectar banco (Meu Pluggy)
          </Button>
        </div>

        {carregando && <p className="text-sm text-muted-foreground">Carregando conexões…</p>}
        {erroLista && (
          <p className="text-sm text-destructive" role="alert">
            {erroLista}
          </p>
        )}
        {lista && !lista.configurado && (
          <div className="rounded-lg bg-amber-500/10 p-3 text-sm" role="alert">
            Pluggy não configurada. Coloque <code>PLUGGY_CLIENT_ID</code> e <code>PLUGGY_CLIENT_SECRET</code> no arquivo{" "}
            <code>.env</code> e reinicie o <code>npm run dev</code>.
          </div>
        )}

        {fluxo && fluxo.etapa !== "concluido" && (
          <div className="rounded-lg bg-secondary/60 p-4 text-sm space-y-2" aria-live="polite">
            {fluxo.etapa === "criando" && <p>Criando a conexão na Pluggy…</p>}
            {fluxo.etapa === "aguardando" && (
              <>
                <p className="font-medium flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Aguardando sua autorização no Meu Pluggy
                </p>
                <ol className="list-decimal pl-5 text-muted-foreground space-y-1">
                  <li>Na janela que abriu, entre com a sua conta do Meu Pluggy.</li>
                  <li>Escolha o banco e autorize. (Para outro banco, conecte de novo depois.)</li>
                  <li>Volte para cá: o app percebe sozinho quando terminar.</li>
                </ol>
                {fluxo.url && (
                  <a
                    href={fluxo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-primary underline"
                  >
                    A janela não abriu? Clique aqui para autorizar <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </>
            )}
            {fluxo.etapa === "erro" && (
              <div className="flex flex-col md:flex-row md:items-center gap-2 justify-between">
                <p className="text-destructive">{fluxo.mensagem}</p>
                <div className="flex gap-2">
                  {fluxo.itemId && (
                    <Button variant="outline" size="sm" onClick={() => remover(fluxo.itemId as string)}>
                      Cancelar conexão
                    </Button>
                  )}
                  <Button variant="ghost" size="sm" onClick={() => setFluxo(null)}>
                    Fechar
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {lista?.configurado && conexoes.length === 0 && !carregando && (
          <p className="text-sm text-muted-foreground">
            Nenhum banco conectado ainda. Antes, conecte seus bancos em{" "}
            <a href="https://meu.pluggy.ai" target="_blank" rel="noopener noreferrer" className="text-primary underline">
              meu.pluggy.ai
            </a>{" "}
            e depois toque em “Conectar banco”.
          </p>
        )}

        <ul className="space-y-2">
          {conexoes.map((c: Conexao) => {
            const rotulo = ROTULO_STATUS[c.status];
            const diasConsentimento = c.consentimentoExpiraEm
              ? Math.ceil((Date.parse(c.consentimentoExpiraEm) - Date.now()) / DIA_MS)
              : null;
            return (
              <li key={c.itemId} className="flex flex-col md:flex-row md:items-center gap-3 p-3 rounded-lg bg-secondary/50">
                <Landmark className="w-5 h-5 text-muted-foreground shrink-0" />
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">
                    {c.banco ?? (c.status === "aguardando_autorizacao" ? "Novo banco" : "Conexão")}
                  </p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className={cn("px-2 py-0.5 rounded-full font-medium", rotulo.classe)}>{rotulo.texto}</span>
                    {c.consentimentoExpiraEm && <span>Autorização até {formatDate(c.consentimentoExpiraEm)}</span>}
                    {diasConsentimento !== null && diasConsentimento > 0 && diasConsentimento < 30 && (
                      <span className="text-amber-400">vence em {diasConsentimento} dia(s) — reconecte</span>
                    )}
                  </div>
                  {c.mensagem && <p className="text-xs text-destructive mt-1">{c.mensagem}</p>}
                </div>
                <div className="flex gap-2">
                  {c.status === "aguardando_autorizacao" && c.urlAutorizacao && (
                    <Button asChild variant="outline" size="sm">
                      <a
                        href={c.urlAutorizacao}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => {
                          inicioAcompanhamento.current = Date.now();
                          setFluxo({ itemId: c.itemId, url: c.urlAutorizacao, etapa: "aguardando" });
                        }}
                      >
                        Autorizar <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </Button>
                  )}
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-destructive"
                        disabled={removendo === c.itemId}
                        aria-label={`Remover conexão ${c.banco ?? c.itemId}`}
                      >
                        {removendo === c.itemId ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remover esta conexão?</AlertDialogTitle>
                        <AlertDialogDescription>
                          O app deixa de ler {c.banco ?? "este banco"} (a conexão é apagada da sua aplicação na Pluggy;
                          sua conta no Meu Pluggy continua igual). As transações já importadas continuam aqui.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancelar</AlertDialogCancel>
                        <AlertDialogAction onClick={() => remover(c.itemId)}>Remover</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Saldos */}
      <div className="glass-card p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="font-heading font-semibold">Contas e saldos</h3>
            <p className="text-sm text-muted-foreground">
              {bancos?.atualizadoEm ? `Atualizado em ${dataHora(bancos.atualizadoEm)}` : "Ainda não sincronizado"} · o Meu
              Pluggy atualiza os bancos a cada 24 h.
            </p>
          </div>
          <Button variant="outline" onClick={sincronizar} disabled={sincronizandoBancos}>
            <RefreshCw className={cn("w-4 h-4", sincronizandoBancos && "animate-spin")} />
            {sincronizandoBancos ? "Sincronizando…" : "Sincronizar agora"}
          </Button>
        </div>

        {contas.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhuma conta lida ainda.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="stat-card">
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <Wallet className="w-4 h-4" /> Saldo nas contas
                </p>
                <p className="text-2xl font-heading font-bold text-primary">{formatCurrency(saldoContas)}</p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <PiggyBank className="w-4 h-4" /> Poupança / reservas
                </p>
                <p className="text-2xl font-heading font-bold">{formatCurrency(reservas)}</p>
              </div>
              <div className="stat-card">
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <CreditCard className="w-4 h-4" /> Faturas em aberto
                </p>
                <p className="text-2xl font-heading font-bold text-destructive">{formatCurrency(faturas)}</p>
              </div>
            </div>
            {Object.entries(porBanco).map(([banco, lista]) => (
              <div key={banco}>
                <p className="font-medium mb-2">{banco}</p>
                <ul className="space-y-2">
                  {lista.map((c) => (
                    <li key={c.id} className="flex items-center justify-between gap-3 p-3 rounded-lg bg-secondary/50 text-sm">
                      <div className="min-w-0">
                        <p className="truncate">{c.nome}</p>
                        <p className="text-xs text-muted-foreground">
                          {c.tipo === "CREDIT"
                            ? [
                                "Cartão de crédito",
                                c.limite !== null ? `limite ${formatCurrency(c.limite)}` : null,
                                c.disponivel !== null ? `disponível ${formatCurrency(c.disponivel)}` : null,
                                c.vencimentoFatura ? `vence ${formatDate(`${c.vencimentoFatura}T12:00:00-03:00`)}` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : c.subtipo === "SAVINGS_ACCOUNT"
                              ? "Poupança"
                              : "Conta corrente"}
                        </p>
                      </div>
                      <span className={cn("font-semibold", c.tipo === "CREDIT" && "text-destructive")}>
                        {c.tipo === "CREDIT" ? "Fatura " : ""}
                        {formatCurrency(c.saldo)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </>
        )}

        {bancos && (
          <div className="text-sm text-muted-foreground space-y-1 border-t border-border pt-3">
            <p className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-primary" /> {bancos.importadas} transação(ões) dos últimos 90 dias em
              Transações (marcadas com o nome da conta).
            </p>
            <p>
              Não entraram como receita/despesa (para não contar em dobro): {bancos.ignoradas.transferenciasEntreContas}{" "}
              transferência(s) entre suas contas, {bancos.ignoradas.pagamentosDeFatura} pagamento(s) de fatura,{" "}
              {bancos.ignoradas.reservasEAplicacoes} aplicação(ões)/resgate(s) e {bancos.ignoradas.futuras} lançamento(s)
              futuro(s).
            </p>
            {bancos.erros.map((e) => (
              <p key={e} className="text-destructive" role="alert">
                {e}
              </p>
            ))}
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        A conexão com os bancos funciona só com o app aberto neste computador (http://localhost:8080). O Client Secret
        fica no arquivo .env e nunca é enviado ao navegador.
      </p>
    </div>
  );
}
