// Leitura dos eventos do daemon: o único lugar que sabe a forma do payload.
//
// Por que existe: o payload de um evento não tem uma forma, tem várias. O hook
// do Claude Code manda `tool_name`/`tool_input`/`tool_response`; o lea-agent
// manda `name`/`input`. Quem escreve a tela não tem como adivinhar isso, e duas
// telas adivinhando separado divergem na primeira mudança de harness.
//
// Os nomes aqui saíram de payloads reais do banco (`select payload_json from
// events`), não do que seria razoável eles serem. Essa diferença custou um
// defeito: o feed do Overview nasceu lendo `p.tool`/`p.input`, que nenhum
// harness manda, e mostrava "ferramenta" para toda chamada -- com teste verde,
// porque o teste inventava o payload do mesmo jeito que o código o lia.
(function () {
  'use strict';

  function corta(t, n) {
    n = n || 120;
    t = String(t === null || t === undefined ? '' : t).replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  // Primeira linha de um texto de várias (prompt de abertura, tarefa, resumo).
  function primeiraLinha(t, n) {
    if (t === null || t === undefined) return '';
    var linha = String(t).split('\n').find(function (l) { return l.trim(); }) || '';
    return corta(linha, n || 120);
  }

  // Nome da ferramenta, nas duas convenções.
  function ferramenta(p) {
    p = p || {};
    return p.tool_name || p.name || p.tool || '';
  }

  // O argumento que identifica a chamada: comando, caminho, consulta.
  function argumentos(p) {
    p = p || {};
    var entrada = p.tool_input || p.input || {};
    if (typeof entrada === 'string') return corta(entrada);
    var candidato = entrada.command || entrada.file_path || entrada.path ||
      entrada.pattern || entrada.query || entrada.url || entrada.prompt ||
      entrada.description;
    if (!candidato && entrada.argv) candidato = [].concat(entrada.argv).join(' ');
    if (!candidato && p.command) candidato = p.command;
    return candidato ? corta(String(candidato)) : '';
  }

  // Houve erro nesta chamada de ferramenta?
  function falhou(p) {
    p = p || {};
    var r = p.tool_response || p.result || p.response;
    if (!r || typeof r !== 'object') return false;
    if (r.interrupted) return true;
    if (r.error || r.is_error) return true;
    return !!(r.stderr && String(r.stderr).trim() && !String(r.stdout || '').trim());
  }

  // Duração legível, quando o harness informa.
  function duracao(p) {
    var ms = (p || {}).duration_ms;
    if (ms === null || ms === undefined || isNaN(Number(ms))) return '';
    ms = Number(ms);
    if (ms < 1000) return Math.round(ms) + 'ms';
    if (ms < 60000) return (ms / 1000).toFixed(1).replace('.', ',') + 's';
    return Math.round(ms / 60000) + 'min';
  }

  // Uma linha legível para o feed de atividade.
  function linha(ev) {
    ev = ev || {};
    var p = ev.payload || {};
    switch (String(ev.type || '')) {
      case 'prompt':
        return citar(primeiraLinha(p.text || p.prompt || p.instruction || p.task));
      case 'tool_call':
      case 'tool_result': {
        var partes = [ferramenta(p), argumentos(p)].filter(Boolean);
        if (!partes.length) return 'ferramenta';
        return partes.join(' ');
      }
      case 'message':
        // O Stop do Claude Code chega sem texto nenhum: é fim de turno, não
        // fala vazia. Dizer "mensagem" ali seria inventar conteúdo.
        return primeiraLinha(p.text || p.message || p.last_assistant_message) ||
          (p.hook === 'Stop' ? 'turno encerrado' : 'mensagem');
      case 'skill':
        return p.name ? 'skill "' + p.name + '"' + (p.version ? ' ' + p.version : '') : 'skill';
      case 'memory':
        return p.slug || p.page || p.path ||
          (p.pages !== undefined ? 'memória injetada · ' + p.pages + ' página(s)' : 'memória');
      case 'cron':
        return primeiraLinha(p.instruction || p.instruction_nl || p.name) || 'cron';
      case 'alert':
        return alerta(p);
      case 'session_start':
        return primeiraLinha(p.task) ||
          ('sessão iniciada' + (p.harness || ev.harness ? ' · ' + (p.harness || ev.harness) : ''));
      case 'session_end':
        return 'sessão encerrada' + (p.handoff_id ? ' · handoff ' + p.handoff_id : '');
      default:
        return primeiraLinha(p.text) || String(ev.type || '');
    }
  }

  function citar(t) { return t ? '"' + t + '"' : 'prompt'; }

  // Liberação de comando protegido em sessão autônoma: o comando liberado é a
  // informação que importa, não a palavra "alerta".
  function alerta(p) {
    if (p.event === 'protected_allowed') {
      return 'liberado em sessão autônoma: ' + corta(String(p.command || p.pattern || ''), 90);
    }
    return primeiraLinha(p.text || p.message) || p.event || 'alerta';
  }

  window.LeaEventos = {
    corta: corta, primeiraLinha: primeiraLinha, ferramenta: ferramenta,
    argumentos: argumentos, falhou: falhou, duracao: duracao,
    linha: linha, alerta: alerta
  };
})();
