// Mapeador da tela 07 AUTOMAÇÕES: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio. O `agora` e a cron
// selecionada entram por `opcoes`; o mapeador não guarda estado, e as funções
// de clique (`pick`) o index.html anexa depois.
//
// Esta tela é a versão completa da lista "próximas cron" do Overview, e as duas
// concordam no que importa: mesmo título (`name` ou, na falta, `instruction_nl`),
// mesmo canal (`u.canal`), mesmo "em X" (`u.falta`). A diferença é de propósito:
// aqui a cron pausada aparece, marcada como pausada. Sumir com ela seria esconder
// do usuário uma tarefa que ele agendou e que não está rodando.
//
// O que o daemon NÃO tem e a tela, portanto, não mostra:
//   - última execução e status OK/ALERTA/ERRO por cron: vêm de `cron_runs`, que
//     só a rota /api/automations/{id}/runs devolve, e nenhuma fatia do contrato
//     a traz. Fica traço, e o log do detalhe diz que o histórico não está ligado.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  // A loja normaliza `next_run_at` para `next_run`; aceita os dois nomes porque
  // o dado cru do daemon (e o Overview) ainda usa o segundo.
  function proxima(c) {
    return c.next_run !== undefined && c.next_run !== null ? c.next_run : c.next_run_at;
  }

  function titulo(c) {
    return c.name || c.instruction_nl || '(sem descrição)';
  }

  // Ordem da tela: o que vai rodar primeiro no topo, ativa sem horário depois,
  // pausada por último. A rota ordena por `next_run_at` e o SQLite põe NULL
  // primeiro -- a pausada abriria a lista.
  function grupo(c) {
    if (c.status === 'paused') return 2;
    return proxima(c) ? 0 : 1;
  }

  function ordenar(lista) {
    return lista.map(function (c, i) { return {c: c, i: i}; })
      .sort(function (a, b) {
        var ga = grupo(a.c), gb = grupo(b.c);
        if (ga !== gb) return ga - gb;
        if (ga === 0) {
          var pa = String(proxima(a.c)), pb = String(proxima(b.c));
          if (pa !== pb) return pa < pb ? -1 : 1;
        }
        return a.i - b.i;
      })
      .map(function (x) { return x.c; });
  }

  function quando(c, u, agora) {
    // Pausada não roda: o `next_run_at` que sobrou no banco seria uma promessa falsa.
    if (c.status === 'paused' || !proxima(c)) return '—';
    var h = u.hora(proxima(c));
    if (h === '—') return '—';
    return h.slice(0, 5) + ' · ' + u.falta(proxima(c), agora);
  }

  function linha(c, u, agora, selecionada) {
    var pausada = c.status === 'paused';
    var ativa = selecionada !== null && selecionada !== undefined && String(c.id) === String(selecionada);
    var estilo = u.st(pausada ? 'PAUSADA' : (c.status === 'active' ? 'ATIVA' : 'SEMDADO'));
    return Object.assign(u.canal(c.channel), estilo, {
      id: c.id,
      text: titulo(c),
      cron: c.schedule || '—',
      next: quando(c, u, agora),
      // Resultado da última execução: não há fatia para isso (ver cabeçalho).
      last: '—',
      textColor: pausada ? u.C.mut : u.C.wht,
      bg: ativa ? 'rgba(0,240,255,.05)' : 'transparent',
      bc: ativa ? u.C.cyan : 'transparent',
      selecionada: ativa
    });
  }

  function automacoes(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();
    var sel = opcoes.selecionada;

    var lista = u.dados(estado.automacoes, []) || [];
    var ordenadas = ordenar(lista);
    var crons = ordenadas.map(function (c) { return linha(c, u, agora, sel); });

    var av = u.aviso(estado.automacoes, 'automações');
    // Só vira "nenhuma tarefa" quando a fatia chegou mesmo. Erro e carregando
    // continuam com o aviso deles -- lista vazia por erro não é lista vazia.
    var cronsAviso = crons.length ? {vazio: false, texto: '', cor: u.C.mut}
      : (u.pronta(estado.automacoes) ? {vazio: true, texto: 'nenhuma tarefa agendada', cor: u.C.off} : av);

    var pausadas = lista.filter(function (c) { return c.status === 'paused'; }).length;
    var resumo = av.vazio && !lista.length ? '—'
      : lista.length + (lista.length === 1 ? ' tarefa' : ' tarefas') +
        (pausadas ? ' · ' + pausadas + (pausadas === 1 ? ' pausada' : ' pausadas') : '');

    return {
      crons: crons,
      cronsAviso: cronsAviso,
      resumo: resumo,
      selCron: detalhe(estado, u, lista, sel, agora)
    };
  }

  function detalhe(estado, u, lista, sel, agora) {
    var vazio = {
      id: '—', lastFull: '—', texto: '', cron: '—', timezone: '—', backend: '—',
      projeto: '—', next: '—', log: []
    };
    if (sel === null || sel === undefined) {
      return Object.assign(vazio, {
        logAviso: {vazio: true, texto: 'selecione uma tarefa', cor: u.C.off}
      });
    }
    var c = lista.filter(function (x) { return String(x.id) === String(sel); })[0];
    if (!c) {
      // Fatia ainda não chegou é uma coisa; a cron ter sido apagada é outra.
      var motivo = u.pronta(estado.automacoes)
        ? {vazio: true, texto: 'a tarefa selecionada não existe mais', cor: u.C.yel}
        : u.aviso(estado.automacoes, 'automações');
      return Object.assign(vazio, {logAviso: motivo});
    }
    return {
      id: String(c.id),
      lastFull: '—',
      texto: c.instruction_nl || titulo(c),
      cron: c.schedule || '—',
      timezone: c.timezone || '—',
      backend: c.backend || '—',
      projeto: c.project_slug || '—',
      next: quando(c, u, agora),
      // Sem fatia de histórico no contrato: não há log a mostrar, e inventar
      // linhas de execução seria exatamente o que o protótipo fazia.
      log: [],
      logAviso: {vazio: true, texto: 'histórico de execuções não disponível', cor: u.C.off}
    };
  }

  window.LeaPaineis.automacoes = automacoes;
})();
