// Mapeador do launcher (o painel ▶ INICIAR): estado normalizado -> `agentOpts`.
//
// Função pura: sem fetch, sem setState, sem relógio próprio. O que mora na
// interface (qual agente está escolhido) entra por `opcoes`. O clique não é
// daqui: o index.html o anexa usando o `id` que sai em cada opção.
//
// Por que este arquivo existe. O seletor de agente era uma lista fixa de cinco
// códigos escrita no template -- CC, CX, GM, CR, LE -- com uma nota por agente
// ('autônomo', 'ocioso', 'pronto') que não vinha de lugar nenhum. Três defeitos
// de uma vez:
//
//  1. GM (Gemini) e CR (Cursor) não têm adaptador no daemon. Escolher um deles
//     era escolher algo que não existe.
//  2. O agy, único harness instalado nesta máquina, não aparecia na lista.
//  3. O botão mandava o código de duas letras para `POST /api/sessions`, que
//     espera o id (`claude-code`). TODA tentativa de lançar voltava
//     `422 harness desconhecido: CC`. O launcher inteiro estava morto, e a
//     tela não tinha como mostrar isso: o erro acontecia depois do clique.
//
// A regra que manda aqui é a mesma do resto do painel: a lista é a que o daemon
// responde em `GET /api/harnesses`, e o que a opção carrega é o que ele disse.
// Agente que o daemon não acha na máquina não vira opção -- ele recusaria o
// lançamento com "não está instalado nesta máquina", e oferecer um botão que
// não pode funcionar é pior do que não oferecer.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var TRACO = '—';

  //: Mais de cinco agentes lado a lado ficam ilegíveis; o grid quebra em linha.
  var COLUNAS_MAX = 5;

  //: Vocabulário do daemon para o modo. A tela fala português ('interativo',
  //: 'autonomo'); a coluna `sessions.mode` tem
  //: `CHECK (mode IN ('interactive','autonomous','handoff'))`. Mandar a palavra
  //: errada daqui não volta 422: volta 500, porque quem recusa é o SQLite, lá
  //: no fim. Por isso a tradução mora junto dos testes, e não no template.
  var MODOS = {interativo: 'interactive', autonomo: 'autonomous', handoff: 'handoff'};

  var SO_VERSAO = /\d+(?:\.\d+)+/;

  // O daemon devolve a versão como a ferramenta imprime: "2.1.321 (Claude
  // Code)", "codex-cli 0.177.4", "1.5.30". O botão tem espaço para um número.
  // Recortar é diferente de inventar: o que aparece é um pedaço literal do que
  // veio, e quando não há número nenhum o texto cru é preservado.
  function versaoCurta(bruta) {
    var texto = String(bruta || '').trim();
    if (!texto) return TRACO;
    var achado = SO_VERSAO.exec(texto);
    if (achado) return achado[0];
    return texto.length > 18 ? texto.slice(0, 17) + '…' : texto;
  }

  // O que o LEA vai enxergar da sessão. A nota do próprio daemon vem primeiro:
  // ela é mais específica que qualquer frase nossa (o agy, por exemplo, explica
  // que não tem hooks de ciclo de vida e que a sessão é vista pelo PTY).
  function integracao(hr) {
    if (hr.notes && hr.notes.length) return String(hr.notes[0]);
    var faltas = [];
    if (hr.hooks === 'error') faltas.push('hooks parciais');
    else if (hr.hooks === 'missing') faltas.push('sem hooks');
    else if (hr.hooks !== 'ok') faltas.push('hooks: ' + TRACO);
    if (hr.mcp === 'error') faltas.push('MCP em outro lugar');
    else if (hr.mcp === 'missing') faltas.push('sem MCP');
    else if (hr.mcp !== 'ok') faltas.push('MCP: ' + TRACO);
    return faltas.length ? faltas.join(' · ') : 'hooks e MCP ok';
  }

  function agentes(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};

    var lista = u.dados(estado.harnesses, []) || [];
    var instalados = lista.filter(function (hr) { return hr.instalado === true; });
    var ausentes = lista.filter(function (hr) { return hr.instalado !== true; });

    // O escolhido tem que ser um dos que podem rodar. Um id que não está mais
    // na lista (agente desinstalado, fatia que ainda não chegou) cai no
    // primeiro instalado em vez de ficar selecionando o nada.
    var pedido = opcoes.escolhido || null;
    var alvo = null;
    instalados.forEach(function (hr) { if (hr.id === pedido) alvo = hr; });
    if (!alvo && instalados.length) alvo = instalados[0];

    var opcoesDeAgente = instalados.map(function (hr) {
      var ativo = !!alvo && hr.id === alvo.id;
      var estilo = u.harness(hr.id);
      return Object.assign(estilo, {
        id: hr.id,
        label: hr.name || hr.id,
        ver: versaoCurta(hr.versao),
        note: integracao(hr),
        ativo: ativo,
        bg: ativo ? estilo.hColorSolid : 'transparent',
        color: ativo ? '#0a0a0f' : estilo.hColorSolid,
        bc: ativo ? estilo.hColorSolid : '#325f6f',
        noteColor: ativo ? '#0a0a0f' : '#7e8c9b'
      });
    });

    // Aviso: três situações diferentes que não podem virar a mesma frase. A
    // fatia não chegou (não se sabe), chegou vazia (o daemon não tem adaptador
    // nenhum), ou chegou com agentes que ele não acha na máquina.
    var aviso;
    if (!u.pronta(estado.harnesses)) {
      aviso = u.aviso(estado.harnesses, 'agentes');
    } else if (!instalados.length) {
      aviso = {vazio: true, cor: u.C.yel, texto: lista.length
        ? 'nenhum agente encontrado nesta máquina — instale em CANAIS & AGENTES'
        : 'o daemon não conhece nenhum agente'};
    } else if (ausentes.length) {
      aviso = {vazio: true, cor: u.C.mut, texto: 'fora desta máquina: '
        + ausentes.map(function (hr) { return hr.name || hr.id; }).join(', ')};
    } else {
      aviso = {vazio: false, cor: u.C.mut, texto: ''};
    }

    return {
      agentes: opcoesDeAgente,
      agentesAviso: aviso,
      agentesColunas: Math.max(1, Math.min(COLUNAS_MAX, opcoesDeAgente.length)),
      escolhido: alvo ? {id: alvo.id, label: alvo.name || alvo.id} : null
    };
  }

  // Qual ação da loja chamar e com que corpo. Mora aqui, e não no template,
  // porque era exatamente esta montagem que estava errada -- e nada na suíte
  // olhava para o template:
  //
  //  - `harness` levava o crachá de duas letras em vez do id, e `POST
  //    /api/sessions` resolve por id: 422 em todo lançamento;
  //  - `worktree` em vez de `use_worktree`, que é o nome que a rota lê. A chave
  //    ficava ligada na tela e nunca chegava ao daemon, então a sessão rodava
  //    no checkout do projeto em vez de numa árvore isolada -- com
  //    `--dangerously-skip-permissions` no config da frota, essa é justamente a
  //    diferença que a chave existe para fazer;
  //  - assumir handoff ia para `/api/sessions` com `mode: 'handoff'` e nada
  //    mais. A sessão nascia dizendo que continuava um trabalho que ninguém
  //    tinha assumido, o handoff seguia pendente e a página dele não entrava na
  //    memória injetada. Quem faz isso é `POST /api/handoffs/<id>/claim`, que
  //    deriva projeto e modo do próprio handoff.
  //
  // Devolve `null` quando não há agente que possa rodar: requisição que o
  // daemon recusaria não sai daqui.
  function lancamento(escolhido, pedido) {
    if (!escolhido || !escolhido.id) return null;
    pedido = pedido || {};
    var modo = MODOS[pedido.modo] || MODOS.interativo;
    // `handoff` é o único modo que depende de outra coisa existir.
    var handoff = modo === 'handoff' ? (pedido.handoff || null) : null;
    if (modo === 'handoff' && !handoff) modo = MODOS.interativo;

    // Tarefa vazia segue vazia. O launcher passa a tarefa como PROMPT INICIAL
    // do CLI: um rótulo de cortesia ("sessão interativa em lea-core") viraria a
    // primeira mensagem que o agente responde.
    var tarefa = String(pedido.tarefa || '').trim();
    var dados = handoff
      ? {id: handoff, harness: escolhido.id, task: tarefa, use_worktree: !!pedido.worktree}
      : {harness: escolhido.id, mode: modo, task: tarefa,
         project_id: pedido.projetoId === undefined ? null : pedido.projetoId,
         use_worktree: !!pedido.worktree};
    // Campo opcional sem valor não viaja: a loja manda o corpo como veio, e a
    // rota lê ausente e nulo do mesmo jeito. Mandar `null` só engorda o log.
    if (pedido.branch) dados.branch = pedido.branch;
    return {acao: handoff ? 'reivindicar' : 'lancar', dados: dados};
  }

  window.LeaPaineis.lancador = {agentes: agentes, lancamento: lancamento};
})();
