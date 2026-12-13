// Mapeador da tela 08 CANAIS & AGENTES: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio (o `agora` entra
// por parâmetro). Contrato em docs/painel.md, camada 3.
//
// Duas listas, duas fontes:
//  - `matrix`: os agentes de código e a saúde de cada peça da integração
//    (hooks e MCP). O daemon define a matriz assim em lea/harnesses/base.py:
//    "como a matriz da tela CANAIS mostra".
//  - `platforms`: os canais de mensagem (Telegram, Discord) e as rotas que cada
//    um alcança, com os nomes dos projetos.
//
// A regra que manda aqui: nenhum valor é inventado. Fatia que não chegou mostra
// o estado dela (carregando, vazio, erro). Célula que o daemon não informa é
// traço, nunca um indicador de ligado. Erro e desligado são coisas diferentes:
// um é não saber, o outro é saber que está fora.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var TRACO = '—';

  // Glifos da legenda do template (tela 07). A legenda tem três estados;
  // "desconhecido" é traço e nunca ganha cor de ligado.
  function marca(situacao, u) {
    switch (situacao) {
      case 'ligado': return {g: '●', color: u.C.grn, ts: '0 0 6px ' + u.C.grn, note: ''};
      case 'erro': return {g: '◐', color: u.C.yel, ts: '0 0 6px ' + u.C.yel, note: ''};
      case 'desligado': return {g: '○', color: '#4c6073', ts: 'none', note: ''};
      default: return {g: TRACO, color: u.C.mut, ts: 'none', note: ''};
    }
  }

  // Saúde de uma peça, como o daemon a informa (ok|error|missing). Qualquer
  // outro valor, ou ausência, é desconhecido.
  function saude(valor) {
    switch (valor) {
      case 'ok': return 'ligado';
      case 'error': return 'erro';
      case 'missing': return 'desligado';
      default: return 'desconhecido';
    }
  }

  // Última vez que cada harness apareceu no feed de eventos. Se a fatia de
  // eventos não chegou, é traço: não se sabe, e não se deduz "sem sinal".
  function ultimoSinal(estado, u, agora) {
    var eventos = u.dados(estado.eventos, null);
    return function (id) {
      if (!eventos || !id) return TRACO;
      var mais = null;
      eventos.forEach(function (ev) {
        if (ev.harness !== id) return;
        var d = u.data(ev.at);
        if (d && (!mais || d > mais)) mais = d;
      });
      return mais ? u.rel(mais, agora) : TRACO;
    };
  }

  // Uma linha da tabela de agentes. O daemon dá UM estado para o conjunto de
  // hooks (ok = os seis eventos do LEA instalados). Os quatro eventos da tabela
  // recebem esse estado; só "ok" autoriza ligado em cada um. Estado "error"
  // significa que a peça está parcial ou apontando para outro lugar, e o daemon
  // não diz qual evento: por isso o erro vale para as quatro colunas.
  function linhaDoAgente(hr, u, ultimo) {
    var estilo = hr.id ? u.harness(hr.id) : u.h(null);
    var hooks = saude(hr.hooks);
    var celulas = [hooks, hooks, hooks, hooks, saude(hr.mcp), 'desconhecido', 'desconhecido'];
    return Object.assign(estilo, {
      name: hr.name || hr.id || 'desconhecido',
      ver: hr.versao || TRACO,
      cells: celulas.map(function (s) { return marca(s, u); }),
      last: ultimo(hr.id)
    });
  }

  // Rótulo e cor de um canal, pelo status que o daemon guarda na tabela
  // `channels`: configured | connecting | connected | error | disconnected.
  // Só "connected" é ligado. "configured" é salvo mas ainda não conectou.
  function estadoDoCanal(status, u) {
    switch (status) {
      case 'connected': return {sLabel: 'ONLINE', sColor: u.ST.ONLINE};
      case 'connecting': return {sLabel: 'INICIANDO', sColor: u.ST.INICIANDO};
      case 'configured': return {sLabel: 'CONFIGURADO', sColor: u.C.mut};
      case 'error': return {sLabel: 'ERRO', sColor: u.ST.ERRO};
      case 'disconnected': return {sLabel: 'DESLIGADO', sColor: u.C.off};
      default:
        return status
          ? {sLabel: String(status).toUpperCase(), sColor: u.C.mut}
          : {sLabel: 'SEMDADO', sColor: u.C.off};
    }
  }

  // A linha de nota do cartão. Erro mostra a mensagem que o daemon guardou.
  function notaDoCanal(c, u, agora) {
    switch (c.status) {
      case 'connected':
        return {texto: c.connected_at ? 'conectado ' + u.rel(c.connected_at, agora) : 'conectado', cor: '#8a99ab'};
      case 'connecting':
        return {texto: 'conectando…', cor: '#8a99ab'};
      case 'configured':
        return {texto: 'configurado; ainda não conectou', cor: u.C.mut};
      case 'error':
        return {texto: c.last_error ? corta(c.last_error, 120) : 'erro sem mensagem do daemon', cor: u.C.yel};
      case 'disconnected':
        return {texto: 'desligado', cor: u.C.off};
      default:
        return {texto: c.status ? 'estado desconhecido: ' + c.status : 'sem estado', cor: u.C.mut};
    }
  }

  // Quais projetos o canal alcança. Rota para projeto que não está na fatia
  // de projetos aparece pelo id, não some e não ganha nome inventado.
  function alcanceDoCanal(c, projetosPorId) {
    var rotas = Array.isArray(c.rotas) ? c.rotas : [];
    if (!rotas.length) return {routes: 'nenhuma rota', nomes: []};
    var nomes = [];
    rotas.forEach(function (r) {
      var nome = r.project_id === null || r.project_id === undefined
        ? 'sem projeto'
        : (projetosPorId[r.project_id] || 'projeto #' + r.project_id);
      if (nomes.indexOf(nome) < 0) nomes.push(nome);
    });
    var n = rotas.length;
    return {
      routes: n + (n === 1 ? ' rota' : ' rotas') + ' · ' + corta(nomes.join(', '), 60),
      nomes: nomes
    };
  }

  // Um cartão de canal. Canal sem tipo reconhecido continua na tela, com nome
  // neutro. Sem tipo nenhum, não cai em "INTERNO" (que é o rótulo do u.canal
  // para ausência, e aqui seria inventar).
  function cartaoDoCanal(c, projetosPorId, u, agora) {
    var sinal = c.kind ? u.canal(c.kind) : {channel: 'DESCONHECIDO', chColor: u.C.mut};
    var situacao = estadoDoCanal(c.status, u);
    var nota = notaDoCanal(c, u, agora);
    var alcance = alcanceDoCanal(c, projetosPorId);
    return Object.assign({}, situacao, {
      name: sinal.channel,
      chColor: sinal.chColor,
      // Campos que o daemon não tem. O @ do bot e a latência não são guardados,
      // e a contagem de mensagens só existe na tabela channel_inbox, que nenhuma
      // rota expõe ainda.
      handle: TRACO,
      msgs: TRACO,
      lat: TRACO,
      display: c.display || TRACO,
      routes: alcance.routes,
      projetos: alcance.nomes,
      note: nota.texto,
      noteColor: nota.cor,
      btn: 'CONFIGURAR',
      btnColor: u.C.cyan,
      border: c.status === 'error' ? u.C.yel : '#475c70'
    });
  }

  // Aviso de uma lista. Fatia que não chegou diz o estado dela; fatia que
  // chegou sem linhas diz que não há nada, com o texto próprio da lista.
  function avisoDeLista(fatia, assunto, linhas, u, textoVazio) {
    if (!u.pronta(fatia)) return u.aviso(fatia, assunto);
    if (!linhas.length) return {vazio: true, texto: textoVazio, cor: u.C.off};
    return {vazio: false, texto: '', cor: u.C.mut};
  }

  function canais(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();

    var harnesses = u.dados(estado.harnesses, []) || [];
    var listaCanais = u.dados(estado.canais, []) || [];
    var projetos = u.dados(estado.projetos, []) || [];

    var projetosPorId = {};
    projetos.forEach(function (p) { projetosPorId[p.id] = p.slug || p.name || p.path; });

    var ultimo = ultimoSinal(estado, u, agora);
    var matrix = harnesses.map(function (hr) { return linhaDoAgente(hr, u, ultimo); });
    var platforms = listaCanais.map(function (c) { return cartaoDoCanal(c, projetosPorId, u, agora); });

    return {
      matrix: matrix,
      matrixAviso: avisoDeLista(estado.harnesses, 'harnesses', matrix, u, 'nenhum harness conhecido'),
      platforms: platforms,
      platformsAviso: avisoDeLista(estado.canais, 'canais', platforms, u, 'nenhum canal configurado')
    };
  }

  function corta(t, n) {
    t = String(t).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  window.LeaPaineis.canais = canais;
})();
