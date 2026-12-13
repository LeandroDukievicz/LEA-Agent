// Mapeador da tela 03 CONSOLE: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio. O estado de
// interface que não vem do daemon (qual sessão está aberta, o rascunho, se o
// seletor de modelo está aberto) entra por `opcoes`; os manipuladores
// (onInput, onKey, toggleModel, pick, toggle) continuam no index.html.
//
// A regra que manda aqui: nenhum valor é inventado. O protótipo mostrava uma
// conversa escrita à mão, três páginas de memória que nunca foram injetadas e
// preços por mil tokens que ninguém mediu. Aqui, o que o daemon não sabe vira
// traço, e a tela diz por quê.
//
// Formas reais de payload (conferidas no banco, não imaginadas) -- o mesmo tipo
// de evento chega com chaves diferentes conforme quem o gerou:
//   * hook do Claude Code: {hook, tool_name, tool_input, tool_response,
//     tool_use_id, duration_ms}; PreToolUse e PostToolUse são DOIS eventos
//     `tool_call` da mesma chamada, ligados por tool_use_id;
//   * lea-agent: tool_call {name, input} seguido de tool_result {name, result,
//     is_error}, sem id para ligar os dois;
//   * `Stop` vira `message` e traz o texto em `last_assistant_message`, quando
//     traz; o lea-agent grava `text`;
//   * o prompt inicial não chega como `prompt`: está em `task` do session_start.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var LIMITE_SAIDA = 4000;

  function corta(t, n) {
    t = String(t).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  function primeiro() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (v !== null && v !== undefined && v !== '') return v;
    }
    return '';
  }

  // --- ferramentas --------------------------------------------------------

  function nomeDaFerramenta(p) {
    return String(primeiro(p.tool_name, p.tool, p.name) || 'ferramenta');
  }

  // Uma linha com o que a ferramenta recebeu: o comando, o arquivo ou, na falta
  // de ambos, os valores simples da entrada. Nunca o objeto inteiro em JSON.
  function argumentos(p) {
    var ent = p.tool_input || p.input || {};
    if (typeof ent === 'string') return corta(ent, 160);
    var c = primeiro(ent.command, ent.file_path, ent.path, ent.pattern, ent.query, ent.url,
      p.command, p.file_path);
    if (!c && ent.argv) c = [].concat(ent.argv).join(' ');
    if (!c) {
      c = Object.keys(ent).map(function (k) { return ent[k]; })
        .filter(function (v) { return typeof v === 'string' || typeof v === 'number'; })
        .join(' ');
    }
    return c ? corta(c, 160) : '';
  }

  // Saída para o bloco recolhível. Preserva quebras de linha (é um <pre>).
  function saida(p) {
    var r = p.tool_response !== undefined ? p.tool_response : p.result;
    if (r === null || r === undefined || r === '') return '';
    var t;
    if (typeof r === 'string') t = r;
    else if (Array.isArray(r)) t = r.map(function (b) { return b && b.text ? b.text : ''; }).join('\n');
    else {
      t = [r.stdout, r.stderr, r.output, r.error, r.text, typeof r.content === 'string' ? r.content : '']
        .filter(function (x) { return typeof x === 'string' && x; }).join('\n');
    }
    t = String(t).trim();
    return t.length > LIMITE_SAIDA ? t.slice(0, LIMITE_SAIDA) + '\n…' : t;
  }

  function deuErro(p) {
    var r = p.tool_response;
    return p.is_error === true || !!(r && typeof r === 'object' && (r.is_error === true || r.error));
  }

  // Junta Pre/Post (por tool_use_id) e call/result sem id (por nome, na ordem)
  // numa única etapa de ferramenta. Chamada que nunca recebeu resposta fica
  // como "sem resultado": não vira "ok" por otimismo.
  function etapasDeFerramenta(eventos, u, expandidos) {
    var porId = {};
    var abertasPorNome = {};
    var etapas = [];

    function nova(ev) {
      var e = {ev: ev, p: ev.payload || {}, posicao: etapas.length, resposta: null};
      etapas.push(e);
      return e;
    }

    eventos.forEach(function (ev) {
      var p = ev.payload || {};
      var id = p.tool_use_id;
      var nome = nomeDaFerramenta(p);
      var e;
      if (ev.type === 'tool_call') {
        if (id && porId[id]) { porId[id].resposta = ev; return; }
        e = nova(ev);
        if (id) porId[id] = e;
        else (abertasPorNome[nome] = abertasPorNome[nome] || []).push(e);
        // Post sem Pre: a própria chamada já é a resposta.
        if (p.hook === 'PostToolUse' || p.tool_response !== undefined) e.resposta = ev;
      } else {
        var fila = abertasPorNome[nome];
        e = fila && fila.length ? fila.shift() : nova(ev);
        e.resposta = ev;
      }
    });

    return etapas.map(function (e) {
      var base = e.p;
      var resp = e.resposta ? (e.resposta.payload || {}) : null;
      var tem = !!resp;
      var erro = tem && deuErro(resp);
      var dur = tem && resp.duration_ms !== undefined && resp.duration_ms !== null ? resp.duration_ms : null;
      var id = 'ev' + e.ev.id;
      var aberto = !!(expandidos && expandidos[id]);
      return {
        isTool: true,
        id: id,
        ts: u.hora(e.ev.at),
        tool: nomeDaFerramenta(base),
        args: argumentos(base) || '—',
        result: !tem ? 'sem resultado' : (erro ? 'erro' : 'ok'),
        sColor: !tem ? u.C.off : (erro ? u.C.yel : u.C.grn),
        ms: dur === null ? '—' : dur + 'ms',
        output: (tem && saida(resp)) || '—',
        expanded: aberto,
        chev: aberto ? '▾' : '▸'
      };
    });
  }

  // --- demais tipos --------------------------------------------------------

  function sys(ev, u, texto, cor, marca) {
    return {isSys: true, id: 'ev' + ev.id, ts: u.hora(ev.at), mark: marca || '›', color: cor || '#c4d0dc', text: texto};
  }

  function textoDoPrompt(p) {
    return String(primeiro(p.text, p.prompt, p.task, p.instruction));
  }

  function alerta(p) {
    if (p.event === 'protected_allowed') {
      return 'liberado em sessão autônoma: ' + corta(String(primeiro(p.command, p.pattern)), 120);
    }
    return String(primeiro(p.text, p.message, p.event) || 'alerta');
  }

  // Um evento que não é de ferramenta vira zero, uma ou duas mensagens.
  function mensagensDoEvento(ev, u) {
    var p = ev.payload || {};
    var id = 'ev' + ev.id;
    var ts = u.hora(ev.at);
    switch (String(ev.type)) {
      case 'prompt':
        return [{isUser: true, id: id, ts: ts, text: textoDoPrompt(p) || '(prompt sem texto)'}];
      case 'session_start':
        // O prompt que abriu a sessão é a tarefa; sem tarefa, só o marco.
        return p.task
          ? [{isUser: true, id: id, ts: ts, text: String(p.task)}]
          : [sys(ev, u, 'sessão iniciada' + (ev.harness ? ' · ' + ev.harness : ''), u.C.cyan)];
      case 'message': {
        var t = String(primeiro(p.text, p.message, p.last_assistant_message));
        // `Stop` sem texto: o turno acabou e o harness não disse o quê.
        return t ? [{isAgent: true, id: id, ts: ts, streaming: false, text: t}]
          : [sys(ev, u, 'turno encerrado', u.C.mut)];
      }
      case 'session_end': {
        var saidas = [];
        if (p.last_assistant_message) {
          saidas.push({isAgent: true, id: id + 'm', ts: ts, streaming: false, text: String(p.last_assistant_message)});
        }
        saidas.push(sys(ev, u, 'sessão encerrada' + (p.handoff_id ? ' · handoff ' + p.handoff_id : ''), u.C.grn, '✓'));
        return saidas;
      }
      case 'skill':
        return [sys(ev, u, p.name ? 'skill "' + p.name + '"' + (p.version ? ' ' + p.version : '') : 'skill', u.C.mag)];
      case 'memory':
        return [sys(ev, u, p.hook === 'PreCompact' ? 'contexto compactado'
          : String(primeiro(p.slug, p.page, p.path) || 'memória'), u.C.cyan)];
      case 'cron':
        return [sys(ev, u, 'cron: ' + corta(String(primeiro(p.instruction, p.instruction_nl, p.name) || '—'), 160), u.C.vio)];
      case 'alert':
        return [sys(ev, u, alerta(p), u.C.yel, '!')];
      default:
        return [sys(ev, u, String(primeiro(p.text) || ev.type || 'evento'), u.C.mut)];
    }
  }

  // Transcrição em ordem cronológica. O feed global vem do mais novo para o
  // mais velho; a conversa se lê do começo.
  function transcricao(eventos, u, expandidos) {
    var vistos = {};
    var ordenados = eventos.filter(function (ev) {
      if (ev.id === undefined || ev.id === null) return true;
      if (vistos[ev.id]) return false;      // /ws e carga inicial podem trazer o mesmo
      vistos[ev.id] = true;
      return true;
    }).sort(function (a, b) {
      var ta = String(a.at), tb = String(b.at);
      return ta < tb ? -1 : ta > tb ? 1 : (Number(a.id) || 0) - (Number(b.id) || 0);
    });

    var ferramentas = ordenados.filter(function (ev) { return ev.type === 'tool_call' || ev.type === 'tool_result'; });
    var etapas = etapasDeFerramenta(ferramentas, u, expandidos);
    // A etapa ocupa o lugar do primeiro evento dela.
    var usados = {};
    var porPrimeiro = {};
    etapas.forEach(function (e) { porPrimeiro[e.id] = e; });

    var saida = [];
    ordenados.forEach(function (ev) {
      if (ev.type === 'tool_call' || ev.type === 'tool_result') {
        var e = porPrimeiro['ev' + ev.id];
        if (e && !usados[e.id]) { usados[e.id] = true; saida.push(e); }
        return;
      }
      mensagensDoEvento(ev, u).forEach(function (m) { saida.push(m); });
    });
    return saida;
  }

  // --- sessão, modelos, memória -------------------------------------------

  function cabecalho(estado, u, id) {
    var sessoes = u.dados(estado.sessoes, []) || [];
    var projetos = u.dados(estado.projetos, []) || [];
    var s = null;
    sessoes.forEach(function (x) { if (x.id === id) s = x; });
    if (!id) {
      return Object.assign(u.h(null), u.st('SEMDADO'), {
        hCode: '—', title: 'nenhuma sessão', id: '—', proj: '—', isLive: false, sessao: null
      });
    }
    if (!s) {
      // Sessão pedida que não está na fatia: ou a fatia ainda não chegou, ou a
      // sessão não existe. Em nenhum dos dois casos dá para inventar o resto.
      var av = u.aviso(estado.sessoes, 'sessões');
      return Object.assign(u.h(null), u.st('SEMDADO'), {
        hCode: '—', title: id, id: id, proj: '—', isLive: false, sessao: null,
        aviso: av.vazio ? av.texto : 'sessão não encontrada'
      });
    }
    var proj = null;
    projetos.forEach(function (x) { if (x.id === s.project_id) proj = x; });
    var linha = String(s.task || '').split('\n').filter(function (l) { return l.trim(); })[0];
    return Object.assign(u.harness(s.harness), u.st(u.statusLabel(s.status)), {
      title: linha ? corta(linha, 60) : s.id,
      id: s.id,
      proj: proj ? (proj.slug || proj.name || proj.path) : '—',
      isLive: s.status === 'active' || s.status === 'starting',
      sessao: s
    });
  }

  // Modelos que o daemon já viu numa sessão (o hook SessionStart informa o
  // modelo). Não existe rota de modelos nem de preços: `meta` é traço, e
  // continuará sendo até existir. Escrever aqui "R$ 0,018/1k" repetiria o
  // protótipo, que tinha preço de modelo que o daemon nem usa.
  function modelosConhecidos(eventos) {
    var nomes = [];
    eventos.forEach(function (ev) {
      var m = ev.payload && ev.payload.model;
      if (typeof m === 'string' && m && nomes.indexOf(m) === -1) nomes.push(m);
    });
    return nomes;
  }

  function modeloDaSessao(eventos) {
    var achado = '';
    eventos.forEach(function (ev) {
      var m = ev.payload && ev.payload.model;
      if (ev.type === 'session_start' && typeof m === 'string' && m && !achado) achado = m;
    });
    return achado;
  }

  // Fatia ausente, carregando ou com erro: não há o que filtrar. Fatia `vazio`
  // ou `pronto` já respondeu, e a ausência de eventos da sessão é resposta.
  function naoChegou(fatia) {
    return !fatia || fatia.estado === 'carregando' || fatia.estado === 'erro';
  }

  function console_(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var id = opcoes.sessao || null;

    var todos = u.dados(estado.eventos, []) || [];
    var daSessao = id ? todos.filter(function (ev) { return ev.session_id === id; }) : [];

    var th = cabecalho(estado, u, id);

    // --- aviso da conversa: quatro casos que a tela tem que distinguir ------
    var avEventos = u.aviso(estado.eventos, 'conversa');
    var aviso;
    if (!id) aviso = {vazio: true, texto: 'nenhuma sessão escolhida', cor: u.C.off, motivo: 'sem-sessao'};
    else if (naoChegou(estado.eventos)) aviso = Object.assign({motivo: 'fatia'}, avEventos);
    else if (!daSessao.length) aviso = {vazio: true, texto: 'sessão sem eventos', cor: u.C.off, motivo: 'sem-eventos'};
    else aviso = {vazio: false, texto: '', cor: u.C.mut, motivo: ''};

    var messages = aviso.vazio ? [] : transcricao(daSessao, u, opcoes.expandidos);

    // --- memória injetada ---------------------------------------------------
    // O daemon só registra, no session_start, o resumo ("2 página(s) · 2034
    // tokens"), não quais páginas. Mostrar slug seria inventar.
    var resumo = '';
    daSessao.forEach(function (ev) {
      var passos = ev.payload && ev.payload.steps;
      if (ev.type === 'session_start' && Array.isArray(passos)) {
        passos.forEach(function (st) { if (st && st.label === 'memória' && st.detail) resumo = String(st.detail); });
      }
    });
    var injectedAviso = !id ? {vazio: true, texto: '—', cor: u.C.off}
      : resumo ? {vazio: false, texto: resumo, cor: u.C.mag}
      : (u.pronta(estado.eventos) ? {vazio: true, texto: 'sem registro de memória injetada', cor: u.C.off}
        : u.aviso(estado.eventos, 'memória injetada'));

    // --- seletor de modelo --------------------------------------------------
    var nomes = modelosConhecidos(todos);
    var atual = opcoes.modelo || modeloDaSessao(daSessao) || '';
    if (atual && nomes.indexOf(atual) === -1) nomes.unshift(atual);
    var models = nomes.map(function (n) {
      return {name: n, meta: '—', bg: n === atual ? 'rgba(0,240,255,.16)' : 'transparent', atual: n === atual};
    });

    return {
      th: th,
      messages: messages,
      messagesAviso: aviso,
      injected: [],
      injectedAviso: injectedAviso,
      models: models,
      modelsAviso: models.length ? {vazio: false, texto: '', cor: u.C.mut}
        : {vazio: true, texto: 'nenhum modelo conhecido pelo daemon', cor: u.C.off},
      model: atual || '—',
      modelOpen: !!opcoes.modeloAberto,
      input: opcoes.rascunho || ''
    };
  }

  window.LeaPaineis.console = console_;
})();
