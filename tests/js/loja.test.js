// Teste da loja do painel (app/assets/lea-dados.js), rodando no node.
//
// Roda sem navegador porque `fetch`, `WebSocket` e os temporizadores são
// injetáveis por `iniciar()`. O que está sob teste aqui é o que o protótipo
// errava: fatia sem resposta tem que mostrar o estado dela, nunca um valor
// plausível. Por isso cada caso de falha confere `dados === null` junto com o
// estado — um `[]` no lugar do erro passaria o teste de estado e mentiria na
// tela do mesmo jeito.
//
// Chamado por tests/unit/test_loja_do_painel.py, que o roda via `node`.

'use strict';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

const ARQUIVO = path.resolve(__dirname, '..', '..', 'app', 'assets', 'lea-dados.js');
const BASE = 'http://daemon';

// Corpos copiados da forma que o daemon de verdade devolve (conferidos contra
// 127.0.0.1:7420 com `curl`), reduzidos ao que a normalização lê.
const CORPOS = {
  '/api/health': {status: 'ok', version: '0.1.0'},
  '/api/overview': {
    version: '0.1.0',
    system: {cpu_percent: 8.6, memory_percent: 25.2, memory_used_gb: 7.84, memory_total_gb: 31.12},
    counters: {
      sessions_active: 0, sessions_paused: 0, pages: 3, pages_hot: 3, pages_warm: 0,
      handoffs_pending: 3, projects: 1, skills: 0, cron_active: 0
    },
    cost: {today_brl: 8.91, daily_budget_brl: 40.0},
    server: {host: '127.0.0.1', port: 7420, exposed: false},
    ui: {scanlines: true, language: 'pt-BR'}
  },
  '/api/costs': {
    days: 30, daily_budget_brl: 40.0, usd_brl: 5.4, total_usd: 1.65, total_brl: 8.91,
    entries: [{day: '2026-12-13', harness: 'claude-code', model: 'opus', tokens_in: 1200,
               tokens_out: 340, cost_usd: 1.65, cost_brl: 8.91, calls: 4}]
  },
  '/api/projects': {
    projects: [{
      id: 1, slug: 'lea-core', name: 'lea-core', path: '/home/x/LEA',
      remote: 'https://github.com/x/LEA.git', default_branch: 'main', language: 'Python',
      allow_autonomous: true, budget_brl_per_session: null, max_duration_min: null,
      require_approval_for: [], active_sessions: 0
    }]
  },
  '/api/sessions': {
    sessions: [{
      id: 's-7e51', harness: 'agy', agent_label: 'Antigravity CLI', status: 'ended',
      mode: 'autonomous', task: '[lea-fleet] Publicador', branch: null, worktree_path: null,
      started_at: '2026-12-13 10:00:00', ended_at: '2026-12-13 11:00:00',
      tokens_in: 10, tokens_out: 20, cost_brl: 0.5, pid: 4242,
      project: {id: 1, slug: 'lea-core', name: 'lea-core'}
    }]
  },
  '/api/events': {
    events: [
      {id: 9, at: '2026-12-13T12:00:09Z', type: 'tool_call', session_id: 's-7e51', project_id: 1, harness: 'agy', payload: {tool_name: 'Bash'}},
      {id: 8, at: '2026-12-13T12:00:08Z', type: 'prompt', session_id: 's-7e51', project_id: 1, payload: {}}
    ]
  },
  '/api/handoffs': {
    handoffs: [{
      id: 'hf-0x1bb0', from_session_id: 's-5353', project_id: 1, title: 'Implementador',
      stopped_at: 'parou aqui', failed: null, open_items: ['a'], cited_pages: [],
      suggested_harness: 'claude-code', status: 'pending', claimed_by_session_id: null,
      created_at: '2026-12-13 09:00:00', claimed_at: null
    }]
  },
  '/api/agent/approvals': {approvals: []},
  '/api/tree': {
    name: '', folders: {
      handoffs: {
        name: 'handoffs', folders: {}, pages: [
          {id: '0xd09cbe', path: 'handoffs/hf-0x1bb0.md', title: 'Implementador', tier: 'hot', strength: 0.5434},
          {id: '0x01fe29', path: 'handoffs/hf-0x6f35.md', title: 'Implementador', tier: 'warm', strength: 0.21},
          {id: '0x6587fd', path: 'handoffs/hf-0xa5df.md', title: 'Implementador', tier: 'hot', strength: 0.5434}
        ]
      }
    }, pages: [{id: '0xaaa', path: 'notas.md', title: 'notas', tier: 'cold', strength: 0.1}]
  },
  '/api/skills': {skills: [{id: 1, name: 'revisar', description: 'd', version: '1', triggers: [], origin: 'manual', path: 'p', updated_at: '2026-12-01 00:00:00'}]},
  '/api/automations': {automations: [{id: 3, instruction_nl: 'todo dia revisar', cron_expr: '0 7 * * *', timezone: 'America/Sao_Paulo', channel: 'telegram', project_id: 1, project_slug: 'lea-core', skill_id: 1, skill_name: 'revisar', status: 'active', next_run_at: '2026-12-14 07:00:00', created_at: '2026-12-01 00:00:00', backend: 'claude'}]},
  '/api/channels': {channels: [{platform: 'telegram', display: 'lea_bot', status: 'connected', last_error: null, connected_at: '2026-12-13 08:00:00', routes: [{remote_id: '42', project_id: 1, allowed_user_ids: ['7'], backend: null}]}]},
  '/api/harnesses': {harnesses: [{id: 'claude-code', code: 'CC', name: 'Claude Code', installed: true, version: '2.1.321', hooks: 'ok', mcp: 'ok', notes: []}]},
  '/api/fleet': {active: true, members: [{role: 'gerente', session_id: 's-1', harness: 'codex', status: 'active', worktree: null, problems: []}]}
};

// ── dublês ──────────────────────────────────────────────────────────────

function resposta(status, corpo) {
  return {
    ok: status >= 200 && status < 300,
    status: status,
    text: async () => (corpo === undefined ? '' : JSON.stringify(corpo))
  };
}

/** `fetch` falso. `sobrepor` troca a resposta de uma rota por status, corpo,
 *  função ou `'rede'` (erro de rede, daemon fora do ar). */
function servidor(sobrepor) {
  const chamadas = [];
  const mapa = Object.assign({}, CORPOS, sobrepor || {});

  async function buscar(url, opcoes) {
    const rota = String(url).replace(BASE, '').split('?')[0];
    chamadas.push({rota, metodo: (opcoes && opcoes.method) || 'GET', opcoes: opcoes || {}});
    const alvo = mapa[rota];
    if (alvo === undefined) return resposta(404, {detail: 'Not Found'});
    if (alvo === 'rede') throw new Error('ECONNREFUSED 127.0.0.1:7420');
    if (typeof alvo === 'function') return alvo(rota, opcoes);
    if (typeof alvo === 'number') return resposta(alvo, {detail: 'recusado'});
    return resposta(200, alvo);
  }

  return {
    buscar,
    chamadas,
    conta: (rota) => chamadas.filter((c) => c.rota === rota).length,
    ultima: (rota) => chamadas.filter((c) => c.rota === rota).pop()
  };
}

/** Classe de WebSocket falsa, com o ciclo de vida sob controle do teste. */
function fabricaWs() {
  const criados = [];
  class FalsoWS {
    constructor(url) {
      this.url = url;
      this.fechadoPeloCliente = false;
      criados.push(this);
    }
    close() {
      this.fechadoPeloCliente = true;
    }
    abrir() {
      if (this.onopen) this.onopen({});
    }
    mandar(evento) {
      if (this.onmessage) this.onmessage({data: JSON.stringify(evento)});
    }
    cair(codigo) {
      if (this.onclose) this.onclose({code: codigo === undefined ? 1006 : codigo});
    }
  }
  return {FalsoWS, criados, ultimo: () => criados[criados.length - 1]};
}

/** Deixa as promessas já resolvidas rodarem antes de conferir o estado. */
async function vazar(voltas) {
  for (let i = 0; i < (voltas || 6); i += 1) {
    await new Promise((pronto) => setImmediate(pronto));
  }
}

/** Relógio falso: a loja só usa os temporizadores que ele entrega. */
function relogio() {
  let instante = 0;
  let proximo = 1;
  const tarefas = new Map();
  const atrasos = [];

  return {
    atrasos,
    setTimeout(fn, ms) {
      const id = proximo++;
      atrasos.push(ms);
      tarefas.set(id, {em: instante + ms, fn});
      return id;
    },
    clearTimeout(id) {
      tarefas.delete(id);
    },
    pendentes: () => tarefas.size,
    async avancar(ms) {
      const fim = instante + ms;
      for (;;) {
        let alvo = null;
        tarefas.forEach((tarefa, id) => {
          if (tarefa.em <= fim && (alvo === null || tarefa.em < alvo.tarefa.em)) alvo = {id, tarefa};
        });
        if (!alvo) break;
        tarefas.delete(alvo.id);
        instante = alvo.tarefa.em;
        alvo.tarefa.fn();
        await vazar(3);
      }
      instante = fim;
      await vazar();
    }
  };
}

/** A janela que a última loja criada enxerga como `window`. */
let ultimaJanela = null;

/** Uma loja nova por teste: o módulo é um singleton, então sai do cache. */
function novaLoja(janelaExtra) {
  delete require.cache[require.resolve(ARQUIVO)];
  // Descritores preservados de propósito: um dos testes põe um getter de
  // `localStorage` que LANÇA, como numa janela privada, e `Object.assign`
  // dispararia o getter aqui em vez de dentro da loja.
  const janela = {console: {warn() {}, error() {}}, location: {origin: BASE, search: ''}};
  if (janelaExtra) Object.defineProperties(janela, Object.getOwnPropertyDescriptors(janelaExtra));
  global.window = janela;
  ultimaJanela = janela;
  require(ARQUIVO);
  delete global.window;
  return janela.LeaDados;
}

/** Loja iniciada com dublês, já com a carga inicial concluída. */
async function iniciada(opcoes) {
  opcoes = opcoes || {};
  const http = opcoes.http || servidor();
  const ws = opcoes.ws || fabricaWs();
  const tempo = opcoes.tempo || relogio();
  const loja = opcoes.loja || novaLoja(opcoes.janela);

  const promessa = loja.iniciar({
    base: BASE,
    // `token: undefined` significa "resolva você", e é como os testes de token
    // exercitam query string, localStorage e janela privada.
    token: 'token' in opcoes ? opcoes.token : 'TOK',
    fetch: http.buscar,
    WebSocket: ws.FalsoWS,
    setTimeout: tempo.setTimeout,
    clearTimeout: tempo.clearTimeout,
    janelaInvalidacao: opcoes.janelaInvalidacao === undefined ? 100 : opcoes.janelaInvalidacao,
    intervaloSistema: opcoes.intervaloSistema === undefined ? 0 : opcoes.intervaloSistema,
    esperaInicial: 10,
    esperaMaxima: 40,
    tempoLimite: 0
  });
  if (opcoes.abrirWs !== false) ws.ultimo().abrir();
  await promessa;
  await vazar();
  return {loja, http, ws, tempo};
}

// ── 1. estado legível antes de qualquer resposta ────────────────────────

test('estado é legível antes de iniciar, com todas as fatias carregando', () => {
  const loja = novaLoja();
  assert.strictEqual(loja.FATIAS.length, 16);
  for (const chave of loja.FATIAS) {
    const fatia = loja.estado[chave];
    assert.ok(fatia, 'fatia ausente: ' + chave);
    assert.strictEqual(fatia.estado, 'carregando', chave);
    assert.strictEqual(fatia.dados, null, chave);
    assert.strictEqual(fatia.erro, null, chave);
  }
});

test('estado segue legível entre o iniciar e a primeira resposta', async () => {
  const loja = novaLoja();
  const ws = fabricaWs();
  const tempo = relogio();
  let liberar;
  const presa = new Promise((pronto) => {
    liberar = pronto;
  });

  const promessa = loja.iniciar({
    base: BASE,
    token: 'TOK',
    fetch: async (url, opcoes) => {
      await presa;
      return servidor().buscar(url, opcoes);
    },
    WebSocket: ws.FalsoWS,
    setTimeout: tempo.setTimeout,
    clearTimeout: tempo.clearTimeout,
    intervaloSistema: 0,
    tempoLimite: 0
  });

  await vazar();
  // Nenhuma resposta chegou: tudo carregando, nada de `0` nem `[]`.
  assert.strictEqual(loja.estado.custo.estado, 'carregando');
  assert.strictEqual(loja.estado.custo.dados, null);
  assert.strictEqual(loja.estado.projetos.dados, null);
  assert.strictEqual(loja.estado.contadores.dados, null);

  liberar();
  ws.ultimo().abrir();
  await promessa;
  await vazar();
  assert.strictEqual(loja.estado.custo.estado, 'pronto');
  loja.parar();
});

// ── 2. as quatro situações de uma fatia ─────────────────────────────────

test('fatia pronta traz os dados normalizados da rota', async () => {
  const {loja} = await iniciada();
  const projetos = loja.estado.projetos;
  assert.strictEqual(projetos.estado, 'pronto');
  assert.ok(projetos.em, 'fatia pronta tem que datar a resposta');
  assert.deepStrictEqual(
    {
      id: projetos.dados[0].id,
      slug: projetos.dados[0].slug,
      branch: projetos.dados[0].branch,
      autonomy: projetos.dados[0].autonomy
    },
    {id: 1, slug: 'lea-core', branch: 'main', autonomy: true}
  );
  loja.parar();
});

test('fatia vazia é resposta sem conteúdo, não ausência de resposta', async () => {
  const {loja} = await iniciada();
  // /api/agent/approvals devolve {"approvals": []} de verdade quando a fila
  // está limpa: isso é 'vazio', e `dados` é a lista vazia que o daemon disse.
  assert.strictEqual(loja.estado.aprovacoes.estado, 'vazio');
  assert.deepStrictEqual(loja.estado.aprovacoes.dados, []);
  loja.parar();
});

test('rota ausente no daemon vira erro de fatia, não lista vazia', async () => {
  // É o caso real de GET /api/fleet e GET /api/events antes de existirem.
  const {loja} = await iniciada({http: servidor({'/api/fleet': 404, '/api/events': 404})});
  for (const chave of ['frota', 'eventos']) {
    assert.strictEqual(loja.estado[chave].estado, 'erro', chave);
    assert.strictEqual(loja.estado[chave].dados, null, chave);
    assert.match(loja.estado[chave].erro, /404/, chave);
  }
  loja.parar();
});

test('daemon fora do ar deixa erro em todas as fatias, com dados nulos', async () => {
  const todas = {};
  Object.keys(CORPOS).forEach((rota) => {
    todas[rota] = 'rede';
  });
  const {loja} = await iniciada({http: servidor(todas), abrirWs: false});
  for (const chave of loja.FATIAS) {
    assert.strictEqual(loja.estado[chave].estado, 'erro', chave);
    assert.strictEqual(loja.estado[chave].dados, null, chave);
  }
  // A mensagem é o texto que a tela mostra: tem que dizer que é o daemon.
  assert.match(loja.estado.sistema.erro, /daemon inalcançável em http:\/\/daemon/);
  assert.match(loja.estado.sistema.erro, /ECONNREFUSED/);
  loja.parar();
});

// ── 3. 401 ──────────────────────────────────────────────────────────────

test('401 vira erro de fatia e não dado vazio', async () => {
  const semToken = {};
  Object.keys(CORPOS).forEach((rota) => {
    if (rota !== '/api/health') semToken[rota] = 401;
  });
  const {loja} = await iniciada({http: servidor(semToken), token: ''});

  assert.strictEqual(loja.estado.projetos.estado, 'erro');
  assert.strictEqual(loja.estado.projetos.dados, null);
  assert.match(loja.estado.projetos.erro, /401/);
  // O contador é o caso que mais importa: `0` aqui viraria "nenhuma sessão
  // ativa" na tela, que é diferente de "não consegui perguntar".
  assert.strictEqual(loja.estado.contadores.estado, 'erro');
  assert.strictEqual(loja.estado.contadores.dados, null);
  assert.strictEqual(loja.estado.custo.estado, 'erro');
  assert.strictEqual(loja.estado.custo.dados, null);
  loja.parar();
});

test('o token vai no cabeçalho X-Lea-Token e na query do /ws', async () => {
  const {loja, http, ws} = await iniciada({token: 'SEGREDO'});
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], 'SEGREDO');
  assert.strictEqual(ws.ultimo().url, BASE.replace('http', 'ws') + '/ws?token=SEGREDO');
  loja.parar();
});

// ── 4. invalidação e debounce ───────────────────────────────────────────

test('trinta eventos numa janela viram uma recarga de cada fatia suja', async () => {
  const {loja, http, ws, tempo} = await iniciada();
  const antesSessoes = http.conta('/api/sessions');
  const antesVisao = http.conta('/api/overview');

  for (let i = 0; i < 30; i += 1) {
    ws.ultimo().mandar({type: 'session_start', session_id: 's-9', at: '2026-12-13T12:00:' + String(i).padStart(2, '0') + 'Z', payload: {n: i}});
  }
  await vazar();
  // Antes da janela fechar, nenhuma requisição a mais.
  assert.strictEqual(http.conta('/api/sessions'), antesSessoes);

  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/sessions') - antesSessoes, 1, 'uma recarga de sessões');
  assert.strictEqual(http.conta('/api/overview') - antesVisao, 1, 'uma recarga de contadores');
  loja.parar();
});

test('cada tipo de evento suja só as fatias que o contrato manda', async () => {
  const {loja, http, ws, tempo} = await iniciada();
  const antes = {
    sessoes: http.conta('/api/sessions'),
    visao: http.conta('/api/overview'),
    aprovacoes: http.conta('/api/agent/approvals'),
    arvore: http.conta('/api/tree'),
    projetos: http.conta('/api/projects')
  };

  ws.ultimo().mandar({type: 'alert', at: '2026-12-13T12:01:00Z', session_id: 's-1', payload: {}});
  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/agent/approvals') - antes.aprovacoes, 1, 'alert → aprovações');
  assert.strictEqual(http.conta('/api/sessions') - antes.sessoes, 0, 'alert não suja sessões');

  ws.ultimo().mandar({type: 'memory', at: '2026-12-13T12:02:00Z', session_id: 's-1', payload: {}});
  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/tree') - antes.arvore, 1, 'memory → páginas');

  ws.ultimo().mandar({type: 'session_end', at: '2026-12-13T12:03:00Z', session_id: 's-1', payload: {}});
  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/sessions') - antes.sessoes, 1, 'session_end → sessões');
  assert.strictEqual(http.conta('/api/overview') - antes.visao, 1, 'session_end → contadores');

  // Nada disso toca em projetos: evento de sessão não muda a lista de projetos.
  assert.strictEqual(http.conta('/api/projects') - antes.projetos, 0);
  loja.parar();
});

test('evento do /ws entra no feed na frente, sem esperar refetch', async () => {
  const {loja, ws} = await iniciada();
  assert.strictEqual(loja.estado.eventos.dados.length, 2);

  ws.ultimo().mandar({type: 'prompt', at: '2026-12-13T12:05:00Z', session_id: 's-7e51', payload: {texto: 'oi'}});
  await vazar();

  const feed = loja.estado.eventos.dados;
  assert.strictEqual(feed.length, 3);
  assert.strictEqual(feed[0].at, '2026-12-13T12:05:00Z', 'o mais novo vem primeiro');
  // O /ws não manda id, project_id nem harness: ficam nulos em vez de
  // inventados a partir de outra linha do feed.
  assert.strictEqual(feed[0].id, null);
  assert.strictEqual(feed[0].project_id, null);
  assert.strictEqual(feed[0].harness, null);
  loja.parar();
});

test('o feed sai do mais novo para o mais antigo, qualquer que seja a ordem da rota', async () => {
  // A rota global de eventos ainda está sendo escrita; a loja não pode depender
  // de ela ordenar como as outras listagens.
  const crescente = {
    events: [
      {id: 1, at: '2026-12-13T12:00:01Z', type: 'prompt', session_id: 's-1', project_id: 1, payload: {}},
      {id: 2, at: '2026-12-13T12:00:02Z', type: 'tool_call', session_id: 's-1', project_id: 1, payload: {}},
      {id: 3, at: '2026-12-13T12:00:03Z', type: 'message', session_id: 's-1', project_id: 1, payload: {}}
    ]
  };
  const {loja, ws} = await iniciada({http: servidor({'/api/events': crescente})});
  assert.deepStrictEqual(loja.estado.eventos.dados.map((e) => e.id), [3, 2, 1]);

  ws.ultimo().mandar({type: 'alert', at: '2026-12-13T12:00:04Z', session_id: 's-1', payload: {}});
  await vazar();
  assert.strictEqual(loja.estado.eventos.dados[0].at, '2026-12-13T12:00:04Z', 'o novo entra na frente');
  assert.deepStrictEqual(loja.estado.eventos.dados.slice(1).map((e) => e.id), [3, 2, 1]);
  loja.parar();
});

test('o mesmo evento vindo do /ws e do histórico aparece uma vez só', async () => {
  const {loja, ws, tempo} = await iniciada();
  const repetido = {type: 'tool_call', at: '2026-12-13T12:00:09Z', session_id: 's-7e51', payload: {tool_name: 'Bash'}};
  assert.strictEqual(loja.estado.eventos.dados.length, 2);
  assert.strictEqual(loja.estado.eventos.dados[0].harness, 'agy', 'o harness do histórico chega à tela');
  ws.ultimo().mandar(repetido);
  await vazar();
  assert.strictEqual(loja.estado.eventos.dados.length, 2, 'o que já estava no histórico não entra de novo');

  await loja.recarregar('eventos');
  await tempo.avancar(0);
  const iguais = loja.estado.eventos.dados.filter((e) => e.at === repetido.at && e.type === repetido.type);
  assert.strictEqual(iguais.length, 1, 'nem depois de reler o histórico');
  assert.strictEqual(loja.estado.eventos.dados.length, 2);
  loja.parar();
});

// ── 5. reconexão ────────────────────────────────────────────────────────

test('conexão só fica pronta quando o /ws está de pé', async () => {
  // O /api/health respondendo não basta: sem o /ws a página mostraria dado
  // velho como se fosse de agora, que é o que a tela precisa poder avisar.
  const {loja, ws} = await iniciada({abrirWs: false});
  assert.strictEqual(loja.estado.sistema.estado, 'pronto', 'o resto respondeu');
  assert.strictEqual(loja.estado.conexao.estado, 'carregando');
  assert.strictEqual(loja.estado.conexao.dados, null);

  ws.ultimo().abrir();
  await vazar();
  assert.strictEqual(loja.estado.conexao.estado, 'pronto');
  assert.strictEqual(loja.estado.conexao.dados.ligado, true);
  assert.strictEqual(loja.estado.conexao.dados.versao, '0.1.0');
  loja.parar();
});

test('ws caído põe a conexão em erro e reconecta com espera crescente', async () => {
  const {loja, ws, tempo} = await iniciada();
  assert.strictEqual(loja.estado.conexao.estado, 'pronto');
  assert.strictEqual(loja.estado.conexao.dados.ligado, true);
  assert.ok(loja.estado.conexao.dados.desde, 'conexão aberta sabe desde quando');

  ws.ultimo().cair(1006);
  await vazar();
  // É isto que permite a tela avisar em vez de mostrar dado velho como atual.
  assert.strictEqual(loja.estado.conexao.estado, 'erro');
  assert.strictEqual(loja.estado.conexao.dados, null);
  assert.match(loja.estado.conexao.erro, /websocket caiu/);
  assert.strictEqual(ws.criados.length, 1, 'ainda não reconectou');

  const esperas = [];
  await tempo.avancar(10);
  esperas.push(ws.criados.length);
  ws.ultimo().cair(1006);
  await vazar();
  await tempo.avancar(10);
  assert.strictEqual(ws.criados.length, 2, 'a segunda espera é maior que 10ms');
  await tempo.avancar(10);
  assert.strictEqual(ws.criados.length, 3, 'reconectou depois de 20ms');

  assert.strictEqual(esperas[0], 2);
  // 10, 20, 40, e o teto segura em 40.
  assert.deepStrictEqual(tempo.atrasos.filter((ms) => ms === 10 || ms === 20 || ms === 40).slice(0, 2), [10, 20]);
  loja.parar();
});

test('a espera da reconexão para no teto', async () => {
  const {loja, ws, tempo} = await iniciada();
  const pedidos = [];
  for (let i = 0; i < 6; i += 1) {
    const antes = tempo.atrasos.length;
    ws.ultimo().cair(1006);
    await vazar();
    pedidos.push(tempo.atrasos.slice(antes).pop());
    await tempo.avancar(100);
  }
  assert.deepStrictEqual(pedidos, [10, 20, 40, 40, 40, 40], 'esperas 10/20/40 com teto em 40');
  loja.parar();
});

test('reconexão relê o que vive de evento, porque nada chegou enquanto caiu', async () => {
  const {loja, http, ws, tempo} = await iniciada();
  const antes = {
    sessoes: http.conta('/api/sessions'),
    visao: http.conta('/api/overview'),
    eventos: http.conta('/api/events'),
    aprovacoes: http.conta('/api/agent/approvals'),
    arvore: http.conta('/api/tree')
  };

  ws.ultimo().cair(1006);
  await tempo.avancar(10);
  ws.ultimo().abrir();
  await tempo.avancar(100);

  assert.strictEqual(loja.estado.conexao.estado, 'pronto');
  assert.strictEqual(loja.estado.conexao.dados.tentativas, 0, 'reconectou: o contador zera');
  Object.keys(antes).forEach((nome) => {
    const rota = {sessoes: '/api/sessions', visao: '/api/overview', eventos: '/api/events', aprovacoes: '/api/agent/approvals', arvore: '/api/tree'}[nome];
    assert.strictEqual(http.conta(rota) - antes[nome], 1, 'relido na reconexão: ' + rota);
  });
  loja.parar();
});

test('token recusado no handshake não entra em laço de reconexão', async () => {
  const {loja, ws, tempo} = await iniciada();
  ws.ultimo().cair(1008);
  await vazar();
  assert.match(loja.estado.conexao.erro, /token inválido/);
  await tempo.avancar(1000);
  assert.strictEqual(ws.criados.length, 1, 'não reconecta com token que o daemon recusou');
  loja.parar();
});

// ── 6. normalização que não inventa ─────────────────────────────────────

test('campo que a rota não traz fica nulo, nunca zero', async () => {
  const magro = JSON.parse(JSON.stringify(CORPOS['/api/overview']));
  delete magro.counters.pages;
  delete magro.counters.cron_active;
  const {loja} = await iniciada({http: servidor({'/api/overview': magro})});

  const c = loja.estado.contadores.dados;
  assert.strictEqual(loja.estado.contadores.estado, 'pronto');
  assert.strictEqual(c.pages, null, 'ausente é nulo');
  assert.strictEqual(c.cron_active, null);
  assert.strictEqual(c.sessions_active, 0, 'zero medido continua zero');
  loja.parar();
});

test('custo junta duas rotas e vira erro se qualquer uma falhar', async () => {
  const {loja} = await iniciada();
  assert.deepStrictEqual(
    {
      hoje: loja.estado.custo.dados.hoje_brl,
      orcamento: loja.estado.custo.dados.orcamento_brl,
      usd: loja.estado.custo.dados.usd_brl,
      total: loja.estado.custo.dados.total_brl,
      entradas: loja.estado.custo.dados.entradas.length
    },
    {hoje: 8.91, orcamento: 40.0, usd: 5.4, total: 8.91, entradas: 1}
  );
  loja.parar();

  const meio = await iniciada({http: servidor({'/api/costs': 500})});
  // Meia resposta de custo não vira número na tela: a fatia inteira é erro.
  assert.strictEqual(meio.loja.estado.custo.estado, 'erro');
  assert.strictEqual(meio.loja.estado.custo.dados, null);
  // A fatia que não depende de /api/costs segue de pé.
  assert.strictEqual(meio.loja.estado.sistema.estado, 'pronto');
  meio.loja.parar();
});

test('resposta com forma inesperada é erro, não lista vazia', async () => {
  const {loja} = await iniciada({http: servidor({'/api/projects': {projetos: []}})});
  assert.strictEqual(loja.estado.projetos.estado, 'erro');
  assert.strictEqual(loja.estado.projetos.dados, null);
  assert.match(loja.estado.projetos.erro, /resposta inesperada/);
  loja.parar();
});

test('a árvore de páginas é achatada com total e contagem por tier', async () => {
  const {loja} = await iniciada();
  const p = loja.estado.paginas.dados;
  assert.strictEqual(loja.estado.paginas.estado, 'pronto');
  // Duas páginas no mesmo tier: a contagem é soma, não presença.
  assert.strictEqual(p.total, 4);
  assert.deepStrictEqual(p.por_tier, {hot: 2, warm: 1, cold: 1});
  assert.strictEqual(p.arvore.length, 5, 'quatro páginas e a pasta que as contém');
  assert.strictEqual(p.arvore[0].tipo, 'pasta');
  assert.strictEqual(p.arvore[0].nivel, 0);
  assert.strictEqual(p.arvore[1].tipo, 'pagina');
  assert.strictEqual(p.arvore[1].nivel, 1, 'página dentro da pasta desce um nível');
  assert.strictEqual(p.arvore[1].caminho, 'handoffs/hf-0x1bb0.md');
  assert.strictEqual(p.arvore[1].nome, 'hf-0x1bb0.md');
  const raiz = p.arvore[p.arvore.length - 1];
  assert.deepStrictEqual({nome: raiz.nome, nivel: raiz.nivel, tier: raiz.tier}, {nome: 'notas.md', nivel: 0, tier: 'cold'});
  loja.parar();

  const vazia = await iniciada({http: servidor({'/api/tree': {name: '', folders: {}, pages: []}})});
  assert.strictEqual(vazia.loja.estado.paginas.estado, 'vazio');
  assert.strictEqual(vazia.loja.estado.paginas.dados.total, 0);
  vazia.loja.parar();
});

test('o que a rota de skills não sabe fica nulo', async () => {
  const {loja} = await iniciada();
  const s = loja.estado.skills.dados[0];
  assert.strictEqual(s.name, 'revisar');
  assert.strictEqual(s.origem, 'manual');
  // /api/skills não carrega execução, sucesso nem histórico de versão. Nulo
  // vira traço na tela; `0` leria como "toda execução falhou" e `1` como
  // "nunca evoluiu" -- afirmações que ninguém mediu.
  assert.strictEqual(s.execucoes, null);
  assert.strictEqual(s.ultima, null);
  assert.strictEqual(s.kind, null);
  assert.strictEqual(s.sucessos, null);
  assert.strictEqual(s.versoes, null);
  assert.strictEqual(s.evoluiu_em, null);
  // E o `updated_at`, que a rota DÁ, não vaza para o lugar de "evoluiu em".
  assert.strictEqual(s.atualizada, '2026-12-01 00:00:00');
  loja.parar();
});

test('skills entrega os campos de execução quando a rota passar a dá-los', async () => {
  const {loja} = await iniciada({
    http: servidor({
      '/api/skills': {skills: [{
        id: 1, name: 'revisar', description: 'd', version: '3', triggers: [], origin: 'auto',
        path: 'p', updated_at: '2026-12-01 00:00:00', runs: 12, successes: 11, versions: 3,
        evolved_at: '2026-12-10 00:00:00', last_run_at: '2026-12-12 00:00:00'
      }]}
    })
  });
  const s = loja.estado.skills.dados[0];
  assert.deepStrictEqual(
    {execucoes: s.execucoes, sucessos: s.sucessos, versoes: s.versoes, evoluiu_em: s.evoluiu_em, ultima: s.ultima},
    {execucoes: 12, sucessos: 11, versoes: 3, evoluiu_em: '2026-12-10 00:00:00', ultima: '2026-12-12 00:00:00'}
  );
  loja.parar();
});

test('as outras fatias chegam na forma que o contrato pede', async () => {
  const {loja} = await iniciada();
  assert.deepStrictEqual(loja.estado.servidor.dados, {host: '127.0.0.1', port: 7420, exposed: false});
  assert.deepStrictEqual(loja.estado.sistema.dados, {
    cpu_percent: 8.6, memory_percent: 25.2, memory_used_gb: 7.84, memory_total_gb: 31.12
  });
  const sessao = loja.estado.sessoes.dados[0];
  assert.strictEqual(sessao.project_id, 1, 'project vem aplanado em project_id');
  assert.strictEqual(sessao.started_at, '2026-12-13 10:00:00');
  const h = loja.estado.handoffs.dados[0];
  assert.strictEqual(h.session_id, 's-5353', 'from_session_id vira session_id');
  const canal = loja.estado.canais.dados[0];
  assert.strictEqual(canal.kind, 'telegram');
  assert.strictEqual(canal.enabled, true);
  assert.strictEqual(canal.rotas[0].remote_id, '42');
  const harness = loja.estado.harnesses.dados[0];
  assert.deepStrictEqual(
    {id: harness.id, instalado: harness.instalado, versao: harness.versao, hooks: harness.hooks},
    {id: 'claude-code', instalado: true, versao: '2.1.321', hooks: 'ok'}
  );
  const cron = loja.estado.automacoes.dados[0];
  assert.deepStrictEqual(
    {id: cron.id, name: cron.name, schedule: cron.schedule, status: cron.status, next_run: cron.next_run, channel: cron.channel},
    {id: 3, name: 'revisar', schedule: '0 7 * * *', status: 'active', next_run: '2026-12-14 07:00:00', channel: 'telegram'}
  );
  assert.strictEqual(loja.estado.frota.dados.ativa, true);
  assert.strictEqual(loja.estado.frota.dados.papeis[0].papel, 'gerente');
  assert.strictEqual(loja.estado.conexao.dados.versao, '0.1.0');
  loja.parar();
});

test('só canal conectado conta como ligado, e o motivo vai junto', async () => {
  // Canal cadastrado, subindo ou recém-caído NÃO é canal ligado: era isso que
  // fazia um canal morto aparecer vivo na tela de Canais.
  const porStatus = {error: false, configured: false, connecting: false, disconnected: false, connected: true};
  for (const [status, esperado] of Object.entries(porStatus)) {
    const {loja} = await iniciada({
      http: servidor({'/api/channels': {channels: [{platform: 'discord', display: 'd', status: status, last_error: status === 'error' ? 'token ruim' : null, connected_at: null, routes: []}]}})
    });
    const canal = loja.estado.canais.dados[0];
    assert.strictEqual(canal.enabled, esperado, 'status ' + status);
    assert.strictEqual(canal.status, status, 'o status cru segue ao lado');
    if (status === 'error') assert.strictEqual(canal.last_error, 'token ruim');
    loja.parar();
  }
});

test('comando da aprovação sai do input, como o portão lê no Python', async () => {
  const {loja} = await iniciada({
    http: servidor({
      '/api/agent/approvals': {
        approvals: [{
          id: 'ap-1', session_id: 's-1', backend: 'claude', tool_name: 'Bash',
          input: {command: 'rm -rf /tmp/x'}, reason: 'padrão protegido', status: 'pending',
          requested_at: '2026-12-13 12:00:00', decided_at: null, decision_by: null,
          project_id: 1, project_slug: 'lea-core', task: 't'
        }]
      }
    })
  });
  const ap = loja.estado.aprovacoes.dados[0];
  assert.strictEqual(ap.command, 'rm -rf /tmp/x');
  assert.strictEqual(ap.created_at, '2026-12-13 12:00:00');
  assert.strictEqual(ap.status, 'pending');
  loja.parar();
});

// ── 7. assinar, recarregar, iniciar idempotente ─────────────────────────

test('assinar avisa a cada mudança e cancelar para de avisar', async () => {
  const loja = novaLoja();
  const vistos = [];
  const cancelar = loja.assinar((estado) => vistos.push(estado.projetos.estado));
  assert.deepStrictEqual(vistos, ['carregando'], 'o assinante recebe o estado na hora de assinar');

  const {ws} = await iniciada({loja});
  assert.ok(vistos.length > 1);
  assert.strictEqual(vistos[vistos.length - 1], 'pronto');

  const quantos = vistos.length;
  cancelar();
  ws.ultimo().mandar({type: 'prompt', at: '2026-12-13T13:00:00Z', session_id: 's-1', payload: {}});
  await vazar();
  assert.strictEqual(vistos.length, quantos, 'cancelado não recebe mais');
  loja.parar();
});

test('assinante que explode não derruba a loja nem os outros', async () => {
  const loja = novaLoja();
  const bons = [];
  loja.assinar(() => {
    throw new Error('tela quebrada');
  });
  loja.assinar(() => bons.push(1));
  const {ws} = await iniciada({loja});
  ws.ultimo().mandar({type: 'prompt', at: '2026-12-13T13:01:00Z', session_id: 's-1', payload: {}});
  await vazar();
  assert.ok(bons.length > 1);
  assert.strictEqual(loja.estado.projetos.estado, 'pronto');
  loja.parar();
});

test('recarregar busca só as fontes da fatia pedida', async () => {
  const {loja, http} = await iniciada();
  const antes = {sessoes: http.conta('/api/sessions'), projetos: http.conta('/api/projects')};
  await loja.recarregar('sessoes');
  assert.strictEqual(http.conta('/api/sessions') - antes.sessoes, 1);
  assert.strictEqual(http.conta('/api/projects') - antes.projetos, 0);

  await loja.recarregar('inexistente');
  assert.strictEqual(http.conta('/api/sessions') - antes.sessoes, 1, 'fatia desconhecida não busca nada');
  loja.parar();
});

test('iniciar é idempotente: a segunda chamada não refaz a carga', async () => {
  const {loja, http, ws} = await iniciada();
  const antes = http.chamadas.length;
  const soquetes = ws.criados.length;
  await loja.iniciar({base: BASE, token: 'OUTRO'});
  await vazar();
  assert.strictEqual(http.chamadas.length, antes);
  assert.strictEqual(ws.criados.length, soquetes);
  loja.parar();
});

// ── 8. token: query, localStorage e janela privada ──────────────────────

test('token da query é guardado para o recarregamento sem query', async () => {
  const guardado = {};
  const janela = {
    console: {warn() {}, error() {}},
    location: {origin: BASE, search: '?token=DAURL&project=1'},
    localStorage: {
      getItem: (k) => (k in guardado ? guardado[k] : null),
      setItem: (k, v) => {
        guardado[k] = v;
      }
    }
  };
  const {loja, http} = await iniciada({janela, token: undefined});
  assert.strictEqual(guardado.lea_token, 'DAURL');
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], 'DAURL');
  loja.parar();
});

test('token do localStorage serve quando a query já foi apagada', async () => {
  const janela = {
    console: {warn() {}, error() {}},
    location: {origin: BASE, search: ''},
    localStorage: {getItem: (k) => (k === 'lea_token' ? 'DALOJA' : null), setItem() {}}
  };
  const {loja, http} = await iniciada({janela, token: undefined});
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], 'DALOJA');
  loja.parar();
});

test('token do lea.api serve, que é onde o lea-presence.js o guarda', async () => {
  const janela = {
    console: {warn() {}, error() {}},
    location: {origin: BASE, search: ''},
    localStorage: {
      getItem: (k) => (k === 'lea.api' ? JSON.stringify({token: 'DOPRESENCE', projectId: 1}) : null),
      setItem() {}
    }
  };
  const {loja, http} = await iniciada({janela, token: undefined});
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], 'DOPRESENCE');
  loja.parar();
});

test('janela privada: localStorage que lança não impede a loja de subir', async () => {
  const janela = {
    console: {warn() {}, error() {}},
    location: {origin: BASE, search: '?token=DAURL'},
    get localStorage() {
      throw new Error('SecurityError: acesso negado em janela privada');
    }
  };
  const {loja, http} = await iniciada({janela, token: undefined});
  assert.strictEqual(loja.estado.projetos.estado, 'pronto');
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], 'DAURL');
  loja.parar();
});

test('janela privada sem token na query: a leitura que lança não derruba nada', async () => {
  // Sem `?token=`, a loja chega a LER o localStorage — e em janela privada o
  // próprio acessador lança. Sem try/catch na leitura, `iniciar` explodia e a
  // página ficava muda, sem erro à vista.
  const janela = {
    console: {warn() {}, error() {}},
    location: {origin: BASE, search: ''},
    get localStorage() {
      throw new Error('SecurityError: acesso negado em janela privada');
    }
  };
  const {loja, http} = await iniciada({janela, token: undefined});
  assert.strictEqual(loja.estado.projetos.estado, 'pronto');
  // Sem token nenhum: o cabeçalho vai vazio e o daemon responde 401, que é a
  // verdade da situação.
  assert.strictEqual(http.ultima('/api/projects').opcoes.headers['X-Lea-Token'], '');
  loja.parar();
});

test('funções de host são chamadas com o dono, como o Chrome exige', async () => {
  // `fetch`, `setTimeout` e `clearTimeout` são MÉTODOS do `window`: arrancados
  // dele e chamados soltos, o Chrome responde `TypeError: Illegal invocation`.
  // O node aceita, porque lá são funções comuns — por isso este dublê imita a
  // exigência do navegador. Sem ele, `iniciar()` estourava na primeira
  // requisição e o painel ficava em "carregando" para sempre com o daemon no
  // ar. Nada é injetado aqui: a loja tem que pegar tudo da janela, como na
  // página.
  const http = servidor();
  const ws = fabricaWs();
  const tempo = relogio();
  const janela = {console: {warn() {}, error() {}}, location: {origin: BASE, search: ''}};

  // `this` é conferido na CHAMADA contra a janela que a loja enxerga — a que
  // `novaLoja` monta, não este literal, que é só a origem dos descritores.
  function exigeDono(nome, real) {
    return function () {
      if (this !== ultimaJanela) throw new TypeError('Illegal invocation (' + nome + ')');
      return real.apply(null, arguments);
    };
  }
  janela.fetch = exigeDono('fetch', http.buscar);
  janela.setTimeout = exigeDono('setTimeout', tempo.setTimeout);
  janela.clearTimeout = exigeDono('clearTimeout', tempo.clearTimeout);
  janela.WebSocket = ws.FalsoWS;

  const loja = novaLoja(janela);
  const promessa = loja.iniciar({base: BASE, token: 'TOK', janelaInvalidacao: 100, intervaloSistema: 50, tempoLimite: 5000});
  ws.ultimo().abrir();
  await promessa;
  await vazar();

  // Carregou de verdade: nenhuma fatia ficou presa em 'carregando'.
  const presas = loja.FATIAS.filter((c) => loja.estado[c].estado === 'carregando');
  assert.deepStrictEqual(presas, [], 'fatias presas em carregando: ' + presas.join(', '));
  assert.strictEqual(loja.estado.projetos.estado, 'pronto');

  // Os temporizadores também: invalidação por evento e o relógio do sistema.
  const antes = http.conta('/api/sessions');
  ws.ultimo().mandar({type: 'session_start', at: '2026-12-13T12:00:00Z', session_id: 's-1', payload: {}});
  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/sessions') - antes, 1, 'o debounce rodou com o setTimeout da janela');
  loja.parar();
});

// ── 9. escritas ─────────────────────────────────────────────────────────

test('agir aprova pela rota de decisão e invalida a fila', async () => {
  const {loja, http, tempo} = await iniciada({
    http: servidor({'/api/agent/approvals/ap-1/decision': {id: 'ap-1', session_id: 's-1', status: 'approved'}})
  });
  const antes = http.conta('/api/agent/approvals');
  const r = await loja.agir('aprovar', {id: 'ap-1'});
  assert.strictEqual(r.ok, true);

  const chamada = http.ultima('/api/agent/approvals/ap-1/decision');
  assert.strictEqual(chamada.metodo, 'POST');
  assert.deepStrictEqual(JSON.parse(chamada.opcoes.body), {decision: 'approve'});

  await tempo.avancar(100);
  assert.strictEqual(http.conta('/api/agent/approvals') - antes, 1, 'a fila é relida depois de decidir');
  loja.parar();
});

test('agir lança sessão e para sessão nas rotas certas', async () => {
  const {loja, http} = await iniciada({http: servidor({'/api/sessions/s-7e51/stop': {id: 's-7e51', status: 'stopping'}})});
  await loja.agir('lancar', {harness: 'codex', project_id: 1, task: 'oi', mode: 'autonomous', use_worktree: true});
  const criada = http.ultima('/api/sessions');
  assert.strictEqual(criada.metodo, 'POST');
  // Sem `branch`, a chave não é enviada: o daemon lê `payload.get("branch")`
  // como None, que é o que "sem branch" quer dizer.
  assert.deepStrictEqual(JSON.parse(criada.opcoes.body), {
    harness: 'codex', project_id: 1, task: 'oi', mode: 'autonomous', use_worktree: true
  });

  await loja.agir('parar', {id: 's-7e51'});
  assert.strictEqual(http.ultima('/api/sessions/s-7e51/stop').metodo, 'POST');
  loja.parar();
});

test('reivindicar manda o harness, que é o que a rota de claim exige', async () => {
  // A ação existia sem `corpo`: mandava `{}` e a rota respondia
  // `422 campo obrigatório: harness`. Não havia como assumir um handoff.
  const {loja, http} = await iniciada({http: servidor({
    '/api/handoffs/hf-0x1bb0/claim': {id: 's-novo', mode: 'handoff'}
  })});
  const r = await loja.agir('reivindicar',
    {id: 'hf-0x1bb0', harness: 'claude-code', task: 'continuar', use_worktree: true});
  assert.strictEqual(r.ok, true);
  const pedido = http.ultima('/api/handoffs/hf-0x1bb0/claim');
  assert.strictEqual(pedido.metodo, 'POST');
  assert.deepStrictEqual(JSON.parse(pedido.opcoes.body), {
    harness: 'claude-code', task: 'continuar', use_worktree: true
  });
  loja.parar();
});

test('reivindicar sem harness para antes da rede', async () => {
  const {loja} = await iniciada({});
  const r = await loja.agir('reivindicar', {id: 'hf-0x1bb0'});
  assert.strictEqual(r.ok, false);
  assert.match(r.erro, /harness/);
  loja.parar();
});

test('escrita recusada pelo daemon devolve o erro, sem fingir sucesso', async () => {
  const {loja} = await iniciada({http: servidor({'/api/sessions': (rota, opcoes) => {
    if (opcoes && opcoes.method === 'POST') return resposta(422, {detail: 'harness desconhecido'});
    return resposta(200, CORPOS['/api/sessions']);
  }})});
  const r = await loja.agir('lancar', {harness: 'nada'});
  assert.strictEqual(r.ok, false);
  assert.match(r.erro, /422/);
  assert.match(r.erro, /harness desconhecido/);
  loja.parar();
});

test('ação desconhecida e dado faltando param antes da rede', async () => {
  const {loja, http} = await iniciada();
  const antes = http.chamadas.length;
  const a = await loja.agir('explodir', {});
  assert.strictEqual(a.ok, false);
  assert.match(a.erro, /ação desconhecida/);
  const b = await loja.agir('aprovar', {});
  assert.strictEqual(b.ok, false);
  assert.match(b.erro, /exige id/);
  assert.strictEqual(http.chamadas.length, antes, 'nenhuma requisição foi feita');
  loja.parar();
});

// ── 10. métrica de máquina ──────────────────────────────────────────────

test('sistema tem intervalo próprio, e é o único polling', async () => {
  const {loja, http, tempo} = await iniciada({intervaloSistema: 50});
  const antes = {visao: http.conta('/api/overview'), sessoes: http.conta('/api/sessions')};
  await tempo.avancar(50);
  assert.strictEqual(http.conta('/api/overview') - antes.visao, 1);
  await tempo.avancar(50);
  assert.strictEqual(http.conta('/api/overview') - antes.visao, 2);
  assert.strictEqual(http.conta('/api/sessions') - antes.sessoes, 0, 'o resto vem de evento, não de relógio');
  loja.parar();
});

test('parar desliga temporizador e fecha o soquete', async () => {
  const {loja, ws, tempo, http} = await iniciada({intervaloSistema: 50});
  loja.parar();
  const antes = http.conta('/api/overview');
  await tempo.avancar(500);
  assert.strictEqual(http.conta('/api/overview'), antes);
  assert.strictEqual(ws.ultimo().fechadoPeloCliente, true);
});
