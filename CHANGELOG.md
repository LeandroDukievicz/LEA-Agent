# Changelog

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/).
Enquanto o LEA não tem release, cada entrada é uma fase da especificação.

## [Não publicado]

### O daemon enxerga os agentes de novo (regressão do serviço)

- **Rodando pelo serviço do systemd, `GET /api/harnesses` respondia
  `installed: false · hooks: missing · mcp: missing` para Claude Code e Codex
  instalados e funcionando.** O `systemd --user` recebe o `PATH` do PAM, que tem
  `~/.local/bin` mas não o diretório do `nvm` — quem escreve isso é o `.bashrc`,
  lido só por shell interativo. A tela CANAIS & AGENTES mostrava a integração
  inteira como ausente, e o lançamento recusava os dois com "não está instalado
  nesta máquina". Quem iniciava o daemon mudava a resposta do LEA sobre o que
  existe na máquina.
- **Não foi resolvido fixando `PATH` na unidade**, que envelhece em silêncio no
  próximo `nvm install`. `find_binary` procura no `PATH` e, só quando não acha
  nada lá, nos diretórios onde essas ferramentas de fato se instalam
  (`~/.local/bin`, `~/.bun/bin`, `~/.nvm/versions/node/*/bin`, `fnm`, `mise`,
  `asdf`, `volta`, `/opt/homebrew/bin`). O `PATH` vem primeiro de propósito: a
  busca extra conserta o daemon sem shell, ela não escolhe instalação por
  ninguém. Entre versões do Node vale a mais nova por ordem **numérica** —
  alfabética poria `v9` na frente de `v24`.
- **Detectar e executar não podiam discordar.** A detecção já procurava fora do
  `PATH`, mas `launch_cmd` e a instalação do MCP passavam o nome puro para o
  `execvp`, que só olha o `PATH`: o daemon *via* o agente e falhava ao usá-lo,
  com o `FileNotFoundError` virando "mcp add falhou". Agora todo `exec` usa o
  caminho encontrado.
- **O marcador dos nossos hooks parava de ser reconhecido.** `lea_binary()` caía
  em `<python> -m lea` quando o `PATH` não tinha o `bin` do venv, e o marcador é
  o primeiro token desse comando: os hooks instalados como `.../bin/lea`
  deixavam de ser nossos, a saúde acusava hook "apontando para outro lugar" e a
  instalação reescrevia a config do usuário — dependendo só de quem tinha
  iniciado o daemon. Agora o irmão do interpretador em execução vem antes do
  `PATH`: é literalmente o mesmo LEA que está rodando.
- O mesmo conserto vale para os backends de CLI do lea-agent, que recusavam
  `claude`/`codex` com "requer '<x>' instalado e disponível no PATH".

### O botão ▶ INICIAR nunca tinha funcionado

- **Todo lançamento voltava `422 harness desconhecido: CC`.** O seletor de
  agente mandava o crachá de duas letras da interface onde `POST /api/sessions`
  resolve por id (`claude-code`). Cada rota, sozinha, estava certa — havia até
  teste de aceitação lançando com o id correto. O defeito morava **entre** as
  pontas, numa montagem de requisição escrita no `index.html`, que nenhum teste
  alcançava.
- **A chave de worktree nunca chegava ao daemon:** a página mandava `worktree`,
  a rota lê `use_worktree`. A chave ficava ligada na tela e a sessão rodava no
  checkout do projeto em vez de numa árvore isolada — com
  `--dangerously-skip-permissions` no config da frota, essa é justamente a
  diferença que a chave existe para fazer.
- **Assumir handoff ia para a rota errada.** `/api/sessions` com
  `mode: 'handoff'` cria uma sessão que se diz continuação de um trabalho que
  ninguém assumiu: o handoff seguia pendente e a página dele não entrava na
  memória injetada. Quem faz isso é `POST /api/handoffs/<id>/claim`, que deriva
  projeto e modo do próprio handoff e marca o claim depois que o processo sobe.
  A ação `reivindicar` da loja existia para essa rota e também não podia
  funcionar: estava sem `corpo`, mandava `{}`, e a rota recusa sem `harness`.
- **A tarefa vazia virava prompt.** Sem texto, a página mandava "sessão
  interativa em `<projeto>`" — e a tarefa é o **primeiro prompt** do CLI, então
  o agente começava respondendo a um rótulo de cortesia. Vazio segue vazio.
- **A lista de agentes agora é a do daemon.** Era fixa em `CC CX GM CR LE`:
  `GM` e `CR` não têm adaptador, o `agy` — único instalado na máquina onde isto
  foi escrito — não aparecia, e cada botão trazia uma nota
  (`autônomo`/`ocioso`/`pronto`) sem origem nenhuma. Agora cada opção carrega a
  versão encontrada e o estado de hooks e MCP, e agente que o daemon não acha
  não vira botão: ele recusaria o lançamento, e botão que não pode funcionar é
  pior que botão ausente.
- Montar a requisição virou função pura em `app/assets/paineis/lancador.js`,
  testada campo a campo, mais um teste de aceitação que tira o id da resposta de
  `GET /api/harnesses` e o usa no corpo de `POST /api/sessions` — o caminho que
  a tela faz.

### O sistema passa a conhecer o LEA (Fase 7)

- **`lea install`** escreve três arquivos no escopo do usuário, sem `sudo`:
  `~/.config/systemd/user/lea.service`, `~/.local/share/applications/lea.desktop`
  e o ícone em `hicolor/scalable`. `lea uninstall` desfaz, e **não** toca em
  `~/.lea` — desinstalar a integração não é apagar meses de memória. Serviço de
  usuário e não de sistema porque `~/.lea` é `0700` do dono: um serviço rodando
  como `root` não leria a própria wiki.
- **O comando se recusa a gravar unidade que não funciona.** `ExecStart` é
  validado **rodando o candidato a partir de `/`**, não conferindo se o arquivo
  existe. O motivo é o fallback `python -m lea`, que importa o pacote enquanto
  você está dentro do checkout e falha no boot, onde o diretório de trabalho é
  `/` — a unidade subiria dizendo "instalado" e quebraria dias depois, no
  `journalctl` de quem reiniciou a máquina.
- **`LEA_HOME` vai fixado na unidade.** O gerenciador de usuário do systemd não
  herda o ambiente do shell: sem isso, quem usa perfil separado ganharia um
  serviço servindo `~/.lea` enquanto o CLI fala com outro diretório — dois
  bancos, duas memórias, e nenhum erro à vista.
- **Nada de arquivo alheio.** Cada arquivo leva uma marca; `lea.service` escrito
  à mão por outra pessoa não é sobrescrito nem removido.
- `lea doctor` ganhou a linha do serviço — amarela e **sem contar como
  problema**, porque rodar `lea daemon` num tmux ou dentro de container é modo
  legítimo.

### Ferramentas concluídas por sessão

- **Em sessão de CLI a linha de meta estava inteira em traço.**
  `tokens_in`/`tokens_out` só são preenchidos em sessão do lea-agent, que é a
  única que fala com a API e vê o `usage`; Claude Code, Codex e agy não expõem
  uso ao hook. Ferramentas concluídas é o único número que o daemon tem sobre
  uma sessão de CLI, e já estava no banco sem rota. Agora `GET /api/sessions`
  devolve `tool_calls`, e a tela mostra "20 ferramentas".
- **Conta `PostToolUse`, e não `type = 'tool_call'`.** Os dois hooks de
  ferramenta caem no mesmo tipo: contar o tipo daria mais que o dobro — medido
  no banco real antes de escrever a consulta, 42 eventos para 20 ferramentas
  numa sessão. O `Pre` ainda dispara duas vezes na mesma ferramenta quando ela
  passa pelo portão de aprovação, e conta também a que foi recusada.
- Contar `tool_use_id` distinto era o outro caminho e foi descartado: o campo só
  existe no payload do Claude Code, e um harness que não o manda daria zero em
  silêncio — pior que número nenhum. Há teste para esse caso.

### O processo volta a terminar: a conexão vazada

- **`db.connect()` não fechava a conexão quando a migração falhava.**
  `aiosqlite.Connection` é uma `Thread` não-daemon, então o interpretador
  esperava por ela para sempre. Era o defeito que fazia `uv run pytest` deixar
  de fechar: a suíte não falhava, pendurava — e pytest que não termina parece
  teste lento, não defeito. Agora o `connect` fecha e repropaga, com
  `except BaseException` para pegar também cancelamento e Ctrl-C.
- Dois testes contam **threads de conexão**, não exceções: o erro sempre foi
  propagado corretamente, o que faltava era o `close()`. E eles fecham o que
  tiverem vazado antes de falhar — um teste sobre vazamento que pendura a suíte
  reporta o problema como "travou", que é o disfarce que já custou horas.
- Achado pelo caminho: o SQLite **ignora em silêncio** PRAGMA com nome ou valor
  desconhecido — `PRAGMA journal_mode = NAO_EXISTE` passa sem erro. A primeira
  versão do teste usava um nome inventado, não levantava nada, e vazou
  exatamente o que existia para pegar: a suíte parou de fechar na primeira
  execução.

### O daemon agora sai quando mandam sair

- **O defeito "o daemon não sai com SIGTERM" era do `/ws`, não do
  desligamento.** O handler só escrevia na conexão e nunca lia dela — e o
  desligamento do uvicorn chega ao app como quadro de fechamento, isto é, pela
  leitura. Resultado: a porta de escuta fechava na hora e o processo esperava
  para sempre uma conexão que ninguém ia terminar. Com uma aba do painel aberta
  ele nunca saía; sem nenhuma, saía em 2s. Essa diferença foi o que isolou a
  causa, depois de três diagnósticos errados — inclusive o que estava escrito
  em `docs/painel.md`, que culpava o `lifespan`.
- Consequência prática: `systemctl --user restart lea` levava o
  `TimeoutStopSec` inteiro e terminava em SIGKILL, sem o `lifespan` rodar —
  sessões não encerradas em ordem e banco fechado no tranco, a cada reinício.
  Medido depois do conserto, com painel conectado: **0,21s**.
- A mesma falta de leitura escondia um segundo efeito: aba fechada só era
  percebida no próximo `send_json`, e num painel parado isso pode levar horas.
- `timeout_graceful_shutdown=15` como teto, para que nenhuma conexão presa
  possa prender o processo de novo.
- Guardado por `tests/acceptance/test_fase7_instalador.py`: daemon de verdade,
  WebSocket de verdade, sinal de verdade. Os 342 testes que já existiam passavam
  verdes com o defeito presente.


### O painel passa a falar com o daemon

- **O protótipo chamava um endereço e mentia nas dez telas.** `app/index.html`
  tinha 1607 linhas, dez abas e **um** endereço do daemon em uso
  (`POST /api/agent/runs`); o resto era dado embutido na página. Como ela
  renderizava inteira, parecia funcionar. Agora há três camadas: a loja
  (`assets/lea-dados.js`) fala com o daemon e normaliza; um mapeador por tela
  (`assets/paineis/*.js`) traduz estado em variáveis do template; o `index.html`
  só desenha. O contrato entre elas está em [docs/painel.md](docs/painel.md).
- **A invariante:** fatia sem resposta mostra o estado dela (`carregando`,
  `vazio`, `erro`), nunca um valor plausível. Cada lista ganhou slot de aviso —
  sem ele, mapeador certo com fatia em erro ainda exibia lista em branco, e a
  invariante quebrava na última polegada.
- **O que saiu da tela por não existir no daemon:** uso de contexto por sessão,
  sha do último commit, páginas por projeto, chamadas de ferramenta, taxa de
  sucesso de skill, histórico de versões, latência e mensagens por canal. Tudo
  vira traço, com teste proibindo cada um de voltar a aparecer preenchido.
- **Duas rotas que faltavam:** `GET /api/events` (o feed do Overview é da
  máquina, não de uma sessão; só existia o feed por sessão) e `GET /api/fleet`
  (o CLI lia direto do banco e a interface não tinha como perguntar).
- **Preço do Opus 5** e do resto da família Claude 5 na tabela de custos. O
  Haiku 5.5 ficou de fora de propósito: o preço dele muda acima de 100K tokens
  de prompt e o código não tem faixas — gravar a faixa baixa subcobraria prompt
  longo em 5x.
- Mentiras pequenas do esqueleto que sumiram junto: `v0.8.2` no canto com a
  versão real em `0.1.0`, o relógio contando a partir de uma data fixa escrita
  no código, "uptime 12d 04h", "cpu 27%" e o orçamento "R$ 18,42 / R$ 40,00".

#### Defeitos que a ligação revelou

- **O feed lia `p.tool`/`p.input`; o hook manda `tool_name`/`tool_input`.** Com
  evento real a linha saía só "ferramenta". Passou verde porque o teste
  inventava o payload do mesmo jeito que o código o lia -- código e teste
  concordando entre si e discordando do banco. A leitura de payload foi para
  `assets/lea-eventos.js`, com os nomes tirados de `select payload_json from
  events`, e as telas que precisam dela usam a mesma.
- **O Overview lia `next_run_at`**, e a loja normaliza para `next_run`, que é o
  nome do próprio contrato. A lista de próximas cron sairia sempre vazia com
  dado real.
- **`Illegal invocation` no navegador**, invisível no node: a loja arrancava
  `fetch` e `setTimeout` do `window` e os chamava soltos. O Chrome recusa; o
  node aceita. Efeito: `iniciar()` estourava e as dezesseis fatias ficavam em
  "carregando" para sempre, com o daemon no ar e respondendo.

### Interface e orquestração

- **A LEA ganhou janela própria** (`lea avatar`) e saiu do dashboard. É um
  webview nativo sobre `/app/avatar.html`, servido pelo próprio daemon. As duas
  interfaces não conversam entre si: assinam o mesmo `/ws`, então fechar uma não
  afeta a outra. Extra opcional `desktop` (pywebview), escolhido no lugar de
  Electron e Tauri para não trazer Chromium nem a cadeia do Node/Rust.
- **Frota** (`lea fleet up/status/down`): sobe gerente (Codex), implementador
  (Claude Code) e publicador (agy) de uma vez, cada um com um papel só. O papel
  chega como prompt de abertura — o Launcher não injeta skill, isso é mecanismo
  do `lea run`.
- **Harness do Antigravity CLI** (`agy`). Não expõe hooks de ciclo de vida, e o
  adaptador reporta a ausência em vez de fingir que estão lá.
- Travas dos CLIs (`--yolo`, `--dangerously-skip-permissions`) em
  `[fleet.flags]`, lidas pelo servidor e nunca aceitas no corpo da requisição.
  Coleira do publicador ligada por padrão.
- Persona da LEA em `agent.persona`, aplicada em toda execução e inserida
  **depois** das regras de escopo, para tom não poder reescrever permissão.
- Memória de registro passa a ser o **ai-memory**, por MCP.

### Fase 5 concluída, Fase 7 avançando

- **Aprovação humana nos backends de CLI**, pelo hook `PreToolUse` que Codex e
  Claude Code expõem e o LEA não instalava. Funciona **mesmo com as travas
  soltas**: verificado contra o CLI real que `permissionDecision: "deny"` barra
  a ferramenta com `--dangerously-skip-permissions` ativo.
- **Coleira do publicador** (`lea fleet guard`): um `pre-push` para o agy, que
  não expõe hook nenhum. Quem executa é o git, antes de qualquer byte sair.
- **Memória no backend `anthropic-api`**, que era o único sem nenhuma — os de
  CLI alcançam o ai-memory por MCP, este não fala MCP. Ferramentas `recall` e
  `remember` por JSON-RPC direto, sem dependência nova.
- **O wheel passa a levar a interface** (`lea/app`). Antes, `pip install` dava
  um daemon servindo `/app` de um diretório inexistente.
- **O portão passou a distinguir executar de mencionar.** Casava por substring,
  então barrava um `echo` que citasse o padrão, um `grep` procurando por ele na
  documentação ou um CLI recebendo a expressão como prompt. Agora compara token
  a token, no começo de cada comando da linha.

### Correções vindas da revisão de código

- **A falha-aberta do hook não cobria a leitura do corpo.** Um 200 que não fosse
  JSON — página de erro de proxy, corpo vazio — estourava com traceback e saída
  1. Num `PreToolUse`, saída diferente de zero **barra a ferramenta**: um daemon
  respondendo torto travaria toda chamada de ferramenta da máquina, o oposto da
  invariante que o próprio comando declara. E o corpo era analisado duas vezes.
- **O contexto chegava no formato certo e sem projeto.** O `lea hook` manda
  `project` (o slug de `LEA_PROJECT`) e o servidor lia `project_id`, então era
  `context_for(project_id=None)` em toda sessão de CLI: só páginas globais
  entravam. O servidor passa a resolver o slug, e o hook passa a preferir
  `LEA_MEMORY_CONTEXT` — que o launcher exporta com o projeto certo e que não
  tinha **nenhuma leitura** no repositório.
- **A cara dela travava em "falando" no fim de todo turno.** Com `Stop` remapeado
  para `message`, o fim de turno caía no caminho 'reply', que aplica a expressão
  e só agendava a volta ao neutro quando há texto. Antes do remapeamento ela
  voltava ao neutro: a correção do servidor trocou um acerto por um travamento.
- **A coleira podia ir para onde o git nem olha.** `hook_path` dizia respeitar
  `core.hooksPath` e nunca lia a configuração, então num repositório com husky
  ou pre-commit a coleira ia para `.git/hooks`, o relatório voltava ok e o
  `fleet up` anunciava o push barrado. Provado num repositório de teste.
- **`fleet up` recusa subir sem coleira**, em vez de avisar depois de a frota já
  estar no ar. `--sem-coleira` para quem quer isso dito em voz alta.
- **Liberação autônoma de comando protegido deixa rastro.** Ia só para o
  `logger.info`: nada em `events`, nada no barramento. Agora vira `alert` com
  `protected_allowed` nos dois. Se não há aprovação a pedir, tem de haver
  rastro a ler.
- **`lea dashboard` não imprime mais o token** no caminho de sucesso, aceita
  `--project` (a página guardava `projectId` e assumia 1 em silêncio) e não
  afirma "aberto no navegador" quando `webbrowser.open` devolve False.
- **`lea doctor` acusa instalação antiga de hooks.** Sem `SessionEnd`, sessão de
  CLI nunca encerra — e isso não falha em nada visível.
- **Diagnóstico de hook ia para `debug`**, que nunca sai: o nível padrão é INFO
  e o comando instalado não leva `--verbose`. Daemon fora do ar era silencioso.
- Testes: o de silêncio do stdout não alcançava o código que dizia cobrir —
  passava com a mudança revertida. Conferido por mutação. Os que liam substring
  de HTML passaram a cobrar efeito, e o da coleira não supõe mais `.git/hooks`.

### Falhas encontradas varrendo o projeto

- **O contexto de memória nunca chegava ao agente nos backends de CLI.** O
  `lea hook` imprimia o corpo inteiro da resposta do daemon — `{"ok": true,
  "event": ..., "context": ...}` —, forma que nenhum dos dois CLIs lê. O bloco
  era calculado, devolvido, impresso e descartado: a injeção de contexto da Fase
  2 estava inerte, sem nada no código dizendo isso, porque o dado chegava certo
  até a última linha. Agora sai em `hookSpecificOutput.additionalContext`,
  formato conferido contra o hook do ai-memory rodando nesta máquina.
- **stdout de hook virou canal de protocolo.** Só a recusa do portão e o
  `additionalContext` saem por ali; o resto é silêncio, e o que serve para
  depurar vai para o log. Antes, todo hook escrevia JSON desconhecido em stdout
  a cada ferramenta usada.
- **O dashboard não tinha como chegar ligado ao daemon.** Servido em `/app/`,
  aberto à mão ele vem sem token: não acha configuração, não abre o websocket e
  o chat responde localmente. Como o protótipo renderiza inteiro, parecia
  funcionar. `lea dashboard` monta a URL com o token, como `lea avatar` sempre
  fez, e o daemon passa a imprimir os dois comandos ao subir.
- **O indicador de ligação da janela mentia por um segundo** em toda abertura:
  ele só atualizava no primeiro `setInterval`, então anunciava "sozinha"
  justamente enquanto conectava. Existe para não confundir desconectada com
  ociosa, e o atraso fazia dele a fonte da confusão.
- **404 em `/favicon.ico`** a cada carregamento das duas páginas. Resolvido com
  um `rel="icon"` em data URI: sem requisição a mais e sem binário no repo.

### Autonomia da frota

- **A frota é autônoma.** `lea fleet up` sobe os três papéis em modo
  `autonomous`, e o portão respeita isso: dado o prompt de papel, cada um
  resolve o que for necessário sem parar para pedir. O padrão que casou vai para
  o log e para o feed, mas nada é enfileirado — numa sessão em que ninguém está
  olhando no instante da ação, enfileirar não produz decisão a tempo, produz
  agente sem a ferramenta e parado. O controle muda de lugar, para a borda onde
  o trabalho sai da máquina.
- **`fleet up` instala a coleira**, em vez de só anunciá-la. A instalação era um
  comando separado, então o aviso "Publicador com coleira" podia ser verdadeiro
  sobre o prompt e falso sobre o mecanismo — e era: neste repositório não havia
  `pre-push` nenhum. Quando não dá para instalar, o aviso agora diz isso em
  vermelho.
- `curl` e `wget` saíram de `require_approval_for`. Buscar documentação não é
  fronteira de segurança; era pedágio, e pedágio ensina a aprovar sem ler.
- **`Stop` não encerra mais a sessão; `SessionEnd` encerra.** Nos dois CLIs o
  `Stop` dispara quando o agente termina de *responder*. O LEA instalava só ele
  e o tratava como fim, então toda sessão de CLI era marcada como encerrada
  depois da primeira resposta, com o agente vivo e trabalhando — a tela mentia,
  o handoff saía no meio do trabalho e a fila de aprovação daquela sessão ficava
  indecidível. Visto na frota: o implementador rodou oito ferramentas,
  respondeu, e virou `handoff` no banco enquanto o processo seguia de pé.
- **A aprovação do portão passou a poder ser aprovada.** `resolve_approval`
  exigia sessão `paused`, condição que vem do backend `anthropic-api`, onde o
  laço de ferramentas pausa e espera. O portão dos CLIs não pausa nada, então
  `lea approvals approve` respondia "não encontrada" para toda aprovação vinda
  de Codex ou Claude Code: metade da Fase 5 — a da liberação — nunca funcionou.
- **A fila de aprovação mostra o comando** e sai com as linhas de `approve`
  prontas para colar. Vinda do portão, toda aprovação aparecia como
  `(inválido)`: a tela só entendia a forma `argv` do `anthropic-api`, e pedia
  uma decisão sobre um comando que não mostrava.
- **Pendência de sessão encerrada expira.** No `anthropic-api` quem pede também
  limpa; o portão não tem esse dono, e a pendência sobrevivia à sessão.
- **O portão vale para as sessões do LEA** (`agent.gate_external_sessions`,
  padrão `false`). Os hooks são de usuário, então instalá-los põe o portão na
  frente de todo terminal da máquina — e para sessão que o LEA não lançou não
  existe fila de aprovação, porque ela referencia `sessions`. Era bloqueio sem
  saída. `true` para quem quer a máquina inteira sob trava.

### Corrigido

- Sessões ficavam `active` para sempre quando o daemon morria; o PTY ia junto e
  `fleet status` listava agentes que não existiam. Varredura na subida.
- `AI_MEMORY_*` não passava pela lista branca de ambiente dos CLIs, então o MCP
  de memória falhava com 401 **em silêncio** no `lea run`.
- Flags de CLI entravam depois do prompt posicional, onde vários CLIs já pararam
  de ler flags.
- `lea avatar` quebrava com traceback cru quando faltava o backend gráfico; agora
  explica o pacote da distribuição, o `PYTHONPATH` e a saída pelo navegador.
- Contraste da interface contra o fundo preto: 231 trocas de cor, molduras de
  card de 1,38 para 3,03 de razão.

### Removido

- Pipeline de voxels do avatar (`lea-portrait.js`, `tools/build_portrait.py`),
  órfão desde a reescrita do retrato.
- Seletor de expressão e teste de fala do dashboard: a expressão é comandada
  pelo agente, e um seletor manual seria um botão mentindo sobre quem decide.


### Fase 5 — base do agente, skills e cron (em andamento)

- Agente próprio com backends Codex CLI, Claude Code e Anthropic API; sessão,
  eventos e contexto da wiki/skills são compartilhados entre os modos.
- Codex usa `codex exec --json`, sandbox `workspace-write` e revisão automática;
  Claude Code usa `claude -p`, modo de permissão `auto` e prompts de permissão
  negados em execução sem terminal.
- Autenticação dos backends CLI fica no próprio programa; chaves de API de
  modelos não são repassadas aos processos locais.
- `lea run --backend` escolhe o backend por tarefa. Automações persistem a
  escolha e as que já existiam são migradas para Codex.
- O agente via API mantém limites de duração, tokens, rodadas de ferramenta e
  concorrência. Para os CLIs, o LEA aplica limite de duração; controle de
  tokens e custo monetário ainda não está integrado.
- Ferramentas para listar, ler e escrever arquivos do projeto e executar
  programas sem shell; caminhos de arquivo ficam dentro do projeto e comandos
  configurados para aprovação encerram a tarefa sem execução.
- Opt-in de autonomia por projeto e endpoint para editar os limites e a lista
  de comandos que exigem revisão.
- Skills no formato Agent Skills em `~/.lea/skills`, importação de arquivos,
  histórico de versões e execuções.
- Agendador cron com cinco campos, fuso IANA, histórico de runs e recuperação
  de execuções interrompidas pelo encerramento do daemon.
- CLI `lea run` e rotas HTTP para iniciar tarefas, manter skills e agendar
  instruções.
- Revisão automática de skills, aprovação interativa, cálculo de custos e
  canais de mensagem permanecem para etapas posteriores.

### Fase 4 — Handoffs

- Geração de handoff no hook `Stop` e pelo `/handoff` do console, com
  **onde parou · o que falhou · em aberto · páginas citadas**.
- Handoff persiste em dois lugares: linha em `handoffs` e
  `wiki/handoffs/<id>.md` versionado, que conta como página citável.
- `POST /api/handoffs/{id}/claim` inicia sessão em modo `handoff` com o
  documento como **primeira página do contexto**.
- Camada de modelo (`lea/llm.py`) com protocolo neutro e backend Anthropic
  pelo SDK oficial.
- **Funciona sem credencial**: o handoff é montado dos eventos registrados
  quando não há modelo disponível.
- Claim condicionado a `status = 'pending'`, para dois cliques não darem o
  mesmo trabalho a dois agentes.

### Fase 3 — Projetos, launcher e sessões

- Abrir projeto com detecção de linguagem, branch e remote; indexação
  opcional de `README`/`docs` na wiki.
- Adaptadores de Claude Code e Codex, escritos contra instalações reais
  (2.1.278 e 0.164.0): hooks por merge com backup, MCP pelo CLI da própria
  ferramenta.
- Sessões sob PTY real, com worktree git por sessão e controles de pausar,
  retomar, parar e enviar entrada.
- WebSocket de terminal com histórico para quem conecta depois.
- `lea harnesses [--install]`.

**Corrigido:** a task que lia o PTY sobrevivia ao fim do `lifespan` e gravava
num banco fechado — `no active connection` em todo Ctrl-C.

### Fase 2 — Memória

- Wiki em Markdown versionada em git como fonte da verdade; SQLite como
  índice descartável (`lea reindex`).
- Busca FTS5 com boost por força e por projeto; árvore, grafo e backlinks.
- Força com meia-vida por tier, promoção por uso e rebaixamento por
  decaimento. **Nada é apagado.**
- Injeção de contexto com prefixo estável (para o prompt cache) e conteúdo
  delimitado como dado.
- Servidor MCP `lea.memory` por stdio: `memory_search`, `memory_read`,
  `memory_write`.

**Corrigido:** YAML lia `id: 0x7a3f19` como inteiro hexadecimal, encurtando
ids com zero à esquerda. **Corrigido:** `reindex` apagava `page_access` por
cascata, zerando a força da wiki.

**Desvio da especificação:** ela escrevia `exp(-Δt/h)` mas chamava o
parâmetro de meia-vida. Implementada a meia-vida de verdade (`0.5**(Δt/h)`).

### Fase 1 — Núcleo

- Daemon headless com API local, WebSocket de eventos e receptor de hooks.
- Configuração em `~/.lea/config.toml`, com precedência para `LEA_*`.
- Banco SQLite com migrações versionadas e esquema num arquivo só.
- Barramento de eventos com filas limitadas.
- Dois tokens locais em `0600`: um da interface, outro dos hooks.
- Scanner de injeção de prompt para conteúdo de memória.
- Dependências com pin exato.
- CLI: `daemon`, `hook`, `doctor`.

### Antes das fases

- Protótipo visual desempacotado em `app/`, com assets byte a byte idênticos
  ao bundle original.
- Licença MIT.
