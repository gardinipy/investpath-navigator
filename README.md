# FinançasPro

Aplicação web para registrar transações, acompanhar o orçamento e simular investimentos.

## Requisitos

- Node.js 18 ou superior
- npm

## Como executar

```sh
npm install
npm run dev
```

O servidor local sobe em `http://localhost:8080`.

## Scripts

- `npm run dev` — ambiente de desenvolvimento
- `npm run build` — build de produção
- `npm run preview` — visualiza o build
- `npm test` — testes unitários

## Importação de extrato

Na página **Transações**, é possível importar arquivos CSV, OFX/QFX, QIF e PDF exportados pelo internet banking. CSV e OFX costumam ser os formatos mais precisos.

## Bancos conectados (Meu Pluggy)

A página **Bancos** lê saldos e transações reais dos seus bancos pelo [Meu Pluggy](https://meu.pluggy.ai) (gratuito, uso pessoal, até 5 conexões). O app não cria nenhum dado fictício.

### Configurar (uma vez)

1. Conecte seus bancos em [meu.pluggy.ai](https://meu.pluggy.ai).
2. Em [dashboard.pluggy.ai](https://dashboard.pluggy.ai), com a mesma conta, crie uma Application e copie o **Client ID** e o **Client Secret**.
3. Copie `.env.example` para `.env` e preencha `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET`. Reinicie o `npm run dev`.

### Conectar cada banco (sem copiar itemId)

Em **Bancos → Conectar banco (Meu Pluggy)**:

1. Abre uma janela do Meu Pluggy: entre com a sua conta, escolha o banco e autorize.
2. A janela fecha e o app percebe sozinho; as transações dos últimos 90 dias aparecem em **Transações** (com o nome da conta).
3. Repita para cada banco (a Pluggy pede uma autorização por banco). A autorização vale 1 ano.

Por trás: o servidor local cria a conexão com `POST /items` no conector MeuPluggy (id 200, OAuth, sem senha) e recebe o `itemId` na hora; ele fica em `.dados-bancos/conexoes.json` (ignorado pelo git).

### Como funciona e segurança

- `server/pluggy/` é um plugin do Vite que roda **no Node**, em `npm run dev` e `npm run preview`. O Client Secret fica nele e **nunca vai para o navegador** (variáveis sem prefixo `VITE_`).
- A API `/api/bancos` só responde ao próprio computador (`localhost`). Pelo IP da rede ou por outro site ela responde 403. Por isso a conexão com os bancos funciona só no PC onde o app roda; o build estático (`npm run build` hospedado) não tem essa API.
- Para não contar dinheiro em dobro, **não** entram como receita/despesa: transferências entre suas contas, pagamentos de fatura (as compras do cartão já entram uma a uma), aplicações/resgates/poupança e lançamentos com data futura. Estornos no cartão entram como receita marcada "Estorno".
- Sincronizar substitui só as transações bancárias dos últimos 90 dias das contas lidas sem erro. Seus lançamentos manuais e importados nunca são tocados; uma transação do banco que você apagar não volta.
- A sincronização roda ao abrir o app (se a última tiver mais de 6 h) e no botão **Sincronizar agora**. O Meu Pluggy atualiza os bancos a cada 24 h; não dá para forçar.
- Versões antigas criavam lançamentos de exemplo (salário R$ 5.500, aluguel R$ 1.800…). Se ainda estiverem no seu navegador, o app avisa e oferece **Remover exemplos**.
