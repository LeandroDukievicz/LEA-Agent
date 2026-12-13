// Mapeador da tela 01 OVERVIEW: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio (o `agora` entra
// por parâmetro). É o que permite testar a tela inteira no node, sem navegador
// e sem daemon -- e é o contrato de docs/painel.md, camada 3.
//
// A regra que manda aqui: nenhum valor é inventado. Fatia que não chegou vira
// traço e o aviso explica por quê. O protótipo que esta tela substitui mostrava
// "4/6 harnesses", "1.284 páginas" e "R$ 18,42" sem ter falado com o daemon uma
// única vez.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var SEM_CONTEXTO = '▯▯▯▯▯▯▯▯▯▯  —';

  // Texto de uma linha do feed. O payload de cada tipo de evento tem forma
  // própria; aqui está o único lugar que sabe disso.
  function textoDoEvento(ev, u) {
    var p = ev.payload || {};
    switch (String(ev.type || '')) {
      case 'prompt':
        return aspas(p.text || p.prompt || p.instruction);
      case 'tool_call':
      case 'tool_result':
        return [p.tool, comando(p)].filter(Boolean).join(' ') || 'ferramenta';
      case 'message':
        return p.text || p.message || 'mensagem';
      case 'skill':
        return p.name ? 'skill "' + p.name + '"' + (p.version ? ' ' + p.version : '') : 'skill';
      case 'memory':
        return p.slug || p.page || p.path || 'memória';
      case 'cron':
        return p.instruction || p.instruction_nl || p.name || 'cron';
      case 'alert':
        return alerta(p);
      case 'session_start':
        return 'sessão iniciada' + (ev.harness ? ' · ' + ev.harness : '');
      case 'session_end':
        return 'sessão encerrada' + (p.handoff_id ? ' · handoff ' + p.handoff_id : '');
      default:
        return p.text || String(ev.type || '');
    }
  }

  function aspas(t) { return t ? '"' + corta(t, 120) + '"' : 'prompt'; }

  function comando(p) {
    var c = p.command || (p.input && (p.input.command || p.input.file_path)) || p.file_path;
    if (!c && p.input && p.input.argv) c = [].concat(p.input.argv).join(' ');
    return c ? corta(String(c), 120) : '';
  }

  // Liberação de comando protegido em sessão autônoma: o motivo pelo qual o
  // portão deixou passar é a informação que importa na linha.
  function alerta(p) {
    if (p.event === 'protected_allowed') {
      return 'liberado em sessão autônoma: ' + corta(String(p.command || p.pattern || ''), 90);
    }
    return p.text || p.message || p.event || 'alerta';
  }

  function corta(t, n) {
    t = String(t).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  function milhar(n) {
    if (n === null || n === undefined || isNaN(Number(n))) return '—';
    return Number(n).toLocaleString('pt-BR');
  }

  function overview(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();

    var harnesses = u.dados(estado.harnesses, []) || [];
    var sessoes = u.dados(estado.sessoes, []) || [];
    var projetos = u.dados(estado.projetos, []) || [];
    var eventos = u.dados(estado.eventos, []) || [];
    var contadores = u.dados(estado.contadores, null);
    var paginas = u.dados(estado.paginas, null);
    var custo = u.dados(estado.custo, null);
    var handoffs = u.dados(estado.handoffs, []) || [];
    var automacoes = u.dados(estado.automacoes, []) || [];

    var nomeDoProjeto = {};
    projetos.forEach(function (p) { nomeDoProjeto[p.id] = p.slug || p.name || p.path; });

    var viva = {};
    sessoes.forEach(function (s) {
      if (s.status === 'active' || s.status === 'starting') {
        var atual = viva[s.harness];
        if (!atual || String(s.started_at) > String(atual.started_at)) viva[s.harness] = s;
      }
    });

    // --- os quatro cartões de cima -----------------------------------------
    var total = harnesses.length;
    var online = harnesses.filter(function (hr) { return !!viva[hr.id]; }).length;
    var instalados = harnesses.filter(function (hr) { return hr.instalado; }).length;
    var ocioso = Math.max(0, instalados - online);
    var offline = Math.max(0, total - instalados);
    var avisoHarness = u.aviso(estado.harnesses, 'harnesses');

    var hoje = diaLocal(agora);

    var stats = [
      {
        label: 'AGENTES ONLINE', id: '0x01', destino: 'projetos',
        value: avisoHarness.vazio ? '—' : online + '/' + total,
        unit: avisoHarness.vazio ? '' : 'harnesses',
        color: u.C.grn, glow: 'rgba(57,255,136,.4)',
        bar: avisoHarness.vazio ? '' : u.bar(total ? online / total : 0, 6),
        sub: avisoHarness.vazio ? avisoHarness.texto : ocioso + ' ocioso · ' + offline + ' offline'
      },
      cartaoPaginas(estado, u, paginas, contadores),
      cartaoHandoffs(estado, u, contadores, handoffs, agora),
      cartaoCusto(estado, u, custo, hoje)
    ];

    // --- tabela de agentes conectados --------------------------------------
    var agents = harnesses.map(function (hr) {
      var s = viva[hr.id];
      var estilo = u.harness(hr.id);
      var tokens = s ? (Number(s.tokens_in || 0) + Number(s.tokens_out || 0)) : null;
      return Object.assign(estilo, u.st(s ? u.statusLabel(s.status) : (hr.instalado ? 'OCIOSO' : 'OFFLINE')), {
        name: hr.name || hr.id,
        host: s ? modo(s.mode) : (hr.instalado ? 'instalado' : 'não instalado'),
        session: s ? s.id : '—',
        project: s && nomeDoProjeto[s.project_id] ? nomeDoProjeto[s.project_id] : '—',
        // Uso de contexto não é medido pelo daemon; ver docs/painel.md.
        ctx: SEM_CONTEXTO,
        tokens: tokens === null ? '—' : u.num(tokens),
        sessao: s ? s.id : null
      });
    });

    // --- feed de atividade --------------------------------------------------
    var avisoEventos = u.aviso(estado.eventos, 'atividade');
    var feed = eventos.slice(0, 14).map(function (ev) {
      var estilo = u.harness(ev.harness);
      var tipo = u.tipoEvento(ev.type);
      return Object.assign(estilo, {
        ts: u.hora(ev.at),
        type: tipo,
        tColor: u.TYPE[tipo] || u.C.wht,
        text: textoDoEvento(ev, u),
        anim: ev.novo ? 'leaIn .4s ease-out' : 'none'
      });
    });

    // --- custo por harness, hoje -------------------------------------------
    var entradas = (custo && custo.entradas) || [];
    var porHarness = {};
    entradas.forEach(function (e) {
      if (e.day && e.day !== hoje) return;
      porHarness[e.harness] = (porHarness[e.harness] || 0) + Number(e.cost_brl || 0);
    });
    var maior = Object.keys(porHarness).reduce(function (m, k) { return Math.max(m, porHarness[k]); }, 0);
    var costs = Object.keys(porHarness).sort(function (a, b) { return porHarness[b] - porHarness[a]; })
      .map(function (k) {
        var estilo = u.harness(k);
        return Object.assign(estilo, {
          bar: u.bar(maior ? porHarness[k] / maior : 0, 16),
          value: u.brl(porHarness[k]),
          barColor: estilo.hColorSolid
        });
      });

    // --- próximas cron ------------------------------------------------------
    var cronNext = automacoes
      .filter(function (c) { return c.status === 'active' && c.next_run_at; })
      .sort(function (a, b) { return String(a.next_run_at) < String(b.next_run_at) ? -1 : 1; })
      .slice(0, 4)
      .map(function (c) {
        return Object.assign(u.canal(c.channel), {
          time: u.hora(c.next_run_at).slice(0, 5),
          'in': u.falta(c.next_run_at, agora),
          title: corta(c.name || c.instruction_nl || '(sem descrição)', 80)
        });
      });

    return {
      stats: stats,
      agents: agents,
      // Cada lista leva o aviso da própria fatia. Seção vazia sem explicação é
      // indistinguível de seção quebrada -- e foi assim que o protótipo passou
      // meses parecendo funcionar.
      agentsAviso: u.aviso(estado.harnesses, 'harnesses'),
      feed: feed,
      feedAviso: avisoEventos,
      costs: costs,
      costsAviso: costs.length ? {vazio: false, texto: '', cor: u.C.mut}
        : (u.pronta(estado.custo) ? {vazio: true, texto: 'nenhum gasto hoje', cor: u.C.off} : u.aviso(estado.custo, 'custo')),
      cronNext: cronNext,
      cronAviso: cronNext.length ? {vazio: false, texto: '', cor: u.C.mut}
        : (u.pronta(estado.automacoes) ? {vazio: true, texto: 'nenhuma cron agendada', cor: u.C.off} : u.aviso(estado.automacoes, 'automações')),
      // Rodapés que o template trazia escritos à mão.
      harnessCount: total ? total + ' harnesses' : '—',
      orcamentoUsado: custo ? u.brl(custo.hoje_brl) : '—',
      orcamentoTotal: custo && custo.orcamento_brl ? u.brl(custo.orcamento_brl) : '—',
      hostLabel: rotuloDeHost(estado, u)
    };
  }

  function cartaoPaginas(estado, u, paginas, contadores) {
    var av = u.aviso(estado.paginas, 'páginas');
    var tiers = (paginas && paginas.por_tier) || {};
    var total = paginas ? paginas.total : (contadores ? contadores.pages : null);
    var quente = tiers.hot !== undefined ? tiers.hot : (contadores ? contadores.pages_hot : null);
    var morna = tiers.warm !== undefined ? tiers.warm : (contadores ? contadores.pages_warm : null);
    return {
      label: 'PÁGINAS DE MEMÓRIA', id: '0x02', destino: 'memoria',
      value: total === null || total === undefined ? '—' : milhar(total),
      unit: total === null || total === undefined ? '' : 'páginas',
      color: u.C.cyan, glow: 'rgba(0,240,255,.45)',
      bar: total ? u.bar(quente ? quente / total : 0, 6) : '',
      sub: total ? (quente || 0) + ' hot · ' + (morna || 0) + ' warm' : av.texto
    };
  }

  function cartaoHandoffs(estado, u, contadores, handoffs, agora) {
    var av = u.aviso(estado.contadores, 'contadores');
    var n = contadores ? contadores.handoffs_pending : null;
    var pendentes = handoffs.filter(function (hf) { return hf.status === 'pending'; })
      .map(function (hf) { return hf.created_at; }).filter(Boolean).sort();
    return {
      label: 'HANDOFFS PENDENTES', id: '0x03', destino: 'sessoes',
      value: n === null || n === undefined ? '—' : String(n),
      unit: n === null || n === undefined ? '' : 'aguardando',
      color: u.C.mag, glow: 'rgba(255,43,214,.45)',
      bar: n ? u.bar(Math.min(1, n / 6), 6) : '',
      sub: n === null || n === undefined ? av.texto
        : (pendentes.length ? 'mais antigo ' + u.rel(pendentes[0], agora) : 'nenhum em aberto')
    };
  }

  function cartaoCusto(estado, u, custo, hoje) {
    var av = u.aviso(estado.custo, 'custo');
    var tokens = null;
    if (custo && custo.entradas) {
      // Só o dia de hoje: o cartão se chama CUSTO HOJE e o valor em reais já é
      // de hoje. Somar a janela inteira de tokens ao lado dele faz o leitor
      // dividir um pelo outro e achar um preço por token que nunca existiu.
      tokens = custo.entradas.filter(function (e) { return !e.day || e.day === hoje; })
        .reduce(function (t, e) {
          return t + Number(e.tokens_in || 0) + Number(e.tokens_out || 0);
        }, 0);
    }
    var orcamento = custo && custo.orcamento_brl;
    return {
      label: 'CUSTO HOJE', id: '0x04', destino: 'canais',
      value: custo ? u.brl(custo.hoje_brl) : '—',
      unit: '',
      color: u.C.wht, glow: 'rgba(230,237,243,.2)',
      bar: custo && orcamento ? u.bar(Number(custo.hoje_brl || 0) / orcamento, 10) : '',
      sub: custo ? (tokens ? u.num(tokens) + ' tokens' : 'sem gasto registrado') : av.texto
    };
  }

  function modo(m) {
    return {interactive: 'interativo', autonomous: 'autônomo', handoff: 'handoff'}[m] || String(m || '—');
  }

  function rotuloDeHost(estado, u) {
    var srv = u.dados(estado.servidor, null);
    if (!srv) return 'lea';
    return 'lea@' + (srv.host || '127.0.0.1');
  }

  function diaLocal(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  window.LeaPaineis.overview = overview;
  window.LeaPaineis._overviewInterno = {textoDoEvento: textoDoEvento, corta: corta};
})();
