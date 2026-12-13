// Mapeador da tela 02 PROJETOS: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio (`agora` e o
// projeto selecionado entram por `opcoes`). As funções de clique (`pick`,
// `openConsole`, `launchHere`...) não são daqui: o index.html as anexa usando
// os campos de alvo que este mapeador devolve (`projetoId`, `sessao`).
//
// A regra que manda aqui é a de docs/painel.md: nenhum valor é inventado. O
// protótipo mostrava, por projeto, commit "a3f9c12 · há 2h", contagem de
// páginas e uso de contexto por sessão -- nada disso o daemon sabe. Campo que
// o daemon não tem vira traço; fatia que não chegou mostra o estado dela.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var TRACO = '—';
  // O daemon não mede janela de contexto (docs/painel.md): sem barra, sem %.
  var SEM_CONTEXTO = '▯▯▯▯▯▯▯▯▯▯  —';

  // Sessão "rodando" no projeto: ainda existe e ainda ocupa o agente. Pausada
  // entra (a tela oferece RETOMAR); encerrada, em handoff ou com erro, não.
  var RODANDO = {starting: true, active: true, paused: true};

  function vazioOuTraco(v) {
    return v === null || v === undefined || v === '' ? TRACO : String(v);
  }

  // "https://github.com/x/y.git" -> "github.com/x/y". Só tira o envoltório;
  // remoto ausente continua traço.
  function remoto(r) {
    if (!r) return TRACO;
    return String(r).replace(/^[a-z+]+:\/\//i, '').replace(/\.git$/, '');
  }

  function rotulo(p) {
    return p.slug || p.name || p.path || TRACO;
  }

  // O componente guarda o que o usuário clicou: slug (o que a tela mostra) ou,
  // por robustez, o id numérico. Slug vence se os dois baterem.
  function acharSelecionado(projetos, selecionado) {
    if (selecionado === null || selecionado === undefined || selecionado === '') return null;
    var chave = String(selecionado);
    var porSlug = projetos.filter(function (p) { return p.slug === chave; })[0];
    if (porSlug) return porSlug;
    return projetos.filter(function (p) { return p.id !== null && p.id !== undefined && String(p.id) === chave; })[0] || null;
  }

  function projetos(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();

    var lista = u.dados(estado.projetos, []) || [];
    var sessoesProntas = u.pronta(estado.sessoes);
    var handoffsProntos = u.pronta(estado.handoffs);
    var sessoes = u.dados(estado.sessoes, []) || [];
    var handoffs = u.dados(estado.handoffs, []) || [];

    // Sessões rodando por projeto, a mais nova primeiro.
    var rodandoDo = {};
    sessoes.filter(function (s) { return RODANDO[s.status] && s.project_id !== null && s.project_id !== undefined; })
      .sort(function (a, b) { return String(a.started_at) < String(b.started_at) ? 1 : -1; })
      .forEach(function (s) { (rodandoDo[s.project_id] = rodandoDo[s.project_id] || []).push(s); });

    // Handoff pendente por projeto, o mais recente primeiro.
    var pendenteDo = {};
    handoffs.filter(function (hf) { return hf.status === 'pending' && hf.project_id !== null && hf.project_id !== undefined; })
      .sort(function (a, b) { return String(a.created_at) < String(b.created_at) ? 1 : -1; })
      .forEach(function (hf) { (pendenteDo[hf.project_id] = pendenteDo[hf.project_id] || []).push(hf); });

    var escolhido = acharSelecionado(lista, opcoes.selecionado);
    // Seleção que não existe mais (projeto removido) cai no primeiro da lista,
    // e a tela fica sabendo que caiu -- `selecaoCaiu` -- em vez de fingir que
    // o usuário escolheu aquele.
    var selecaoCaiu = !escolhido && lista.length > 0 &&
      opcoes.selecionado !== null && opcoes.selecionado !== undefined && opcoes.selecionado !== '';
    var corrente = escolhido || lista[0] || null;

    function resumo(p) {
      var rodando = rodandoDo[p.id] || [];
      var pend = pendenteDo[p.id] || [];
      var ativo = !!corrente && p.id === corrente.id;
      var n = rodando.length;
      var activeTxt, activeColor;
      if (!sessoesProntas) { activeTxt = TRACO; activeColor = u.C.mut; }
      else if (n) { activeTxt = n + ' agente' + (n > 1 ? 's' : '') + ' ativo' + (n > 1 ? 's' : ''); activeColor = u.C.grn; }
      else { activeTxt = 'nenhum agente'; activeColor = u.C.mut; }
      return {
        // `id` é o rótulo que a tela mostra (slug); `projetoId` é a chave do
        // banco, o alvo que o index.html usa ao anexar `pick`.
        id: rotulo(p),
        projetoId: p.id === undefined ? null : p.id,
        path: vazioOuTraco(p.path),
        branch: vazioOuTraco(p.branch),
        remote: remoto(p.remote),
        lang: vazioOuTraco(p.language),
        // O daemon não conta páginas por projeto (a árvore é global) nem
        // guarda o último commit. Traço, não palpite.
        pages: TRACO,
        commit: TRACO,
        border: ativo ? u.C.cyan : '#475c70',
        shadow: ativo ? 'inset 0 0 30px rgba(0,240,255,.08)' : 'none',
        nameColor: ativo ? u.C.cyan : '#e6edf3',
        activeTxt: activeTxt,
        activeColor: activeColor,
        badges: rodando.map(function (s) { return u.harness(s.harness); }),
        hasHandoff: pend.length > 0,
        handoffTxt: pend.length > 1 ? pend.length + ' handoffs' : (pend.length ? '1 handoff' : ''),
        handoff: pend.length ? pend[0].id : '',
        handoffTitle: pend.length ? vazioOuTraco(pend[0].title) : ''
      };
    }

    var projList = lista.map(resumo);

    // Quando não há projeto algum, o painel direito ainda precisa de um `P`
    // para o template não quebrar: tudo traço, nada plausível.
    var P = corrente ? resumo(corrente) : {
      id: TRACO, projetoId: null, path: TRACO, branch: TRACO, remote: TRACO, lang: TRACO,
      pages: TRACO, commit: TRACO, hasHandoff: false, handoffTxt: '', handoff: '', handoffTitle: ''
    };

    var deles = corrente ? (rodandoDo[corrente.id] || []) : [];
    var running = deles.map(function (s) {
      var tin = s.tokens_in, tout = s.tokens_out;
      var semTokens = (tin === null || tin === undefined) && (tout === null || tout === undefined);
      return Object.assign(u.harness(s.harness), u.st(u.statusLabel(s.status)), {
        agent: s.agent_label || s.harness || TRACO,
        id: s.id,
        up: u.desde(s.started_at, agora),
        status: u.statusLabel(s.status),
        task: vazioOuTraco(s.task),
        branch: vazioOuTraco(s.branch),
        ctxBar: SEM_CONTEXTO,
        tokens: semTokens ? TRACO : u.num(Number(tin || 0) + Number(tout || 0)),
        isBooting: s.status === 'starting',
        isPaused: s.status === 'paused',
        notPaused: s.status !== 'paused',
        sessao: s.id
      });
    });
    // Os rótulos acima vêm de u.st (sLabel/sColor); o template usa r.sColor.

    var avisoProjetos = u.aviso(estado.projetos, 'projetos');
    var avisoSessoes = u.aviso(estado.sessoes, 'sessões');

    return {
      projCount: avisoProjetos.vazio ? TRACO : String(lista.length),
      projList: projList,
      projetosAviso: avisoProjetos,
      P: P,
      selecaoCaiu: selecaoCaiu,
      running: running,
      // "Nenhum agente rodando" só é verdade com a fatia de sessões em mãos;
      // sem ela, quem fala é o aviso (carregando/erro), não a frase de vazio.
      noRunning: !!corrente && sessoesProntas && running.length === 0,
      runningAviso: !corrente ? {vazio: true, texto: avisoProjetos.vazio ? avisoProjetos.texto : 'nenhum projeto', cor: u.C.off}
        : (!sessoesProntas ? avisoSessoes
          : (running.length ? {vazio: false, texto: '', cor: u.C.mut}
            : {vazio: true, texto: 'nenhum agente rodando neste projeto', cor: u.C.off})),
      handoffsPendentesCarregados: handoffsProntos
    };
  }

  window.LeaPaineis.projetos = projetos;
})();
