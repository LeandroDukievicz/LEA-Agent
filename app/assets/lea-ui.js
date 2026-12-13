// Paleta, estilos por harness e formatadores — compartilhados entre o
// index.html e os mapeadores de tela em assets/paineis/.
//
// Vive em arquivo próprio porque as duas pontas precisam dos mesmos valores.
// Paleta duplicada é como a cor de um estado começa a divergir entre telas:
// "ATIVA" verde no Overview e cinza no Histórico, sem ninguém ter mudado nada.
(function () {
  'use strict';

  var C = {
    cyan: '#00f0ff', mag: '#ff2bd6', yel: '#f5ff3b', grn: '#39ff88',
    vio: '#9b8cff', wht: '#e6edf3', mut: '#7e8c9b', off: '#677b8e'
  };

  // Estilo visual de cada harness. `hCode` é o rótulo de duas letras que as
  // tabelas mostram; o resto é cor de texto, fundo e borda do crachá.
  var HS = {
    CC: {hCode:'CC', hColor:C.mag,  hBg:'transparent', hBorder:C.mag,  hColorSolid:C.mag,  name:'claude-code'},
    CX: {hCode:'CX', hColor:C.cyan, hBg:'transparent', hBorder:C.cyan, hColorSolid:C.cyan, name:'codex'},
    GM: {hCode:'GM', hColor:C.vio,  hBg:'transparent', hBorder:C.vio,  hColorSolid:C.vio,  name:'gemini-cli'},
    CR: {hCode:'CR', hColor:C.wht,  hBg:'transparent', hBorder:C.wht,  hColorSolid:C.wht,  name:'cursor'},
    LE: {hCode:'LE', hColor:'#0a0a0f', hBg:C.cyan, hBorder:C.cyan, hColorSolid:C.cyan, name:'lea-agent'},
    AG: {hCode:'AG', hColor:C.yel,  hBg:'transparent', hBorder:C.yel,  hColorSolid:C.yel,  name:'agy'},
    AD: {hCode:'AD', hColor:'#8a99ab', hBg:'transparent', hBorder:'#4c6073', hColorSolid:'#8a99ab', name:'aider'}
  };

  // Harness desconhecido não derruba a tela nem vira outro harness: ganha
  // crachá neutro com as duas primeiras letras do próprio id.
  var NEUTRO = {hColor:'#8a99ab', hBg:'transparent', hBorder:'#4c6073', hColorSolid:'#8a99ab'};

  // id do harness no banco → código de duas letras da interface.
  var CODIGOS = {
    'claude-code':'CC', 'claude_code':'CC', 'codex':'CX', 'gemini-cli':'GM',
    'gemini':'GM', 'cursor':'CR', 'lea-agent':'LE', 'anthropic-api':'LE',
    'agy':'AG', 'antigravity':'AG', 'aider':'AD'
  };

  function codigo(harness) {
    if (!harness) return 'LE';
    var id = String(harness).toLowerCase();
    return CODIGOS[id] || id.slice(0, 2).toUpperCase();
  }

  function h(k) {
    var base = HS[k];
    if (base) { return Object.assign({}, base); }
    return Object.assign({}, NEUTRO, {hCode: String(k || '??').slice(0, 2).toUpperCase(), name: String(k || 'desconhecido')});
  }

  // Estilo pelo id do harness, sem o chamador precisar traduzir primeiro.
  // Mantém o id original em `name`: num harness que a interface ainda não
  // conhece, o nome é a única pista de qual agente é aquele.
  function harness(id) {
    var estilo = h(codigo(id));
    if (id) estilo.name = String(id);
    return estilo;
  }

  var ST = {
    ONLINE:C.grn, OCIOSO:C.mut, OFFLINE:C.off, ALERTA:C.yel, ATIVA:C.grn,
    ENCERRADA:C.mut, HANDOFF:C.mag, OK:C.grn, PAUSADA:C.mut, ERRO:C.yel,
    RECONECTANDO:C.yel, INICIANDO:C.cyan, EXPIRADA:C.mut, SEMDADO:C.off
  };

  function st(s) { return {sLabel: s, sColor: ST[s] || C.mut}; }

  // status do banco → rótulo da interface. O vocabulário do banco é
  // starting|active|paused|ended|handoff|error; a tela fala português.
  var STATUS = {
    starting:'INICIANDO', active:'ATIVA', paused:'PAUSADA', ended:'ENCERRADA',
    handoff:'HANDOFF', error:'ERRO', pending:'PENDENTE', approved:'APROVADA',
    denied:'RECUSADA', expired:'EXPIRADA'
  };

  function statusLabel(valor) {
    if (!valor) return 'SEMDADO';
    return STATUS[String(valor).toLowerCase()] || String(valor).toUpperCase();
  }

  var TYPE = {
    TOOL:C.cyan, PROMPT:C.wht, 'SESSÃO':C.mag, SKILL:C.mag, MEM:C.cyan,
    MSG:C.grn, CRON:C.vio, ALERTA:C.yel
  };

  // tipo do evento no banco → rótulo curto do feed.
  var TIPOS = {
    prompt:'PROMPT', tool_call:'TOOL', tool_result:'TOOL', message:'MSG',
    skill:'SKILL', memory:'MEM', cron:'CRON', alert:'ALERTA',
    session_start:'SESSÃO', session_end:'SESSÃO'
  };

  function tipoEvento(valor) {
    return TIPOS[String(valor || '').toLowerCase()] || 'MSG';
  }

  function bar(p, n) {
    n = n || 10;
    var fracao = Math.max(0, Math.min(1, Number(p) || 0));
    var k = Math.round(fracao * n);
    return '▮'.repeat(k) + '▯'.repeat(n - k);
  }

  // --- formatadores -------------------------------------------------------
  // Todos aceitam null/undefined e devolvem '—'. O painel mostra traço quando
  // não sabe; nunca zero, que se confunde com medida real.

  function brl(v) {
    if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '—';
    return 'R$ ' + Number(v).toFixed(2).replace('.', ',');
  }

  function num(v) {
    if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '—';
    var n = Number(v);
    if (n >= 1e9) return (n / 1e9).toFixed(1).replace('.', ',') + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(1).replace('.', ',') + 'M';
    if (n >= 1e3) return Math.round(n / 1e3) + 'k';
    return String(n);
  }

  function pct(v) {
    if (v === null || v === undefined || isNaN(Number(v))) return '—';
    return Math.round(Number(v)) + '%';
  }

  function data(valor) {
    if (!valor) return null;
    // SQLite grava UTC sem fuso ("2026-11-19 03:45:12"); sem o Z o navegador
    // leria como hora local e o "há 3h" sairia errado por um fuso inteiro.
    if (typeof valor === 'string' && valor.indexOf('T') === -1 && valor.indexOf('Z') === -1) {
      valor = valor.replace(' ', 'T') + 'Z';
    }
    var d = new Date(valor);
    return isNaN(d.getTime()) ? null : d;
  }

  function hora(valor) {
    var d = data(valor);
    if (!d) return '—';
    return String(d.getHours()).padStart(2, '0') + ':' +
           String(d.getMinutes()).padStart(2, '0') + ':' +
           String(d.getSeconds()).padStart(2, '0');
  }

  // "há 2h", "há 14min". Agora é injetável para o teste não depender do relógio.
  function rel(valor, agora) {
    var d = data(valor);
    if (!d) return '—';
    var seg = Math.floor(((agora ? agora.getTime() : Date.now()) - d.getTime()) / 1000);
    if (seg < 0) seg = 0;
    if (seg < 60) return 'há ' + seg + 's';
    if (seg < 3600) return 'há ' + Math.floor(seg / 60) + 'min';
    if (seg < 86400) return 'há ' + Math.floor(seg / 3600) + 'h';
    return 'há ' + Math.floor(seg / 86400) + 'd';
  }

  // Duração desde o início, no formato das tabelas: "47m", "2h06".
  function desde(valor, agora) {
    var d = data(valor);
    if (!d) return '—';
    var min = Math.floor(((agora ? agora.getTime() : Date.now()) - d.getTime()) / 60000);
    if (min < 0) min = 0;
    if (min < 60) return min + 'm';
    var hh = Math.floor(min / 60);
    return hh + 'h' + String(min % 60).padStart(2, '0');
  }

  // Tempo que falta, para agendamento: "em 12min", "em 2h". O espelho de
  // rel(), que olha para trás. Sem isto a tela de cron teria que escolher
  // entre mostrar a hora crua ou calcular subtração na apresentação.
  function falta(valor, agora) {
    var d = data(valor);
    if (!d) return '—';
    var seg = Math.floor((d.getTime() - (agora ? agora.getTime() : Date.now())) / 1000);
    if (seg <= 0) return 'agora';
    if (seg < 60) return 'em ' + seg + 's';
    if (seg < 3600) return 'em ' + Math.floor(seg / 60) + 'min';
    if (seg < 86400) return 'em ' + Math.floor(seg / 3600) + 'h';
    return 'em ' + Math.floor(seg / 86400) + 'd';
  }

  // Cor por canal de mensagem. Canal que a interface não conhece fica neutro
  // em vez de sem cor nenhuma -- borda invisível parece defeito de render.
  var CH = {
    TELEGRAM: C.cyan, DISCORD: C.vio, SLACK: C.mag, WHATSAPP: C.grn, INTERNO: C.mut
  };

  function canal(nome) {
    var rotulo = String(nome || 'interno').toUpperCase();
    return {channel: rotulo, chColor: CH[rotulo] || C.mut};
  }

  // --- estado das fatias --------------------------------------------------
  // A invariante do painel: fatia sem resposta mostra o estado dela, nunca um
  // valor plausível. Estes três ajudantes existem para o mapeador não ter que
  // reinventar a checagem — e para o teste poder exigir os três casos.

  function pronta(fatia) {
    return !!(fatia && fatia.estado === 'pronto');
  }

  function dados(fatia, vazio) {
    if (pronta(fatia) && fatia.dados !== null && fatia.dados !== undefined) return fatia.dados;
    return vazio;
  }

  // Mensagem única para a tela quando a fatia não tem dado para mostrar.
  function aviso(fatia, assunto) {
    if (!fatia || fatia.estado === 'carregando') return {vazio: true, texto: 'carregando ' + assunto + '…', cor: C.mut};
    if (fatia.estado === 'erro') return {vazio: true, texto: 'erro ao ler ' + assunto + ': ' + (fatia.erro || 'desconhecido'), cor: C.yel};
    if (fatia.estado === 'vazio') return {vazio: true, texto: 'sem ' + assunto, cor: C.off};
    return {vazio: false, texto: '', cor: C.mut};
  }

  window.LeaUI = {
    C: C, HS: HS, ST: ST, TYPE: TYPE,
    h: h, st: st, bar: bar, harness: harness, codigo: codigo,
    statusLabel: statusLabel, tipoEvento: tipoEvento,
    brl: brl, num: num, pct: pct, data: data, hora: hora, rel: rel, desde: desde,
    falta: falta, CH: CH, canal: canal,
    pronta: pronta, dados: dados, aviso: aviso
  };
})();
