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

O token sai de `localStorage`, da query string (`?token=`, que é como
`lea dashboard` entrega a página) ou do que o `lea-presence.js` já guardou. A
ordem importa, e há uma pegadinha verificada no navegador: **o presence apaga o
`?token=` da URL antes de a loja ler a query**, e guarda em `lea.api`, não em
`lea_token`. Quem ler só `lea_token` encontra vazio. Por isso a loja encadeia as
três fontes — e por isso recarregar `/app/` sem query nenhuma continua
funcionando. Duas chaves para a mesma coisa é dívida: ou o presence grava as
duas, ou se escolhe uma.

Sem token o daemon responde 401, e as dezesseis fatias ficam em `erro` com
`401 token inválido (GET /api/...)` e `dados: null` — não caem para dado de
mentira. Com o daemon fora do ar, o texto é `daemon inalcançável em <base>`, que
é o que a tela mostra, no lugar da mensagem crua do runtime.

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
| `sessoes` | `[{id, project_id, harness, status, mode, branch, started_at, task, tool_calls}]` | `GET /api/sessions` |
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

  E mesmo `tokens_in`/`tokens_out` **só são preenchidos em sessão do
  lea-agent** (`lea/agent.py`), porque é a única que fala com a API e vê o
  `usage` da resposta. Claude Code, Codex e agy não expõem uso ao hook: em
  sessão de CLI as duas colunas são zero, sempre. Não é defeito, é o que o
  harness entrega.

- **`tool_calls` conta `PostToolUse`, não `type = 'tool_call'`.** Os dois hooks
  de ferramenta caem no mesmo tipo, então contar o tipo dá mais que o dobro —
  medido no banco real: 42 eventos para 20 ferramentas. O `Pre` ainda dispara
  duas vezes na mesma ferramenta quando ela passa pelo portão de aprovação, e
  conta também a recusada. `Post` é o que de fato aconteceu. Contar
  `tool_use_id` distinto seria o outro caminho e foi descartado: esse campo só
  existe no payload do Claude Code, e um harness que não o manda daria zero em
  silêncio.

O nome da fatia é o contrato. O mapeador de tela **não conhece rota nenhuma** —
se uma rota mudar de forma, muda a normalização na loja e nenhuma tela quebra.

### O que o `/ws` faz

O WebSocket não substitui a carga: ele **invalida**. Evento chegando acrescenta
em `eventos` (o feed é ao vivo de verdade) e marca para refetch a fatia que
aquele tipo de evento suja — `session_start`/`session_end` sujam `sessoes` e
`contadores`, `alert` suja `aprovacoes`, `memory` suja `paginas`. Sem isso a
página ou mente ou precisa de polling em quinze endereços.

### Onde a rota não entrega o que a fatia promete

Levantado ligando a loja ao daemon real. Fica registrado porque é o que explica
traço na tela sem que haja defeito nenhum:

- **`skills`** pede `kind`, `execucoes`, `ultima`, `sucessos`, `versoes` e
  `evoluiu_em`; `GET /api/skills` serve `id, name, description, version,
  triggers, origin, path, updated_at`. O dado existe no banco, mas só em
  `/api/skills/{name}/runs` e `/history` — e um fetch por skill não cabe numa
  tela de lista. Até a listagem carregá-los, taxa de sucesso e histórico são
  traço. **`updated_at` não vira `evoluiu_em`**: skill editada não é skill que
  evoluiu.
- **`automacoes.name` não existe.** `cron_jobs` não tem a coluna; vale o nome da
  skill quando há, com `instruction_nl` ao lado.
- **`paginas`**: `GET /api/pages` sem `q` devolve a mesma árvore de `/api/tree`
  com `results` vazio, então só `/api/tree` é chamada. A árvore vem aninhada e a
  loja a achata em pré-ordem com `nivel`; `total` e `por_tier` saem de andar
  nessa árvore, e não de `contadores` — duas fontes para o mesmo número
  discordam na primeira divergência de critério.
- **O `/ws` não manda `id`, `project_id` nem `harness`** (ver `Event.as_dict` em
  `lea/events.py`). Evento ao vivo entra no feed com esses três nulos, e a rota
  `GET /api/events` manda os três: é por isso que o crachá de um evento recém
  chegado pode nascer neutro e ganhar cor na recarga seguinte.
- **`conexao.desde`** não vem de rota: é o instante observado em que o `/ws` abriu.

Duas decisões da loja que valem conhecer: `custo` vira **erro inteira** se
`/api/overview` ou `/api/costs` falhar (meia resposta de custo é o pior lugar
para um número pela metade parecer completo), e enquanto `eventos` está em erro
os eventos ao vivo ficam guardados mas não aparecem.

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
| `lancador` | `agentes`, `agentesAviso`, `agentesColunas`, `escolhido` |

O `lancador` é o único que também monta **escrita**: `lancamento(escolhido,
pedido)` devolve `{acao, dados}` — qual ação da loja chamar e com que corpo.
Isso está aqui, e não no template, porque o nome de cada campo é contrato com o
daemon, e era exatamente ali que o launcher estava quebrado (ver abaixo). Mapear
leitura é testável; montar escrita no `index.html` não era testável por ninguém.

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

## O launcher: três campos errados numa requisição só

O botão ▶ INICIAR **nunca funcionou**. Não por uma rota faltando: por nomes que
discordavam entre a página e o daemon, numa montagem de requisição que nenhum
teste olhava.

| o que a página mandava | o que a rota lê | efeito |
|---|---|---|
| `harness: 'CC'` | id (`claude-code`) | `422 harness desconhecido: CC` em **todo** lançamento |
| `worktree: true` | `use_worktree` | a chave ficava ligada na tela e a sessão rodava no checkout do projeto, não numa árvore isolada |
| `mode: 'handoff'` em `/api/sessions` | `POST /api/handoffs/<id>/claim` | sessão marcada como continuação de um handoff que seguia pendente, sem a página dele na memória injetada |

O terceiro é o mais sutil: `/api/sessions` aceita `mode: 'handoff'` porque a
coluna aceita, mas quem assume um handoff é a rota de claim — ela deriva projeto
e modo do próprio handoff, fixa a página dele como primeira do contexto e marca
o claim **depois** que o processo sobe. A loja já tinha a ação `reivindicar`
para essa rota, e ela também não podia funcionar: estava sem `corpo`, mandava
`{}`, e a rota recusa sem `harness`.

Por que a suíte ficou verde com isso: cada rota, sozinha, estava certa, e havia
teste de aceitação lançando sessão com `"harness": "claude-code"` — o id, como o
daemon quer. O defeito morava **entre** as duas pontas. Agora há teste de
aceitação que tira o id da resposta de `GET /api/harnesses` e o usa no corpo de
`POST /api/sessions`, que é o caminho que a tela faz, e que confirma que o
crachá de duas letras continua sendo recusado.

O seletor de agente também era uma lista fixa (`CC CX GM CR LE`) com notas
escritas à mão (`autônomo`/`ocioso`/`pronto`). Dois daqueles não têm adaptador
no daemon e o `agy`, único instalado na máquina, não aparecia. A lista agora é a
resposta de `GET /api/harnesses`.

## O daemon tem que dizer a mesma coisa, quem quer que o tenha iniciado

Com o daemon rodando pelo serviço do systemd, `GET /api/harnesses` respondia
`installed: false · hooks: missing · mcp: missing` para Claude Code e Codex
instalados e funcionando — e CANAIS & AGENTES mostrava os dois como ausentes. O
`systemd --user` recebe o `PATH` do PAM, que não tem o diretório do `nvm`.

Não é um defeito do painel: a tela mostrou fielmente o que o daemon respondeu. É
o caso de um dado que **muda conforme quem iniciou o processo** — o mesmo
comando, pelo terminal, respondia `installed: true`. Por isso virou invariante
em `docs/arquitetura.md`, e a checagem agora procura fora do `PATH` também.

## Dois defeitos pré-existentes que esta ligação revelou

Ficam registrados porque custaram horas de diagnóstico. Os dois foram
consertados na Fase 7 — e no segundo **a causa que estava escrita aqui era a
errada**.

- **~~`lea/db/session.py:connect()` vaza a conexão quando a migração falha.~~**
  (Consertado.) `aiosqlite.Connection` é uma `Thread` **não-daemon**, e
  `migrate(conn)` rodava depois do `connect` sem `try/finally`. Migração que
  levantasse deixava a thread viva e o processo **não terminava**. Foi isto que
  fez `uv run pytest` parar de fechar: a suíte não falhava, pendurava — e um
  pytest que não termina parece um teste lento, não um defeito.

  O `except BaseException` pega também cancelamento e Ctrl-C, que prendem a
  thread do mesmo jeito que um erro e são justamente os casos em que ninguém
  está olhando.

  Guardado por dois testes em `tests/test_db.py` que contam threads de conexão,
  não exceções: o erro sempre foi propagado certo, o que faltava era o
  `close()`. Eles fecham o que tiverem vazado antes de falhar, porque um teste
  sobre vazamento que pendura a suíte reporta o problema como "travou" — o
  mesmo disfarce de antes.

  Dois achados do caminho: o SQLite **ignora em silêncio** PRAGMA com nome ou
  valor desconhecido (`PRAGMA journal_mode = NAO_EXISTE` passa sem erro), e por
  isso a primeira versão do teste não levantava nada e vazou exatamente o que
  ela existe para pegar.
- **~~O daemon não sai com SIGTERM.~~** (Consertado.) Estava escrito aqui que
  "algo no desligamento do `lifespan` não é cancelado". Não era. Os quatro
  `shutdown()` do `lifespan` cancelam as suas tasks corretamente.

  A causa real estava no `/ws`: o handler só **escrevia** na conexão
  (`async for event in subscription`) e nunca **lia** dela. O desligamento do
  uvicorn chega ao app como um quadro de fechamento, ou seja, pela leitura —
  então o uvicorn fechava a porta de escuta na hora e ficava esperando para
  sempre uma conexão que ninguém ia terminar. Daí o sintoma exato: porta fecha,
  processo fica.

  Como foi isolado, depois de três conclusões erradas: medindo os dois lados.
  Com uma aba do painel aberta o daemon **nunca** saía; sem nenhuma, saía em 2s.
  A pilha (via `faulthandler.register(SIGUSR1)`, porque `ptrace_scope=1` impede
  o `py-spy` em processo que não é descendente) mostrou a thread principal ainda
  dentro de `uvicorn/server.py:run`, com o loop girando — não no fim do
  interpretador, que é onde uma thread não-daemon prenderia.

  **Aviso para o próximo diagnóstico:** nas três primeiras tentativas eu matei o
  PID errado. `pgrep -f "lea daemon"` casa também o wrapper (`uv run`, `setsid
  env`), e matar o wrapper faz o daemon de verdade continuar servindo — o que
  parecia "saiu limpo em 1s". Use
  `ss -tlnp | grep <porta>` para achar quem realmente escuta.

  Guardado por `tests/acceptance/test_fase7_instalador.py`, que sobe um daemon
  de verdade, abre um WebSocket de verdade e manda um sinal de verdade. Nenhum
  teste de unidade alcança isso: a suíte inteira passava verde com o defeito
  presente.

E uma diferença intencional, para não parecer defeito: `GET /api/events` devolve
ordem **decrescente** (feed, mais recente em cima) e `GET /api/sessions/{id}/events`
devolve **crescente** (transcrição, do começo da conversa). As duas docstrings
dizem isso.
