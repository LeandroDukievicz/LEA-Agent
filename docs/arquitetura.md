# Arquitetura

## A decisão que organiza tudo

O núcleo é um **daemon headless**; a interface é cliente dele. Isso veio do
estudo do Hermes Agent ([docs/estudo-hermes.md](estudo-hermes.md)) e resolve
três coisas de uma vez:

1. `lea daemon` roda sem janela num homelab.
2. Os hooks são processos de terceiros (Claude Code, Codex) que precisam
   alcançar o LEA de fora — eles não chamam função Python nossa, mas sabem
   fazer um POST.
3. Trocar a camada visual depois não mexe no produto.

```
agentes de código                      interfaces
(claude, codex, agy)                  (dashboard · janela da LEA)
      │                                     │
      │ lea hook <evento>                   │ HTTP + WebSocket
      │ lea mcp (stdio)                     │ X-Lea-Token
      ▼                                     ▼
┌─────────────────────────────────────────────────────┐
│  daemon  ·  127.0.0.1:7420                          │
│                                                      │
│  server/     rotas, /ws, receptor de hooks          │
│  sessions/   launcher, PTY, worktrees               │
│  memory/     wiki git + índice SQLite + injeção     │
│  handoffs    passagem de bastão entre agentes       │
│  agent.py    agente autônomo e ferramentas locais   │
│  skills      SKILL.md + versões e execuções          │
│  cron        agenda e dispara tarefas autônomas     │
│  harnesses/  adaptadores (hooks + MCP)              │
│  security/   tokens locais, scanner de injeção      │
│  events      barramento pub/sub                      │
└─────────────────────────────────────────────────────┘
      │                      │
      ▼                      ▼
  ~/.lea/lea.db         ~/.lea/wiki (git)
  índice, descartável   fonte da verdade
```

## Interfaces

Duas, e nenhuma fala com a outra:

| | O que é | Como abre |
|---|---|---|
| Dashboard | HTML/JS servido pelo daemon em `/app/index.html` | navegador |
| Janela da LEA | webview nativo sobre `/app/avatar.html` | `lea avatar` |

Ambas assinam o mesmo `/ws` e recebem os mesmos eventos. É o que permite fechar
uma sem afetar a outra, e abrir dois dashboards sem duplicar nada. Acoplar as
duas diretamente seria mais curto e criaria uma ordem de inicialização entre
elas; o barramento não cria nenhuma.

O protótipo é servido pelo **próprio daemon**, e não por um servidor estático à
parte, para ficar na mesma origem da API. Servir de outra porta exigiria abrir
CORS, e aí qualquer página que o usuário visitasse poderia tentar falar com o
daemon — escutar em 127.0.0.1 não autentica ninguém.

## Fonte da verdade

| Dado | Onde vive | Reconstruível? |
|---|---|---|
| Páginas de memória | `~/.lea/wiki/**.md` (git) | — é a fonte |
| Índice, busca, grafo | `pages`, `pages_fts`, `page_links` | sim, `lea reindex` |
| Histórico de acesso | `page_access` | **não** — só existe no banco |
| Sessões e eventos | `sessions`, `events` | não |
| Handoffs | `handoffs` **e** `wiki/handoffs/*.md` | parcialmente |

A linha do `page_access` é a que mais importa na prática: ela não está no git,
e apagá-la zeraria a força de toda a wiki. Foi por isso que `reindex` faz
upsert em vez de `DELETE FROM pages` — o `ON DELETE CASCADE` levaria o
histórico junto.

## API

Tudo sob `/api`, autenticado por `X-Lea-Token`. O WebSocket autentica por
query string, porque a API do navegador não deixa definir cabeçalho no
handshake.

### Núcleo
```
GET  /api/health                      sem token: a UI descobre se o daemon subiu
GET  /api/overview                    contadores, custo do dia, CPU/mem
WS   /ws                              eventos globais (feed, alertas)
POST /hooks/{evento}                  token próprio; SessionStart devolve contexto
```

### Memória
```
GET  /api/pages?q=&project=&tier=     busca; sem q, devolve a árvore
GET  /api/tree?project=
POST /api/pages                       cria (commit)
GET  /api/pages/{id}                  lê e reforça; traz projeção e backlinks
PUT  /api/pages/{id}                  edita (commit)
GET  /api/pages/{id}/versions
GET  /api/pages/{id}/diff?sha=
GET  /api/pages/{id}/graph?depth=
GET  /api/memory-suggestions?task=    o que injetar, com custo em tokens
POST /api/memory/reindex
POST /api/memory/decay
```

### Projetos, harnesses e sessões
```
GET  /api/projects
POST /api/projects/inspect            prévia, sem registrar nada
POST /api/projects                    abre (opcionalmente indexa docs)
GET  /api/harnesses                   matriz hooks × mcp
POST /api/harnesses/{id}/install      altera config de terceiro: backup + merge
GET  /api/sessions?status=&project=
POST /api/sessions                    inicia um agente
GET  /api/sessions/{id}
GET  /api/sessions/{id}/events
POST /api/sessions/{id}/{pause|resume|stop|input}
WS   /api/sessions/{id}/pty           terminal, bytes crus nos dois sentidos
```

### Handoffs
```
GET  /api/handoffs?status=
GET  /api/handoffs/{id}
POST /api/sessions/{id}/handoff       gera (o /handoff do console)
POST /api/handoffs/{id}/claim         assume: inicia sessão em modo handoff
```

> Ordem de registro importa: as rotas de handoff entram **antes** das de
> sessão, senão `/api/sessions/{id}/{action}` captura `handoff` como ação
> desconhecida.

### Agente próprio, skills e automações
```
POST  /api/agent/runs                    inicia tarefa em modo autônomo
POST  /api/agent/runs/{id}/stop          interrompe a tarefa
GET   /api/agent/approvals               lista ações aguardando aprovação
POST  /api/agent/approvals/{id}/decision aprova ou recusa uma ação
GET   /api/channels                      lista bots e rotas configuradas
POST  /api/channels/routes               cria ou atualiza rota autorizada
DELETE /api/channels/routes              remove rota autorizada
GET   /api/skills                        lista skills indexadas
GET   /api/skills/proposals              lista propostas pendentes de skills
GET   /api/skills/proposals/{id}         exibe conteúdo e diff de uma proposta
POST  /api/skills/proposals/{id}/apply  aplica uma proposta revisada
POST  /api/skills/proposals/{id}/reject recusa uma proposta
POST  /api/skills                        cria SKILL.md
GET   /api/skills/{name}                 lê skill
PUT   /api/skills/{name}                 grava nova versão
GET   /api/skills/{name}/history         histórico de versões
GET   /api/skills/{name}/runs            histórico de execução
GET   /api/automations                   lista tarefas agendadas
POST  /api/automations                   cria cron
PATCH /api/automations/{id}              edita ou pausa cron
GET   /api/automations/{id}/runs         histórico de execução
PATCH /api/projects/{id}/autonomy        opt-in e limites do projeto
GET   /api/costs                        histórico de consumo estimado da API
```

`lea-agent` só inicia em projeto com `allow_autonomous = 1`. O backend padrão é
Codex CLI; cada tarefa ou automação pode escolher `codex`, `claude-code` ou
`anthropic-api`. Os CLIs recebem o contexto da wiki e a skill selecionada e
usam suas autenticações locais. O Codex roda em sandbox `workspace-write` com
revisão automática de permissões. O Claude Code roda no modo `auto`, e prompts
que exigiriam interação são negados. As regras `require_approval_for` são
aplicadas diretamente às ferramentas do modo API; nos modos CLI elas passaram a
valer pelo hook `PreToolUse`, que roda antes da ferramenta e pode recusá-la --
inclusive com `--dangerously-skip-permissions` ativo, porque a flag desliga o
prompt interativo e não os hooks. A ação recusada entra na fila de aprovação, a
pessoa decide, e a tentativa seguinte passa.

Isso vale para sessão **interativa**. Sessão `autonomous` -- é como `lea fleet
up` sobe os três papéis -- passa direto, registrando o padrão que casou: não há
ninguém olhando no instante em que a ação acontece, então enfileirar não produz
decisão a tempo, produz um agente sem a ferramenta e parado. Para a frota o
ponto de controle é o `pre-push` que `lea fleet up` instala, executado pelo git
antes de qualquer byte sair e imune a flag de CLI.
`POST /api/agent/runs` e `POST /api/automations` aceitam `backend`; se ausente,
valem `agent.default_backend`.

O modo API recebe ferramentas de leitura e escrita limitadas ao projeto, além
de execução de programas sem shell. Comandos que correspondem à lista global
ou do projeto pausam a sessão e criam uma aprovação persistida no SQLite. A
decisão libera somente aquele comando; a recusa encerra a tarefa. Os comandos
`lea approvals list`, `lea approvals approve <id>` e `lea approvals deny <id>`
permitem revisar e decidir pelo terminal. Os endpoints de aprovação usam o
token da UI. No Codex CLI e no Claude Code,
comandos protegidos ainda são bloqueados até a integração dos prompts nativos.
Comandos permitidos e os CLIs locais rodam sob o usuário local; habilite
autonomia apenas em projetos em que confia. O LEA impõe limite de duração a
todos os backends; os limites de tokens são aplicados pelo modo API.

O backend `anthropic-api` registra custo por chamada usando as taxas por modelo
configuradas em `costs.model_prices_usd_per_million`, converte para reais com
`costs.usd_brl` e para ao atingir os orçamentos diário ou por sessão. O endpoint
`GET /api/costs` e `lea costs` consultam o histórico. Os CLIs registram tokens,
mas o LEA não estima o preço cobrado pelos planos do Codex ou Claude Code.

Os canais Telegram e Discord iniciam tarefas do `lea-agent`. Cada rota aponta
para um projeto com autonomia habilitada e exige uma allowlist de usuários.
Telegram usa long polling; Discord usa `discord.py` como dependência opcional e
exige `Message Content Intent` habilitado no portal. Os tokens vêm de
`LEA_TELEGRAM_BOT_TOKEN` e `LEA_DISCORD_BOT_TOKEN`; nenhum segredo é salvo no
SQLite. Mensagens privadas podem usar a rota `*`; em grupos, Telegram exige
`/lea` e Discord exige menção ao bot ou `!lea`. Solicitações de aprovação do
backend API voltam ao chat de origem e aceitam os comandos de aprovar/recusar.

Skills ficam em `~/.lea/skills/<nome>/SKILL.md`; ao iniciar, o daemon importa
novos arquivos e indexa edições. O Markdown guarda o conteúdo e o SQLite guarda
versões e execuções. Quando uma tarefa `anthropic-api` usa uma skill, o agente
pode sugerir uma atualização. Por padrão, ela fica como proposta no SQLite e
exige revisão com `lea skills proposals show|apply|reject`; a opção
`agent.auto_apply_skill_updates` permite aplicar direto. O scanner estrito
bloqueia propostas marcadas, e uma proposta baseada numa versão antiga entra em
conflito. O cron aceita cinco campos numéricos e fuso IANA; o daemon calcula a
próxima execução em UTC, faz claim antes de disparar e marca execuções
inacabadas como interrompidas após reiniciar. O backend fica salvo com cada
automação; as anteriores à migração passam a usar Codex.

O fluxo de aprovação está ligado ao backend API; propostas de atualização de
skills, custo de `anthropic-api` e canais Telegram/Discord também estão ligados.
Prompts nativos de aprovação dos CLIs ainda não estão ligados ao agente próprio.

## Como o daemon vive na máquina

O daemon é o processo que tudo o mais pressupõe: as interfaces são clientes
dele, os hooks falam com ele, a frota depende dele. Até a Fase 7 ele vivia
**dentro de um terminal** — fechar a aba derrubava o centro de comando, e foi
assim que ele morreu duas vezes durante o próprio desenvolvimento.

`lea install` (em `lea/service.py`) o registra no sistema, no **escopo do
usuário**:

| Arquivo | Para quê |
|---|---|
| `~/.config/systemd/user/lea.service` | sobe no login, volta sozinho se cair |
| `~/.local/share/applications/lea.desktop` | entrada de menu, abrindo o painel com token |
| `~/.local/share/icons/hicolor/scalable/apps/lea.svg` | ícone dos dois |

**Usuário, não sistema.** `~/.lea` é `0700` do dono e guarda wiki, banco e
handoffs. Uma unidade em `/etc/systemd/system` rodaria como `root` ou como
usuário de serviço e não leria a própria memória. O escopo de usuário roda como
você, com o seu `$HOME` — que é onde os dados estão.

**O `ExecStart` é validado rodando, a partir de `/`.** Não basta conferir que o
arquivo existe: o fallback `python -m lea` importa o pacote enquanto o processo
está dentro do checkout e falha no boot, onde o diretório de trabalho é `/`.
Validar de onde o serviço vai rodar é a única checagem que vale.

**`LEA_HOME` vai fixado na unidade quando está posto.** O gerenciador de
usuário do systemd não herda o ambiente do shell; sem isso, perfil separado
daria um serviço servindo `~/.lea` enquanto o CLI fala com outro diretório.

**O serviço não herda o `PATH` do seu shell.** O `systemd --user` recebe o
ambiente do PAM: tem `~/.local/bin`, não tem o diretório do `nvm` — quem escreve
isso é o `.bashrc`, lido só por shell interativo. Com o daemon subindo pelo
serviço, `GET /api/harnesses` passou a responder `installed: false` para Claude
Code e Codex instalados, e a instalação do MCP e o `launch_cmd` passavam o nome
puro para o `execvp`, que só olha o `PATH`. Fixar um `PATH` na unidade não
resolve: envelhece em silêncio no próximo `nvm install`. Quem resolve é
`find_binary` (`lea/harnesses/base.py`), que procura no `PATH` e, só então, nos
diretórios onde essas ferramentas se instalam de fato.

**Desligar é parte do contrato.** Um daemon gerenciado pelo sistema precisa sair
quando mandam sair, senão todo `restart` termina em SIGKILL e o `lifespan` nunca
roda. Isto obrigou a consertar um defeito que a suíte inteira não via: o `/ws`
só escrevia na conexão e nunca lia dela, e o desligamento do uvicorn chega ao
app **pela leitura**. Ver `docs/painel.md`.

## Invariantes que o código assume

- **Horário é sempre UTC no banco.** A conversão acontece na borda, ao exibir.
  Guardar horário local faz o relatório semanal errar no horário de verão.
- **Conteúdo de memória é dado, nunca instrução.** Vai delimitado e rotulado;
  ver `memory/inject.py`.
- **Decaimento não apaga nada.** Decide o que entra em contexto, não o que
  existe.
- **Escrita em config de terceiro faz backup e merge.** Nunca sobrescreve.
- **O hook nunca derruba a sessão do agente.** Daemon fora do ar = sai 0.
- **O daemon responde o mesmo sobre a máquina, quem quer que o tenha iniciado.**
  Resposta que muda conforme o processo pai — `PATH` herdado, diretório de
  trabalho, ambiente de login — é resposta errada em metade dos casos, e a
  metade errada é justamente a de produção, onde ninguém está olhando.
- **Detectar e executar não podem discordar.** Quem procura o executável fora do
  `PATH` tem que entregar o caminho encontrado a quem vai executá-lo; senão o
  daemon mostra o agente na tela e falha ao abri-lo.
- **O nome que a interface mostra não é o nome que o daemon aceita.** Crachá de
  duas letras (`CC`) é da tela; `claude-code` é o id. Trocar um pelo outro no
  corpo de uma requisição dá 422 — e foi o que manteve o botão ▶ INICIAR morto
  desde que existe.
- **Quem abre um WebSocket também lê dele.** Handler que só escreve não
  percebe o cliente sumindo nem o desligamento do servidor, e prende o
  processo inteiro: o uvicorn espera a conexão terminar antes de sair.
- **Toda escrita na wiki é um commit.** É o que dá histórico e `git revert`.
- **Sessão `active` de um processo morto é mentira.** O PTY pertence a quem o
  abriu, então o daemon varre as órfãs ao subir (`sessions.reap_orphans`).
- **Flag de CLI vem do config do servidor, nunca do corpo da requisição.**
  Aceitar argv de um cliente deixaria qualquer portador do token anexar
  argumento a um processo local.
- **Credencial de serviço local do usuário passa; chave de provedor de modelo
  não.** `AI_MEMORY_*` entra na lista branca de `_cli_environment()`, porque sem
  ela o MCP de memória falha com 401 em silêncio. `OPENAI_API_KEY`,
  `CODEX_API_KEY` e `ANTHROPIC_API_KEY` seguem fora.

## Testes

```
tests/                    unidade: decaimento, página, eventos, tokens, harnesses
tests/acceptance/         borda: HTTP, WebSocket, MCP por stdio, PTY real
```

Os testes de aceite verificam o critério de cada fase da especificação. Foi
neles que apareceram os defeitos que mais custariam em produção — a task de
PTY gravando num banco já fechado, e a colisão de rota do handoff.

```bash
uv run pytest                      # tudo
uv run pytest tests/acceptance -q  # só os de aceite
```
