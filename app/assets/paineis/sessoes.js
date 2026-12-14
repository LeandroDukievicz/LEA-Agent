// Mapeador da tela 06 HISTÓRICO & HANDOFFS: estado normalizado -> variáveis
// do template (`sessions`, `sessFilters`, `handoffs`, `pendingCount`).
//
// Função pura: sem fetch, sem setState, sem relógio próprio. O que não vem do
// daemon e mora na interface (filtro escolhido, handoffs reivindicados neste
// navegador, "agora") entra por `opcoes`. Os cliques (`go`, `claim`) não são
// daqui: o index.html os anexa usando os campos de alvo que saem em cada item
// (`filtro` nos botões, `handoffId`/`projectId`/`sugerido` nos handoffs).
//
// O protótipo que esta tela substitui calculava "3 aguardando" como
// `3 - claimed`, partindo de um 3 escrito à mão, e listava sete sessões de um
// "27 OUT 2026" que nunca existiu.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var TRACO = '—';

  // Primeira linha, cortada. O daemon grava o prompt inteiro da sessão em
  // `task` e o handoff pode ter título de várias linhas; a lista quer uma.
  function primeiraLinha(t, n) {
    if (t === null || t === undefined) return TRACO;
    var linha = String(t).split('\n').map(function (l) { return l.trim(); })
      .filter(Boolean)[0];
    if (!linha) return TRACO;
    return linha.length > n ? linha.slice(0, n - 1) + '…' : linha;
  }

  function textoOuTraco(t) {
    return t && String(t).trim() ? String(t).trim() : TRACO;
  }

  function diaCurto(valor, u) {
    var d = u.data(valor);
    if (!d) return TRACO;
    return String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0');
  }

  // `reivindicados` pode chegar como mapa {id: carimbo} ou lista de ids.
  function foiReivindicado(reivindicados, id) {
    if (!reivindicados) return false;
    if (Array.isArray(reivindicados)) return reivindicados.indexOf(id) !== -1;
    return !!reivindicados[id];
  }

  function carimbo(reivindicados, id) {
    if (!reivindicados || Array.isArray(reivindicados)) return '';
    var v = reivindicados[id];
    return typeof v === 'string' ? v : '';
  }

  function duracao(s, u, agora) {
    if (s.ended_at) return u.desde(s.started_at, u.data(s.ended_at));
    // Sem fim registrado só vale como duração se a sessão ainda corre; uma
    // encerrada sem ended_at não tem duração conhecida.
    if (s.status === 'ended' || s.status === 'handoff' || s.status === 'error') return TRACO;
    return u.desde(s.started_at, agora);
  }

  function sessoes(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();
    var filtro = opcoes.filtro || 'ALL';
    var reivindicados = opcoes.reivindicados || {};

    var listaSessoes = u.dados(estado.sessoes, []) || [];
    var listaHandoffs = u.dados(estado.handoffs, []) || [];
    var projetos = u.dados(estado.projetos, []) || [];
    var contadores = u.dados(estado.contadores, null);

    var nomeDoProjeto = {};
    projetos.forEach(function (p) { nomeDoProjeto[p.id] = p.slug || p.name || p.path; });
    function projetoDe(id, slug, nome) {
      return slug || nome || (id !== null && id !== undefined && nomeDoProjeto[id]) || TRACO;
    }

    var porId = {};
    listaSessoes.forEach(function (s) { porId[s.id] = s; });

    var handoffDaSessao = {};
    listaHandoffs.forEach(function (hf) {
      if (hf.session_id && !handoffDaSessao[hf.session_id]) handoffDaSessao[hf.session_id] = hf.id;
    });

    // --- linha do tempo -----------------------------------------------------
    var avisoSessoes = u.aviso(estado.sessoes, 'sessões');
    var ordenadas = listaSessoes.slice().sort(function (a, b) {
      return String(b.started_at) < String(a.started_at) ? -1 : (String(b.started_at) > String(a.started_at) ? 1 : 0);
    });
    var visiveis = ordenadas.filter(function (s) {
      return filtro === 'ALL' || u.codigo(s.harness) === filtro;
    });

    var sessions = visiveis.map(function (s) {
      var tokens = Number(s.tokens_in || 0) + Number(s.tokens_out || 0);
      // `tokens` só existe em sessão do lea-agent: os CLIs não expõem uso.
      // Em sessão de CLI a linha inteira ficava em traço, e ferramentas
      // concluídas é o único número que o daemon tem sobre ela.
      var ferramentas = Number(s.tool_calls || 0);
      var meta = [
        ferramentas ? u.num(ferramentas) + (ferramentas === 1 ? ' ferramenta' : ' ferramentas') : null,
        tokens ? u.num(tokens) + ' tokens' : null,
        s.cost_brl ? u.brl(s.cost_brl) : null,
        s.branch ? '⎇ ' + s.branch : null,
        handoffDaSessao[s.id] ? 'handoff ' + handoffDaSessao[s.id] : null
      ].filter(Boolean).join(' · ');
      return Object.assign(u.harness(s.harness), u.st(u.statusLabel(s.status)), {
        t: u.hora(s.started_at).slice(0, 5),
        dia: diaCurto(s.started_at, u),
        agent: s.agent_label || s.harness || TRACO,
        id: s.id,
        project: projetoDe(s.project_id, s.project_slug, s.project_name),
        dur: duracao(s, u, agora),
        summary: primeiraLinha(s.task, 160),
        meta: meta || TRACO,
        sessao: s.id
      });
    });

    var sessionsAviso = sessions.length ? {vazio: false, texto: '', cor: u.C.mut}
      : (u.pronta(estado.sessoes)
        ? {vazio: true, cor: u.C.off, texto: listaSessoes.length
            ? 'nenhuma sessão de ' + filtro + ' (' + listaSessoes.length + ' em outros harnesses)'
            : 'nenhuma sessão registrada'}
        : avisoSessoes);

    // --- botões do filtro ---------------------------------------------------
    // Um botão por harness que aparece nos dados, mais TODOS. Fixar a lista em
    // CC/CX/GM/CR/LE escondia as sessões de qualquer harness fora dela (o banco
    // real tem agy), e o filtro ativo continua na lista mesmo sem sessões.
    var codigos = [];
    listaSessoes.forEach(function (s) {
      var c = u.codigo(s.harness);
      if (codigos.indexOf(c) === -1) codigos.push(c);
    });
    if (filtro !== 'ALL' && codigos.indexOf(filtro) === -1) codigos.push(filtro);
    codigos.sort();
    var sessFilters = ['ALL'].concat(codigos).map(function (k) {
      var ativo = k === filtro;
      var cor = k === 'ALL' ? u.C.cyan : u.h(k).hColorSolid;
      var n = k === 'ALL' ? listaSessoes.length
        : listaSessoes.filter(function (s) { return u.codigo(s.harness) === k; }).length;
      return {
        label: k === 'ALL' ? 'TODOS' : k, filtro: k, ativo: ativo, n: n,
        bg: ativo ? cor : 'transparent', color: ativo ? '#0a0a0f' : cor, bc: cor
      };
    });

    // --- handoffs -----------------------------------------------------------
    var avisoHandoffs = u.aviso(estado.handoffs, 'handoffs');
    var mostrar = listaHandoffs.filter(function (hf) {
      return hf.status === 'pending' || hf.status === 'claimed' || foiReivindicado(reivindicados, hf.id);
    }).sort(function (a, b) {
      var ra = a.status === 'pending' && !foiReivindicado(reivindicados, a.id) ? 0 : 1;
      var rb = b.status === 'pending' && !foiReivindicado(reivindicados, b.id) ? 0 : 1;
      if (ra !== rb) return ra - rb;
      return String(b.created_at) < String(a.created_at) ? -1 : (String(b.created_at) > String(a.created_at) ? 1 : 0);
    });

    var handoffs = mostrar.map(function (hf) {
      var origem = porId[hf.session_id];
      var local = foiReivindicado(reivindicados, hf.id);
      var assumido = hf.status !== 'pending' || local;
      var pelaSessao = hf.claimed_by_session_id && porId[hf.claimed_by_session_id];
      var quem = hf.claimed_by_session_id
        ? 'ASSUMIDO POR ' + String(pelaSessao ? pelaSessao.harness : hf.claimed_by_session_id).toUpperCase()
          + (pelaSessao ? ' · ' + hf.claimed_by_session_id : '')
        : 'ASSUMIDO' + (carimbo(reivindicados, hf.id) ? ' · ' + carimbo(reivindicados, hf.id) : ' NESTA SESSÃO');
      var citadas = hf.cited_pages || [];
      var sugerido = hf.suggested_harness;
      return Object.assign(origem ? u.harness(origem.harness) : u.h(null), {
        id: hf.id,
        from: origem ? origem.harness + ' · ' + origem.id : (hf.session_id ? hf.session_id : TRACO),
        when: u.rel(hf.created_at, agora),
        title: primeiraLinha(hf.title, 80),
        project: projetoDe(hf.project_id, origem && origem.project_slug, origem && origem.project_name),
        stopped: textoOuTraco(hf.stopped_at),
        failed: textoOuTraco(hf.failed),
        open: hf.open_items || [],
        pages: (citadas.length ? 'cita ' + citadas.length + (citadas.length === 1 ? ' página' : ' páginas') : 'sem páginas citadas')
          + (sugerido ? ' · sugerido: ' + sugerido : ''),
        isOpen: !assumido,
        isClaimed: assumido,
        claimedBy: quem,
        border: assumido ? '#475c70' : u.C.mag,
        shadow: assumido ? 'none' : 'inset 0 0 40px rgba(255,43,214,.07)',
        opacity: assumido ? 0.55 : 1,
        handoffId: hf.id,
        projectId: hf.project_id,
        sugerido: sugerido
      });
    });

    var handoffsAviso = handoffs.length ? {vazio: false, texto: '', cor: u.C.mut}
      : (u.pronta(estado.handoffs) ? {vazio: true, texto: 'nenhum handoff pendente', cor: u.C.off} : avisoHandoffs);

    // --- contagem -----------------------------------------------------------
    // Sai da própria lista do daemon, descontando o que foi reivindicado aqui
    // e o refetch ainda não trouxe: o número bate com os cartões na tela. Sem a
    // lista, cai no contador do daemon; sem nenhum dos dois, traço -- nunca 0.
    var pendingCount = TRACO;
    if (u.pronta(estado.handoffs)) {
      pendingCount = listaHandoffs.filter(function (hf) {
        return hf.status === 'pending' && !foiReivindicado(reivindicados, hf.id);
      }).length;
    } else if (contadores && contadores.handoffs_pending !== null && contadores.handoffs_pending !== undefined) {
      pendingCount = contadores.handoffs_pending;
    }

    return {
      sessions: sessions,
      sessionsAviso: sessionsAviso,
      sessFilters: sessFilters,
      sessionsCabecalho: listaSessoes.length
        ? 'HISTÓRICO · ' + visiveis.length + (visiveis.length === 1 ? ' SESSÃO' : ' SESSÕES')
        : 'HISTÓRICO',
      handoffs: handoffs,
      handoffsAviso: handoffsAviso,
      pendingCount: pendingCount
    };
  }

  window.LeaPaineis.sessoes = sessoes;
})();
