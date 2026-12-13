# O painel e o daemon: contrato de dados

Até agora o painel (`app/index.html`) era um protótipo: 1607 linhas, dez telas,
e **um único endereço do daemon** sendo chamado (`POST /api/agent/runs`). Todo o
resto era dado embutido na página — projetos de mentira, feed sorteado de uma
lista fixa, `v0.8.2` no canto quando a versão é `0.1.0`, um relógio contando a
partir de `new Date(2026,9,27,14,3,2)` e um "uptime 12d 04h" escrito à mão.

Isso é pior que uma tela vazia: a página renderiza inteira, parece funcionar, e
não fala com o daemon em momento nenhum. Este documento é o contrato que liga as
duas metades.

## A invariante que manda em tudo

> **O painel não inventa dado.** Fatia sem resposta do daemon mostra o estado
> dela (`carregando`, `vazio`, `erro`) — nunca um valor plausível.

É a regra que o protótipo quebrava em dez telas ao mesmo tempo. Um número errado
na tela de custos é pior que um traço: o traço você questiona, o número você usa
para decidir. Todo mapeador de tela recebe `fatia.estado` junto com os dados e
tem que renderizar os três casos.

## As três camadas

```
daemon (FastAPI, :7420)
   │  HTTP + /ws
   ▼
app/assets/lea-dados.js      ← cliente e loja: busca, normaliza, assina /ws
   │  window.LeaDados.estado
   ▼
app/assets/paineis/<tela>.js ← mapeadores: estado normalizado → variáveis do template
   │  window.LeaPaineis.<tela>(estado, LeaUI)
   ▼
app/index.html               ← template (`<x-dc>`) + componente (`renderVals`)
```

A divisão existe por um motivo prático: `app/index.html` é um arquivo só, e a
camada visual veio de uma ferramenta de design cujo compilador **não está neste
repositório** (`dc-runtime.js` diz no cabeçalho que é gerado de `dc-runtime/src/*.ts`
com `bun`). Mexer no mínimo possível dentro dele, e manter dados e apresentação
em arquivos próprios, é o que permite evoluir o painel sem poder reconstruí-lo.

## Camada 2: a loja (`window.LeaDados`)

```js
LeaDados.iniciar({base, token})  // carga inicial + abre /ws; idempotente
LeaDados.estado                  // sempre legível, mesmo antes da primeira resposta
LeaDados.assinar(fn)             // fn(estado) a cada mudança → devolve cancelar()
LeaDados.recarregar(chave)       // força refetch de uma fatia ('projetos', 'custo', ...)
LeaDados.agir(acao, dados)       // escritas (aprovar, lançar sessão, parar)
```

O token sai de `localStorage.lea_token` ou da query string (`?token=`), que é
como `lea dashboard` entrega a página. Sem token o daemon responde 401 e a loja
registra `erro` na fatia — não cai para dado de mentira.

### `LeaDados.estado`

Cada fatia é `{estado: 'carregando'|'pronto'|'vazio'|'erro', em: <timestamp>, erro: <msg|null>, dados: ...}`.

| fatia | dados | origem |
|---|---|---|
| `conexao` | `{ligado, versao, desde}` | `GET /api/health` + `/ws` |
| `sistema` | `{cpu_percent, memory_percent, memory_used_gb, memory_total_gb}` | `GET /api/overview` |
| `contadores` | `{sessions_active, sessions_paused, pages, pages_hot, pages_warm, handoffs_pending, projects, skills, cron_active}` | `GET /api/overview` |
| `custo` | `{hoje_brl, orcamento_brl, usd_brl, total_brl, entradas[]}` | `GET /api/overview` + `GET /api/costs` |
| `servidor` | `{host, port, exposed}` | `GET /api/overview` |
| `projetos` | `[{id, slug, name, path, remote, branch, autonomy}]` | `GET /api/projects` |
| `sessoes` | `[{id, project_id, harness, status, mode, branch, started_at, task}]` | `GET /api/sessions` |
| `eventos` | `[{id, at, type, session_id, project_id, harness, payload}]` | `GET /api/events` + `/ws` |
| `handoffs` | `[{id, status, title, session_id, project_id, created_at}]` | `GET /api/handoffs` |
| `aprovacoes` | `[{id, session_id, command, status, created_at}]` | `GET /api/agent/approvals` |
| `paginas` | `{arvore[], total, por_tier{}}` | `GET /api/tree` + `GET /api/pages` |
| `skills` | `[{name, kind, origem, execucoes, ultima}]` | `GET /api/skills` |
| `automacoes` | `[{id, name, schedule, status, next_run, channel}]` | `GET /api/automations` |
| `canais` | `[{kind, enabled, rotas[]}]` | `GET /api/channels` |
| `harnesses` | `[{id, name, instalado, hooks, versao}]` | `GET /api/harnesses` |
| `frota` | `{ativa, papeis[]}` | `GET /api/fleet` |

Duas colunas da tabela acima **não existem no banco** e vêm de junção ou de
lugar nenhum — vale registrar, porque é onde o protótipo inventava:

- `events` só tem `session_id`. O `project_id` e o `harness` de um evento saem de
  junção com `sessions`, e a rota é que faz isso: o mapeador de tela não tem como
  ligar evento a harness sozinho, porque a sessão que gerou o evento pode já ter
  encerrado e não estar mais na fatia `sessoes`.
- **Uso de contexto não existe.** `sessions` tem `tokens_in`/`tokens_out`, e nada
  que diga quanto da janela do modelo está ocupado. O protótipo mostrava uma barra cheia e "61%" por sessão: era invenção. Enquanto o daemon não medir isso, a
  coluna CONTEXTO mostra traço.

O nome da fatia é o contrato. O mapeador de tela **não conhece rota nenhuma** —
se uma rota mudar de forma, muda a normalização na loja e nenhuma tela quebra.

### O que o `/ws` faz

O WebSocket não substitui a carga: ele **invalida**. Evento chegando acrescenta
em `eventos` (o feed é ao vivo de verdade) e marca para refetch a fatia que
aquele tipo de evento suja — `session_start`/`session_end` sujam `sessoes` e
`contadores`, `alert` suja `aprovacoes`, `memory` suja `paginas`. Sem isso a
página ou mente ou precisa de polling em quinze endereços.

## Camada 3: os mapeadores (`window.LeaPaineis`)

Um arquivo por tela, em `app/assets/paineis/`. Cada um exporta uma função pura:

```js
window.LeaPaineis.overview = (estado, UI) => ({stats, agents, feed, costs, cronNext});
```

Pura de propósito: sem `fetch`, sem `setState`, sem relógio. Entra estado
normalizado, sai o objeto que o template já sabe renderizar. É o que torna cada
tela testável sem navegador e verificável sem daemon.

`UI` é `window.LeaUI` (`app/assets/lea-ui.js`): as cores, os estilos por harness
(`HS`), `bar()`, `st()` e os formatadores. Vive em arquivo próprio porque os
mapeadores e o `index.html` precisam dos mesmos — duplicar paleta é como a cor
de um estado começa a divergir entre duas telas.

### Variáveis por tela

| tela | mapeador devolve |
|---|---|
| `overview` | `stats`, `agents`, `feed`, `costs`, `cronNext` |
| `projetos` | `projects`, `projSel`, projeto corrente e suas sessões |
| `console` | `messages`, `models`, `injected`, `thread` |
| `memoria` | `tree`, `graph`, `versions`, página corrente |
| `skills` | `skills`, `skillFilters` |
| `sessoes` | `sessions`, `sessFilters`, `handoffs`, `pendingCount` |
| `automacoes` | `crons`, `selCron` |
| `canais` | `matrix`, `platforms` |

## O que o servidor ainda não tinha

O levantamento das dez telas contra as ~50 rotas existentes achou dois buracos —
tudo o mais já existia e nunca foi chamado:

- **`GET /api/events`** — eventos globais. Existia só `GET /api/sessions/{id}/events`,
  por sessão. O feed do Overview não é de uma sessão: é da máquina. Sem essa
  rota, abrir a página mostra feed vazio até o primeiro evento novo chegar pelo
  `/ws`, e todo o histórico fica invisível.
- **`GET /api/fleet`** — estado da frota. `lea fleet status` existe no CLI e lê
  direto do banco; a interface não tinha como perguntar.

## Como isto é verificado

Teste de unidade não alcança esta camada: a suíte passou em 270, 283, 291 e 300
enquanto cinco funcionalidades entregues estavam inertes. O que pega é exercitar
a borda real.

1. `uv run pytest` — mapeadores e rotas, incluindo que cada mapeador renderiza
   os três estados de fatia.
2. Navegador real (Playwright): abrir o painel com daemon no ar e **conferir a
   lista de requisições**. Tela que não aparece na lista não está ligada,
   qualquer que seja o resultado dos testes.
3. Daemon desligado: a página tem que mostrar erro, não dado plausível.
