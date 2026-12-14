# LEA-Agent

<p align="center">
  <img src="docs/reference/lea-apresentacao.png" alt="Arte de apresentação da LEA, uma agente cibernética em pixel art" width="380">
</p>

Centro de comando **self-hosted** para agentes de IA com memória persistente.
É um **programa desktop em Python**, que roda na máquina do usuário — não é um
site nem um serviço hospedado.

O que ele une:

1. **Memória compartilhada entre agentes de código** (Claude Code, Codex CLI,
   Gemini CLI, Cursor, Aider) — uma wiki em Markdown versionada em git, com
   força/decaimento por página, busca, backlinks e handoffs entre agentes.
2. **Um agente autônomo próprio (lea-agent)** — aprende e melhora skills, roda
   tarefas agendadas escritas em linguagem natural e conversa por Telegram e
   Discord.

Diferente de um agente que quer substituir os outros, o LEA deixa cada agente
continuar sendo ele mesmo e fica **entre** eles, como camada de memória e
supervisão. Ver [docs/estudo-hermes.md](docs/estudo-hermes.md).

![Centro de Comando LEA](docs/screenshots/01-overview.png)

## Estado: as sete fases concluídas

O núcleo é um **daemon headless** com API local, WebSocket de eventos e receptor
de hooks. A interface é um cliente dele — é o que permite rodar sem janela num
homelab e trocar a camada visual sem mexer no produto.

| | |
|---|---|
| ✅ Fase 1 | núcleo: config, banco com migrações, barramento de eventos, CLI, tokens locais, scanner de injeção |
| ✅ Fase 2 | memória: wiki git, busca FTS, decaimento, grafo, injeção de contexto, servidor MCP |
| ✅ Fase 3 | projetos, launcher, adaptadores de harness (Claude Code, Codex, agy), hooks, PTY, worktrees, frota |
| ✅ Fase 4 | handoffs: geração no `SessionEnd`, claim, injeção no contexto |
| ✅ Fase 5 | lea-agent, skills, cron e **aprovação humana nos backends de CLI** (hook `PreToolUse`) |
| ✅ Fase 6 | bots Telegram e Discord com allowlist e rotas por projeto |
| ✅ Fase 7 | custo estimado da Anthropic API; painel ligado ao daemon; `lea install` registra o LEA no sistema (serviço do usuário, menu, ícone) |

A interface deixou de ser protótipo: as telas leem o daemon por uma loja de
dados própria, e o que o daemon não sabe aparece como traço em vez de número
inventado — ver [Interface & Telas do Projeto](#interface--telas-do-projeto) e
[docs/painel.md](docs/painel.md).

## Rodar

Requer Python 3.12+ e [uv](https://docs.astral.sh/uv/).

```bash
uv sync --extra dev
uv run lea doctor      # confere instalação, permissões e banco
uv run lea daemon      # sobe o núcleo em 127.0.0.1:7420
uv run lea dashboard   # abre a interface, já ligada ao daemon
uv run pytest          # unidade + aceite, incluindo os mapeadores de tela em node
```

Abra a interface por `lea dashboard`, e não digitando `/app/` no navegador: o
endereço cru entrega a página **sem token**, e aí ela não acha configuração, não
abre o websocket e o chat responde localmente. Como o protótipo renderiza
inteiro, parece funcionar — e não fala com o daemon em momento nenhum.

Testes de aceite exercitam o LEA pela borda — HTTP, WebSocket, MCP por stdio,
processos reais sob PTY — e verificam o critério de cada fase:

```bash
uv run pytest tests/acceptance -q
```

`lea doctor` numa instalação limpa cria `~/.lea/` (config, banco, wiki, skills,
worktrees, logs), com os diretórios em `0700` e os tokens em `0600`.

### Comandos

```
lea daemon    sobe o núcleo, sem janela (serve para homelab)
lea hook      ponte chamada de dentro dos agentes de código
lea mcp        servidor MCP lea.memory, por stdio
lea harnesses  matriz de integração dos agentes; --install para configurar
lea reindex    reconstrói o índice da memória a partir do git
lea run        executa uma tarefa via Codex CLI, Claude Code ou Anthropic API
lea fleet      sobe, acompanha e encerra a frota de três agentes
lea avatar     abre a LEA numa janela própria, fora do navegador
lea dashboard  abre o dashboard no navegador, já ligado ao daemon
lea doctor     diagnostica a instalação
lea install    registra o LEA no sistema: serviço, menu e ícone
lea uninstall  remove o que o install escreveu (não toca em ~/.lea)
```

### Instalar no sistema

Até aqui o daemon dependia de um terminal aberto: fechar a aba derrubava o
centro de comando, e foi assim que ele morreu duas vezes durante o próprio
desenvolvimento. `lea install` resolve isso registrando o LEA no sistema.

```bash
uv run lea install          # serviço do usuário + entrada de menu + ícone
uv run lea install --no-service   # só o menu, em máquina sem systemd
uv run lea uninstall        # desfaz; seus dados em ~/.lea ficam
```

Três arquivos, todos dentro de `$HOME`, **sem `sudo`**:

| | |
|---|---|
| `~/.config/systemd/user/lea.service` | o daemon sobe no login e volta sozinho se cair |
| `~/.local/share/applications/lea.desktop` | a LEA no menu de aplicativos, abrindo o painel já com token |
| `~/.local/share/icons/hicolor/scalable/apps/lea.svg` | o ícone dos dois |

**Por que serviço de usuário e não de sistema.** `~/.lea` é `0700` do dono, e é
onde moram a wiki, o banco e os handoffs. Um `lea.service` em
`/etc/systemd/system` rodaria como `root` ou como usuário de serviço e não
conseguiria ler a própria memória. O escopo de usuário roda como você, com o
seu `$HOME`.

Depois de instalado:

```bash
systemctl --user status lea      # estado
journalctl --user -u lea -f      # log ao vivo
systemctl --user restart lea     # depois de atualizar o LEA
```

**Homelab sem ninguém logado:** `default.target` só dispara quando você entra na
máquina. Para o daemon subir no boot e sobreviver ao logout:

```bash
loginctl enable-linger $USER
```

Isso não é feito pelo `lea install` de propósito — é uma mudança de como a sua
conta se comporta no sistema inteiro, não só do LEA.

**O que o `install` se recusa a fazer:** sobrescrever um `lea.service` que não
tenha a marca dele, e gravar uma unidade cujo `ExecStart` não execute. O
segundo caso é mais traiçoeiro do que parece — o fallback `python -m lea`
funciona enquanto você está dentro do checkout e falha no boot, onde o
diretório de trabalho é `/`. Por isso o comando **roda o candidato a partir de
`/`** antes de escrever a unidade, em vez de só conferir se o arquivo existe.

**O serviço não herda o `PATH` do seu shell.** O `systemd --user` recebe o
ambiente do PAM, não do login: ele tem `~/.local/bin`, mas não tem o diretório
do `nvm` — quem escreve isso é o `.bashrc`, lido só por shell interativo. Como
`claude` e `codex` costumam vir por `npm -g`, o daemon rodando pelo serviço
respondia `installed: false · hooks: missing · mcp: missing` para dois agentes
**instalados e funcionando**, e a tela CANAIS & AGENTES mostrava os dois como
ausentes. Quem iniciava o daemon mudava a resposta do LEA sobre o que existe na
máquina.

A correção não foi fixar um `PATH` na unidade — isso envelhece em silêncio no
próximo `nvm install`. O LEA procura o executável no `PATH` e, só quando não
acha nada lá, nos diretórios onde essas ferramentas de fato se instalam
(`~/.local/bin`, `~/.bun/bin`, `~/.nvm/versions/node/*/bin`, `fnm`, `mise`,
`asdf`, `volta`…). Entre várias versões do Node vale a mais nova, por ordem
numérica — alfabética poria `v9` na frente de `v24`. Nada disso é adivinhação:
ou o arquivo existe e é executável, ou não entra na conta, e o que o LEA relata
é o caminho que ele de fato encontrou.

## Agentes de código

```
$ lea harnesses
agente              versão                 hooks  mcp  observação
CC Claude Code      2.1.278 (Claude Code)  ●      ●
CX Codex CLI        codex-cli 0.166.0      ◐      ●    1 hook aguardando confiança
AG Antigravity CLI  1.4.12                 ○      ●    não expõe hooks de ciclo de vida
```

`lea harnesses --install claude-code` registra os hooks de ciclo de vida
(`PreToolUse`, `SessionStart`, `PostToolUse`, `PreCompact`, `Stop`, `SessionEnd`)
e o servidor MCP de memória. O `PreToolUse` é o que dá ao LEA a aprovação
humana: é o único que roda antes da ação.

`Stop` e `SessionEnd` são eventos **diferentes**, e os dois CLIs os tratam
assim: `Stop` dispara quando o agente termina de *responder* e volta a acontecer
na resposta seguinte; `SessionEnd` dispara quando a sessão acaba de verdade. É
o `SessionEnd` que encerra a sessão no LEA e gera o handoff.

**Isso altera a configuração de outra ferramenta na sua máquina**, então é um
comando explícito e nunca roda sozinho. Antes de tocar em qualquer arquivo o
LEA faz backup, e a escrita é sempre **merge**: hooks de outras ferramentas que
já estavam ali continuam funcionando. Rodar duas vezes não duplica nada.

Formatos conferidos contra instalações reais em 2026-10-28, porque mudam com
frequência:

| | Hooks | MCP |
|---|---|---|
| Claude Code | `~/.claude/settings.json`, chave `hooks` | `claude mcp add --scope user` |
| Codex CLI | `~/.codex/hooks.json` | `codex mcp add` |
| Antigravity CLI (`agy`) | **não expõe hooks** | `agy mcp add` |

O `agy` 1.4.10 não tem hook de ciclo de vida — não há menção em `agy --help` e a
chave não existe no `settings.json` dele. O adaptador reporta isso como ausência
explícita (○) em vez de fingir que está lá: a sessão de agy é observada pelo PTY
e pelo que ela grava na memória via MCP, não por evento estruturado.

O Codex exige **confiar** em cada hook novo antes de executá-lo (há um
`trusted_hash` por hook em `config.toml`). O LEA não forja esse hash nem sugere
`--dangerously-bypass-hook-trust`: ele instala e avisa que o Codex vai perguntar
na próxima execução.

## Handoffs

É o diferencial do LEA: o que uma sessão deixou pela metade vira um documento
que **outro agente assume**.

Quando uma sessão encerra (hook `Stop`, ou `/handoff` no console), o LEA
resume o que aconteceu em **onde parou · o que falhou · em aberto · páginas
citadas**. O resultado vai para duas pontas: uma linha em `handoffs`, para
listar e filtrar, e um `wiki/handoffs/<id>.md` versionado em git — que conta
como página de memória e pode ser citado com `[[handoffs/hf-0x...]]`.

`POST /api/handoffs/{id}/claim` inicia uma sessão nova em modo `handoff`, e o
documento entra como a **primeira página do contexto** — antes até das
preferências globais. Uma sessão que existe para continuar um trabalho não
pode ficar sem ele por falta de orçamento de tokens. O claim é condicionado ao
estado `pending`, então duas interfaces clicando ao mesmo tempo não dão o
mesmo trabalho a dois agentes.

**Funciona sem LLM.** Com modelo configurado, um resumo é gerado por ele. Sem
credencial — ou no dia em que o provedor está fora — o handoff é montado a
partir dos eventos que o LEA já registrou: a tarefa, as ferramentas usadas,
como terminou, as páginas consultadas. Mais seco, mas existe. Perder a
passagem de bastão justamente quando a sessão quebrou seria o pior momento
possível.

## Backend e autenticação

O backend padrão é o Codex CLI. Você pode mudá-lo em `~/.lea/config.toml`:

```toml
[agent]
default_backend = "codex" # codex | claude-code | anthropic-api
```

`codex` e `claude-code` iniciam os CLIs locais `codex exec` e `claude -p` e
usam a autenticação já configurada em cada ferramenta. Entre primeiro pelo
próprio `codex` ou `claude auth login`. As chaves `OPENAI_API_KEY`,
`CODEX_API_KEY` e `ANTHROPIC_API_KEY` não são repassadas aos processos CLI.
Isso dispensa uma chave de API configurada no LEA; o modelo ainda usa a conta,
conexão e limites do serviço autenticado pelo CLI. As sessões também seguem a
política de histórico nativa de cada CLI. O modo `anthropic-api` continua
disponível e usa `ANTHROPIC_API_KEY` junto com `agent.default_model`.

## Personalidade

O tom da LEA mora em `agent.persona`, no `~/.lea/config.toml`, e entra no prompt
de **toda** execução — com ou sem skill. Skill é mecanismo de tarefa: escolhida
por execução, opcional, com auto-melhoria. Voz não é opcional, então não cabe lá.

O padrão é seco e direto, com sarcasmo bem dosado: no máximo uma alfinetada por
resposta, sempre na situação (o código esquisito, o bug que era um typo, a
própria LEA) e nunca em quem está falando. Desliga nos momentos em que piada é
ruído — algo quebrado em produção, uma recusa, perda de dados ou segurança. E
nunca entra no conteúdo técnico: resultado, número, erro e risco saem retos.

```toml
[agent]
persona = """..."""   # esvaziar devolve o tom neutro do modelo
```

A persona é inserida **depois** das regras de escopo e segurança, de propósito:
assim um texto de tom não tem como reescrever o que ela pode fazer. Há teste
fixando isso em `tests/unit/test_persona.py`.

## Memória

A memória de registro é o **[ai-memory](https://aimemory.sh)**, por MCP,
compartilhado entre os agentes da máquina. O prompt de toda execução — e o
briefing dos três papéis da frota — diz isso ao agente: consultar antes de supor,
e gravar o que a próxima sessão não deduziria do código (o porquê de uma decisão,
o que falhou, o que ficou aberto), nunca o que o diff já conta.

O servidor do ai-memory autentica por Bearer token lido do ambiente, então
`AI_MEMORY_AUTH_TOKEN` e companhia estão na lista branca de `_cli_environment()`.
Sem isso o MCP entra no CLI e falha com 401 **em silêncio**: o agente segue
trabalhando sem memória e nada no log diz por quê. É credencial de serviço local
do usuário, não chave de provedor de modelo — `OPENAI_API_KEY`, `CODEX_API_KEY` e
`ANTHROPIC_API_KEY` seguem fora da lista.

> **Em aberto:** a wiki própria do LEA (Fase 2) e os handoffs (Fase 4) continuam
> existindo e funcionando. O ai-memory cobre o mesmo terreno, em mais harnesses e
> entre máquinas. Rodar as duas memórias em paralelo gera duas memórias parciais e
> nenhuma completa; aposentar a wiki esvazia duas fases concluídas. A decisão
> ainda não foi tomada.

## Aprovação humana, e autonomia

Em sessão **interativa**, comandos que casam com `agent.require_approval_for`
são **recusados antes de acontecer**, em qualquer backend. Nos de CLI isso vem
do hook `PreToolUse`, que Codex e Claude Code expõem e que roda antes da
ferramenta.

```
agente tenta `git push`
  → recusado, aprovação entra na fila, alerta no barramento
  → você decide: lea approvals approve <id>
  → o agente tenta de novo e passa
```

Verificado ponta a ponta contra um Claude Code de verdade. Aprovação pendente de
sessão que encerrou é expirada, não fica na fila: pedido de quem já não está lá
não tem como ser decidido.

Recusar e deixar repetir, em vez de pendurar o hook esperando a decisão: um
hook parado trava o CLI por tempo indeterminado, e o tempo-limite não é nosso
para definir.

**A recusa funciona mesmo com as travas soltas.** Verificado contra o CLI real:
um `permissionDecision: "deny"` barra a ferramenta **mesmo com
`--dangerously-skip-permissions`** — a flag desliga o prompt interativo, não os
hooks. Uma versão anterior deste README dizia que uma frota solta transformava o
LEA em gravador de voo; estava errado. Que o LEA *possa* barrar é o que torna a
escolha abaixo uma escolha, e não uma limitação disfarçada de política.

### A frota é autônoma

`lea fleet up` sobe os três papéis em modo `autonomous`, e o portão respeita
isso: dado o prompt de papel, cada um resolve o que for necessário sem parar
para pedir. O padrão que casou vai para o log e para o feed, mas nada é
enfileirado.

A diferença é quem está do outro lado. Em sessão interativa você está ali e
decide em segundos. Numa autônoma não tem ninguém olhando naquele instante —
enfileirar não produz decisão a tempo, produz um agente sem a ferramenta,
parado, e você descobrindo horas depois que a tarefa morreu esperando.

O controle não desaparece: muda de lugar. Vai para a borda onde o trabalho sai
da máquina.

```bash
lea fleet up -p 1
#   Papéis em modo autônomo: resolvem sem pedir aprovação.
#   Coleira ativa em …/.git/hooks/pre-push: push da frota é barrado pelo git.
```

A coleira é instalada pelo próprio `fleet up` quando `fleet.leash_publisher`
está ligado. Antes ela era só anunciada, e a instalação era um comando separado
— então o aviso podia ser verdadeiro sobre o prompt do publicador e falso sobre
o mecanismo. Anunciar trava que não existe é pior que não ter trava.

`curl` e `wget` saíram de `require_approval_for`. Buscar documentação é o que um
agente faz o tempo todo, e barrar isso não era fronteira de segurança — era
pedágio, com o efeito de ensinar a aprovar no automático. Uma fila que se aprova
sem ler não protege de nada.

### O portão vale para as sessões do LEA

Os hooks são **de usuário** — é a única forma como os CLIs os expõem. Instalá-los
coloca o portão na frente de *todo* terminal da máquina, não só dos agentes da
frota. E para uma sessão que o LEA não lançou não existe fila de aprovação: ela
referencia `sessions`, e a sessão não está lá. Recusar ali seria bloqueio sem
saída — nada a aprovar, nenhum override, em trabalho que nada tem a ver com a
frota. Aconteceu nesta máquina: o primeiro `git push` barrado foi o de quem
estava escrevendo o portão.

Então o padrão é deixar passar e registrar no feed:

```toml
[agent]
gate_external_sessions = false   # padrão: só o que o LEA lançou passa pelo portão
```

`true` recusa essas chamadas também, e aí o único destrave é editar este campo —
que é o que faz sentido: quem quer a máquina inteira sob trava não quer um atalho
dentro dela.

O `agy` é a exceção: ele não expõe hook nenhum. Para ele a trava vive no git.

```bash
lea fleet guard                # instala um pre-push no repositório
lea fleet guard --remove
```

Quem executa o `pre-push` é o próprio git, antes de qualquer byte sair, e
nenhuma flag de CLI o desliga. Ele reconhece a frota pela variável que o
Launcher exporta; push que **você** der no terminal passa direto. O comando faz
backup de qualquer `pre-push` que já esteja lá e nunca apaga hook alheio.

Se o daemon estiver fora do ar, o hook deixa a ação passar. É falha-aberta de
propósito: fechar faria um restart do daemon travar todo agente da máquina.

## Frota

`lea fleet up` sobe três agentes de uma vez, cada um com um papel só:

| Papel | Harness | Faz | Worktree |
|---|---|---|---|
| Gerente | Codex | decide o que fazer, delega e registra o porquê na memória | não |
| Implementador | Claude Code | escreve código; não commita nem publica | **sim** |
| Publicador | agy (Antigravity CLI) | observa o repositório, commita e publica | não |

```bash
uv run lea daemon                 # em outro terminal
uv run lea fleet up --project 1
uv run lea fleet status
uv run lea fleet down
```

O papel chega como **prompt de abertura**, e não como skill: o `Launcher` não
injeta skill nenhuma — isso é mecanismo do `lea run`. Os três publicam no mesmo
barramento de eventos, então o dashboard e a janela do avatar acompanham os três
sem que nenhum saiba do outro. O daemon é o eixo; agente nenhum fala com agente.

### Travas e a coleira

Rodar os CLIs com as travas desligadas desliga a camada que o LEA **é**. Com
`--yolo` e `--dangerously-skip-permissions` o LEA deixa de ser porteiro e vira
gravador de voo: vê, registra e reconstrói, mas não barra. É escolha legítima num
loop de desenvolvimento no próprio repositório, desde que feita de olho aberto.

```toml
[fleet]
leash_publisher = true            # publicador prepara o commit, não dá push

[fleet.flags]
codex = ["--yolo"]
claude-code = ["--dangerously-skip-permissions"]
agy = ["--dangerously-skip-permissions"]
```

As flags são lidas pelo **servidor**, nunca aceitas no corpo da requisição:
aceitar argv de um cliente deixaria qualquer portador do token da interface
anexar argumento a um processo local. Elas entram logo depois do executável,
porque vários CLIs param de ler flags ao encontrar o primeiro posicional — e a
tarefa é posicional.

Com as travas soltas, a única cerca que sobra é de sistema de arquivos: o
implementador roda na própria worktree e não pisa no checkout dos outros. O
publicador fica com o checkout real, porque é de lá que o push sai — e é ele
quem leva a coleira, por ser o único cujo erro sai da máquina.

## Agente autônomo

O projeto precisa ter `allow_autonomous` habilitado; projetos novos começam
com autonomia desligada. A configuração pode ser alterada pela API em
`PATCH /api/projects/{id}/autonomy`.

```bash
uv run lea run --project 1 --backend codex --task "revise o README e corrija links quebrados"
uv run lea run --project 1 --backend claude-code --task "prepare uma release" --skill release-checklist
uv run lea run --project 1 --backend anthropic-api --task "resuma o projeto"
```

No modo `anthropic-api`, comandos que correspondem a `require_approval_for`
pausam a sessão e aguardam uma decisão. Revise a ação e aprove ou recuse pelo
terminal, em outra janela enquanto a tarefa aguarda:

```bash
uv run lea approvals list
uv run lea approvals approve approval-0123456789abcdef
# ou
uv run lea approvals deny approval-0123456789abcdef
```

Substitua o exemplo pelo ID mostrado na lista.

O mesmo fluxo está disponível pela API autenticada: `GET /api/agent/approvals`
lista a fila e `POST /api/agent/approvals/{id}/decision` recebe
`{"decision":"approve"}` ou `{"decision":"deny"}`. Aprovar libera apenas
aquele comando; recusar encerra a tarefa. Nos backends Codex CLI e Claude Code,
ações protegidas continuam bloqueadas até a integração dos prompts nativos de
aprovação.

Todos os backends recebem contexto da wiki e, opcionalmente, uma skill. O modo
`anthropic-api` usa as ferramentas do LEA, limita caminhos ao projeto e bloqueia
comandos configurados para revisão até que uma pessoa os aprove. O Codex roda
com sandbox `workspace-write` e revisão automática de permissões. Os padrões de
`require_approval_for` viram regras temporárias de bloqueio no Codex e negações
nativas de comandos Bash no Claude Code. O modo `auto` do Claude não abre
prompts de permissão; comandos protegidos são recusados durante a tarefa, sem
entrar na fila de aprovação humana. O LEA impõe limite de duração aos três
backends. Limites de tokens do agente e métricas de custo continuam disponíveis
apenas no modo `anthropic-api`; para o consumo dos CLIs, consulte o próprio
Codex ou Claude Code. Habilite autonomia somente em projetos nos quais você
confia.

Uma automação cron guarda seu `backend`. Se omitido, usa `agent.default_backend`;
automações existentes passam a usar Codex após a migração.

Skills ficam em `~/.lea/skills/<nome>/SKILL.md`, no formato Agent Skills. O
daemon indexa skills no início e recolhe edições feitas em disco; versões,
histórico e execuções ficam no SQLite. Ao executar `anthropic-api` com uma
skill selecionada, o agente pode propor uma melhoria com base no que aprendeu.
Por padrão, a proposta exige revisão:

```bash
uv run lea skills proposals list
uv run lea skills proposals show 12
uv run lea skills proposals apply 12
# ou
uv run lea skills proposals reject 12
```

A API autenticada também lista propostas em `GET /api/skills/proposals`, exibe
uma proposta em `GET /api/skills/proposals/{id}` e aceita as ações `apply` e
`reject`. Para aplicar direto, configure `~/.lea/config.toml`:

```toml
[agent]
auto_apply_skill_updates = true
```

Todas as propostas passam pelo scanner estrito; uma skill marcada não é
injetada no prompt. Propostas baseadas numa versão que já mudou entram em
conflito e precisam ser geradas novamente.

## Custos e limites

`anthropic-api` registra tokens e custo em cada chamada, converte para reais
com `costs.usd_brl` e respeita o orçamento diário e o orçamento por sessão do
projeto. O resumo pode ser consultado pelo terminal ou pela API:

```bash
uv run lea costs --days 30
```

`GET /api/overview` inclui o gasto de hoje; `GET /api/costs?days=30` traz o
histórico por dia e modelo. Configure `budget_brl_per_session` por
`PATCH /api/projects/{id}/autonomy`. Os limites são verificados após cada
resposta do modelo, então uma resposta pode ultrapassar o limite antes que a
execução pare.

O padrão inclui preços por token para Claude Sonnet 5, Sonnet 5.5, Sonnet 4.6 e
Sonnet 4.5; o preço de Sonnet 5 é US$ 2 por milhão de tokens de entrada e US$ 10
por milhão de saída, conforme a [tabela oficial da Anthropic](https://platform.claude.com/docs/en/about-claude/pricing).
Modelos sem preço configurado não podem iniciar pelo backend API. Ajuste os
valores em `[costs.model_prices_usd_per_million]` ao usar outros modelos ou
preços regionais. Execuções pelo Codex CLI e Claude Code continuam mostrando
tokens, mas não recebem custo monetário no LEA.

Automações usam expressões cron de cinco campos e fuso IANA. O daemon dispara a
instrução em linguagem natural no próximo horário configurado e registra cada
execução.

## Canais Telegram e Discord

Cada rota associa um chat ou canal a um projeto com autonomia habilitada e a
uma lista explícita de usuários autorizados. Os bots encaminham mensagens de
texto ao `lea-agent`, devolvem o resumo da execução e podem aprovar ou recusar
comandos protegidos no backend `anthropic-api`. Chats de grupo só recebem
tarefas quando a mensagem começa com `/lea` no Telegram, ou menciona o bot / usa
`!lea` no Discord. O ID `*` configura mensagens privadas para os usuários
listados.

```bash
uv run lea channels add telegram --chat-id '*' --project 1 --user-id 123456789
export LEA_TELEGRAM_BOT_TOKEN='token-do-bot'
uv run lea daemon
```

No Discord, instale o extra e habilite [`Message Content Intent`](https://discord.com/developers/docs/events/gateway#message-content-intent)
no portal do bot antes de iniciar o daemon:

```bash
uv sync --extra discord
uv run lea channels add discord --chat-id '*' --project 1 --user-id 123456789
export LEA_DISCORD_BOT_TOKEN='token-do-bot'
uv run lea daemon
```

Para grupos, informe o ID do grupo/canal em `--chat-id`; mantenha `--user-id`
limitado às pessoas autorizadas. Os tokens são lidos do ambiente e não são
gravados no banco. Use `lea channels list` para conferir as rotas e
`lea channels remove <plataforma> --chat-id <id>` para removê-las. A configuração
é recarregada ao reiniciar o daemon.

Rotas também podem ser gerenciadas pela API autenticada: `GET /api/channels`,
`POST /api/channels/routes` e `DELETE /api/channels/routes`. O último POST e o
DELETE recebem plataforma e `remote_id`; a criação também recebe `project_id`,
`allowed_user_ids` e, opcionalmente, `backend`.

## Sessões

`POST /api/sessions` inicia um agente e devolve a sequência de boot que o
console desenha linha a linha:

```
✓ comando:   claude "padronizar os testes"
✓ worktree:  ~/.lea/worktrees/s-7d06 (lea/s-7d06)
✓ hooks:     ok · mcp ok
✓ memória:   3 página(s) · 1.204 tokens
✓ sessão:    ativa · pid 2422616
```

O agente roda sob **PTY de verdade** — sem TTY eles desligam cor e modo
interativo. A saída vai por WebSocket em `/api/sessions/{id}/pty` como bytes
crus, e quem conecta depois recebe o histórico para não abrir num terminal em
branco.

Controles: `pause` (SIGSTOP), `resume`, `stop` (SIGTERM → SIGKILL) e `input`.
Os sinais vão ao **grupo** de processos, então o `npm test` que o agente abriu
não fica órfão. Com `use_worktree`, cada sessão ganha diretório e branch
próprios — e a worktree **não é apagada** no fim, porque pode haver trabalho não
commitado lá dentro.

## Memória

Uma wiki em Markdown versionada em git, em `~/.lea/wiki`. **Os arquivos são a
fonte da verdade**; o SQLite é só índice e pode ser reconstruído a qualquer
momento com `lea reindex`. Isso significa que você pode editar a wiki com seu
editor, dar `git revert`, fazer merge — o LEA se reconcilia.

```markdown
---
id: '0x7a3f19'
title: Por que SQLite
tier: warm
strength: 0.71
tags: [arquitetura]
---

Zero infraestrutura, FTS5 embutido. Ver [[lea-core/tiers]].
```

**Força e decaimento.** Cada página tem uma força que cai com o tempo e sobe
com o uso. Ler reforça; ser citada num handoff reforça mais. Três acessos em
48 h promovem o tier; força abaixo de 0,25 rebaixa. **Decaimento nunca apaga
nada** — ele decide o que entra no contexto, não o que existe.

Meia-vida por tier: `hot` 3 dias, `warm` 21, `cold` 120 (configurável).

**MCP.** Os agentes de código falam com a memória por `lea mcp`, que expõe
`memory_search`, `memory_read` e `memory_write`. Três ferramentas só:
superfície pequena é superfície auditável.

### Configuração

`~/.lea/config.toml`, criado com padrões no primeiro uso e feito para ser
editado à mão. Precedência: `LEA_*` no ambiente > arquivo > padrão do código.
Aninhado usa duplo sublinhado (`LEA_SERVER__PORT=7421`).

`LEA_HOME` aponta a raiz para outro lugar — útil para perfis separados e usado
pelos testes.

## Segurança

- O daemon escuta **só em 127.0.0.1**. Mudar `server.host` o expõe à rede, e com
  ele vão as ferramentas do agente, que executam comandos; a CLI e o `doctor`
  avisam.
- Escutar em loopback não autentica nada — qualquer processo da máquina alcança a
  porta. Há **dois tokens** locais em `0600`: um para a interface, outro para os
  hooks, que rodam dentro de processos de terceiros e precisam poder ser
  rotacionados em separado.
- **Memória é superfície de ataque.** O agente A escreve na wiki e o agente B lê
  aquilo dentro do contexto dele: se A processou uma issue ou página web hostil,
  o texto do atacante atravessa a wiki e chega ao system prompt de B — e o git
  faz isso persistir. Duas defesas, nesta ordem de importância: todo conteúdo
  injetado vai **delimitado e rotulado como dado**, nunca concatenado solto nas
  instruções; e `lea/security/injection.py` varre o que entra e sai da memória.
  Página marcada é gravada, mas **não é injetada** em contexto de outro agente —
  bloquear a escrita perderia trabalho num falso positivo, enquanto o estrago
  real aconteceria na injeção.
- Dependências com **pin exato**, para que nenhuma versão nova chegue sem revisão.

## Interface & Telas do Projeto

A interface do LEA é um centro de comando desktop com estética cyberpunk/terminal dark, combinando supervisão operacional em tempo real, navegação em grafos de conhecimento e terminal interativo. O **avatar em relevo WebGL (Three.js)**, com sincronia labial e onda de áudio reativa, roda numa janela separada (`lea avatar`).

```
app/index.html        o painel: template <x-dc> + o componente que o alimenta
app/assets/lea-dados.js    a loja: fala com o daemon, normaliza, assina o /ws
app/assets/paineis/*.js    um mapeador por tela: estado -> variáveis do template
app/assets/lea-ui.js       paleta, crachás de harness e formatadores
app/assets/lea-eventos.js  leitura do payload de evento, que duas telas usam
docs/painel.md             o contrato entre as três camadas
docs/screenshots/          capturas de tela em alta resolução
```

Para rodar a interface localmente:

```bash
lea dashboard            # abre no navegador, com token e projeto
lea dashboard -p 2       # outro projeto
lea dashboard --url      # só imprime o endereço
```

Servir o diretório com `python3 -m http.server` **não** funciona: outra origem,
sem token, e a API fora de alcance. Tem de ser servido pelo próprio daemon, que
é o que `lea dashboard` faz.

### A invariante do painel

> **O painel não inventa dado.** Fatia sem resposta do daemon mostra o estado
> dela (`carregando`, `vazio`, `erro`) — nunca um valor plausível.

Isto não é zelo: é correção de rumo. Por muito tempo este painel foi um
protótipo que chamava **um** endereço do daemon (`POST /api/agent/runs`) e tinha
o resto escrito na própria página — cinco projetos de mentira, feed sorteado de
uma lista fixa, `v0.8.2` no canto com a versão real em `0.1.0`, um relógio
contando a partir de `new Date(2026,9,27,14,3,2)` e um "uptime 12d 04h" à mão.
Como a página renderizava inteira, parecia funcionar.

Um número errado na tela de custos é pior que um traço: o traço você questiona,
o número você usa para decidir. Por isso cada lista tem um slot de aviso, e cada
mapeador precisa renderizar os quatro estados de fatia — há teste exigindo que
erro **não** apareça como `R$ 0,00`, e que "carregando" seja distinguível de
"vazio", porque seção vazia sem explicação é indistinguível de seção quebrada.

**Consequência honesta:** num LEA recém-instalado o painel fica quase todo em
traço — porque o banco está quase vazio. É o que ele deve mostrar.

### O que o daemon ainda não sabe

Levantado contra o banco, e não contra o que seria razoável existir. Cada um
aparece como traço na tela, com teste proibindo que volte a sair preenchido:

| o que o protótipo mostrava | por que não existe |
|---|---|
| uso de contexto por sessão (`61%`) | `sessions` tem `tokens_in`/`tokens_out` e nada sobre a janela do modelo — e em sessão de CLI essas duas são sempre zero: só o lea-agent vê o `usage` da API |
| sha do último commit do projeto | nenhuma tabela guarda; derivar chamando git seria outra coisa |
| páginas de memória por projeto | `GET /api/tree` é global |
| taxa de sucesso de skill | `skill_runs.success` existe no banco e nenhuma rota o expõe |
| histórico de versões de skill | `skill_versions` existe e nenhuma rota o expõe |
| latência e mensagens por canal | `channel_inbox` não tem rota |
| log de execução de cron | `cron_runs` só chega por rota de detalhe, ainda sem fatia |

---

### 01 · Overview (Visão Geral do Enxame)

Supervisão global em tempo real: telemetria de harnesses conectados (`claude-code`, `codex`, `cursor`, `gemini-cli`, `lea-agent`, `aider`), total de páginas de memória por tier, handoffs pendentes de claim, consumo financeiro e orçamento de tokens por hora, além do **Live Feed** com stream de eventos de ferramentas, leituras, commits e mensagens.

![01 Overview](docs/screenshots/01-overview.png)

---

### 02 · Projetos

Gerenciamento dos repositórios monitorados, branches de trabalho, agentes ativos em cada projeto com controle de sessão (abrir console, pausar, parar), contagem de páginas de memória vinculadas e handoffs em espera.

![02 Projetos](docs/screenshots/02-projetos.png)

---

### 03 · Console Interativo & Terminal

Ambiente direto de diálogo e execução com o agente (lea-agent ou harness selecionado). Exibe o contexto injetado (páginas de memória, handoff ativo, preferências globais), tool calls com status de saída e tempo de execução, métricas de tokens em tempo real e menu de **Slash Commands** (`/model`, `/skills`, `/compress`, `/memory`, `/handoff`, `/cron`, `/clear`).

![03 Console](docs/screenshots/03-console.png)

---

### 04 · Memória Persistente (Wiki Git)

Base de conhecimento compartilhada entre todos os agentes. Apresenta as páginas Markdown versionadas em Git com o cálculo de **decaimento de força** baseado em meia-vida (Tiers `HOT`, `WARM` e `COLD`), histórico de commits por página, links de entrada e saída (`[[backlinks]]`) e metadados de acesso recente.

![04 Memória](docs/screenshots/04-memoria.png)

---

### 05 · Skills Aprendidas

Catálogo de habilidades que os agentes adquirem, executam e aprimoram autonomamente. Inclui separação entre skills manuais e criadas pelo agente, histórico de evolução de versão, taxa de sucesso percentual e frequência de chamadas nos últimos 30 dias.

![05 Skills](docs/screenshots/05-skills.png)

---

### 06 · Histórico & Handoffs

Linha do tempo cronológica com todas as sessões executadas no enxame e a central de **Handoffs Pendentes**: cartões objetivos com *onde parou*, *o que falhou* e *itens em aberto*, com ação de `CLAIM` imediata para que qualquer agente assuma a continuidade do trabalho.

![06 Histórico & Handoffs](docs/screenshots/06-historico-handoffs.png)

---

### 07 · Automações (Cron em Linguagem Natural)

Agendamento de rotinas periódicas expressas em linguagem natural com tradução automática para formato cron. Acompanhamento de canais de notificação (Telegram, Discord, Slack, WhatsApp), tags de status e logs de execução com propostas de melhoria de skills.

![07 Automações](docs/screenshots/07-automacoes.png)

---

### 08 · Canais & Agentes

Matriz de integração dos **harnesses de código** (suporte verificado a `SessionStart`, `PostToolUse`, `PreCompact`, `Stop`, servidor MCP e leitura/escrita de memória) e gateway multicanal (Telegram, Discord, Slack, WhatsApp) com métricas de latência e rotas por projeto.

![08 Canais & Agentes](docs/screenshots/08-canais-agentes.png)

---

### 09 · Launcher de Novo Agente

Inicialização de uma sessão: projeto alvo, agente, modo de execução
(*Interativo*, *Autônomo* ou *Assumir Handoff*), worktree isolada e as páginas
de memória que entram no contexto.

**Os agentes são os que o daemon responde em `GET /api/harnesses`**, e cada
botão carrega a versão encontrada na máquina e o estado da integração (hooks e
MCP). Agente que o daemon não acha não vira opção — ele recusaria o lançamento
com *"não está instalado nesta máquina"*, e botão que não pode funcionar é pior
que botão ausente; quem ficou de fora aparece nomeado embaixo da lista.

Antes, a lista era fixa em `CC CX GM CR LE`, escrita na página: dois daqueles
(`GM`, `CR`) não têm adaptador no daemon, o `agy` — único instalado na máquina
onde isto foi escrito — não aparecia, e cada botão trazia uma nota
(`autônomo`/`ocioso`/`pronto`) que não vinha de lugar nenhum. **E o botão
▶ INICIAR não funcionava:** a página mandava o crachá de duas letras onde
`POST /api/sessions` espera o id (`claude-code`), então todo lançamento voltava
`422 harness desconhecido: CC`. Cada rota, sozinha, estava certa; só o nome
entre elas discordava, e nenhum teste olhava para a montagem da requisição.
Hoje essa montagem é função pura em `app/assets/paineis/lancador.js`, com teste
por campo — inclusive a chave de worktree, que a página mandava como `worktree`
onde a rota lê `use_worktree` (a chave ficava ligada na tela e a sessão rodava
no checkout do projeto, não numa árvore isolada).

![09 Launcher Novo Agente](docs/screenshots/09-launcher-novo-agente.png)

---

### Avatar (LEA), em janela própria

A LEA **não fica no dashboard**: ela tem uma janela só dela, aberta com
`lea avatar`. É um webview nativo apontado para `/app/avatar.html`, servido pelo
próprio daemon, com o relevo WebGL e a onda de áudio.

As duas interfaces não conversam entre si — ambas assinam o mesmo websocket de
eventos do daemon, que é o eixo. Fechar uma não afeta a outra.

```bash
uv sync --extra dev --extra desktop   # traz o pywebview (webview do sistema)
lea avatar                            # janela nativa
lea avatar --on-top                   # sempre sobre as outras
lea avatar --browser                  # mesma página, no navegador
```

No Linux o pywebview não traz backend gráfico: usa o WebKitGTK pelo PyGObject,
que vem da distribuição e não do PyPI. Um venv comum não o enxerga, então
`sudo apt install gir1.2-webkit2-4.1 python3-gi` e
`PYTHONPATH=/usr/lib/python3/dist-packages lea avatar`. O comando detecta isso e
imprime os passos em vez do traceback do pywebview, que não menciona nenhum.

Suas quatro expressões reagem aos estados do agente, sem seletor manual:

- **Neutra (`neutral`)**: Estado de repouso com pulsos azuis saindo do implante óptico pelas trilhas de neon.
- **Ouvindo (`listening`)**: Pulsos invertem a direção, fluindo para dentro da lente enquanto você digita ou grava áudio.
- **Pensando (`thinking`)**: A lente óptica muda para **vermelho**, pálpebras baixam e pulsos desaceleram enquanto as ferramentas e LLMs processam.
- **Falando (`speaking`)**: Sincronia labial e onda sonora conduzidas pela voz sintetizada da resposta.

Para especificações detalhadas do avatar, consulte [docs/avatar.md](docs/avatar.md).

Interface em português do Brasil; código, tabelas e APIs em inglês.

## Documentação

- [docs/arquitetura.md](docs/arquitetura.md) — decisões, fonte da verdade,
  API completa e invariantes que o código assume
- [docs/painel.md](docs/painel.md) — o contrato das telas: loja, mapeadores,
  as 16 fatias e a invariante de não inventar dado
- [docs/estudo-hermes.md](docs/estudo-hermes.md) — o que foi aprendido do
  Hermes Agent e o que fazemos diferente
- [CHANGELOG.md](CHANGELOG.md) — o que entrou em cada fase, com os bugs
  encontrados e os desvios da especificação

## Licença

MIT — veja [LICENSE](LICENSE).
