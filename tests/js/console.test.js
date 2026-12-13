// Exercita o mapeador da tela Console no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py.
//
// Os payloads abaixo têm a forma que o banco realmente guarda (hook do Claude
// Code e lea-agent), não a que o protótipo supunha. E os eventos misturam duas
// sessões de propósito: um teste de filtro por sessão com eventos de uma só
// não distingue "filtra" de "não filtra".
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/console.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

const EVENTOS = [
  // Ordem do feed global: do mais novo para o mais velho.
  {id: 20, at: '2026-12-13T16:09:00+00:00', session_id: 's-aaaa', type: 'session_end',
   payload: {hook: 'SessionEnd', handoff_id: 'hf-0x3e61'}},
  {id: 19, at: '2026-12-13T16:08:00+00:00', session_id: 's-bbbb', type: 'message',
   payload: {text: 'RESPOSTA DA OUTRA SESSÃO'}},
  {id: 18, at: '2026-12-13T16:07:00+00:00', session_id: 's-aaaa', type: 'message',
   payload: {hook: 'Stop', last_assistant_message: 'Pronto, testes verdes.'}},
  {id: 17, at: '2026-12-13T16:06:00+00:00', session_id: 's-aaaa', type: 'alert',
   payload: {event: 'protected_allowed', pattern: 'git push', command: 'git push origin main'}},
  {id: 16, at: '2026-12-13T16:05:30+00:00', session_id: 's-aaaa', type: 'tool_call',
   payload: {hook: 'PreToolUse', tool_name: 'Read', tool_input: {file_path: '/x/sem-resposta.py'}, tool_use_id: 'T3'}},
  {id: 15, at: '2026-12-13T16:05:00+00:00', session_id: 's-aaaa', type: 'tool_call',
   payload: {hook: 'PostToolUse', tool_name: 'Bash', tool_input: {command: 'false'},
             tool_response: {stdout: '', stderr: 'quebrou', is_error: true}, tool_use_id: 'T2', duration_ms: 12}},
  {id: 14, at: '2026-12-13T16:04:59+00:00', session_id: 's-aaaa', type: 'tool_call',
   payload: {hook: 'PreToolUse', tool_name: 'Bash', tool_input: {command: 'false'}, tool_use_id: 'T2'}},
  {id: 13, at: '2026-12-13T16:04:00+00:00', session_id: 's-aaaa', type: 'tool_call',
   payload: {hook: 'PostToolUse', tool_name: 'Bash', tool_input: {command: 'uv run pytest -q', description: 'testes'},
             tool_response: {stdout: '305 passed\nlinha2', stderr: ''}, tool_use_id: 'T1', duration_ms: 189}},
  {id: 12, at: '2026-12-13T16:03:59+00:00', session_id: 's-aaaa', type: 'tool_call',
   payload: {hook: 'PreToolUse', tool_name: 'Bash', tool_input: {command: 'uv run pytest -q'}, tool_use_id: 'T1'}},
  {id: 11, at: '2026-12-13T16:03:00+00:00', session_id: 's-aaaa', type: 'skill',
   payload: {name: 'backup-restic', version: 'v1.2'}},
  {id: 10, at: '2026-12-13T16:02:00+00:00', session_id: 's-aaaa', type: 'memory',
   payload: {hook: 'PreCompact'}},
  {id: 9, at: '2026-12-13T16:01:30+00:00', session_id: 's-aaaa', type: 'cron',
   payload: {instruction_nl: 'consolidar sessões'}},
  {id: 8, at: '2026-12-13T16:01:00+00:00', session_id: 's-aaaa', type: 'prompt',
   payload: {text: 'rode os testes'}},
  {id: 7, at: '2026-12-13T16:00:00+00:00', session_id: 's-aaaa', type: 'session_start',
   payload: {harness: 'claude-code', task: 'Implementar o painel\nsegunda linha', model: 'claude-opus-5',
             steps: [{label: 'comando', detail: 'claude ...'}, {label: 'memória', detail: '2 página(s) · 2034 tokens'}]}},
  {id: 6, at: '2026-12-13T15:00:00+00:00', session_id: 's-bbbb', type: 'session_start',
   payload: {harness: 'codex', task: 'TAREFA DA OUTRA SESSÃO', model: 'claude-sonnet-5'}},
  // lea-agent: call e result sem id, ligados por nome.
  {id: 5, at: '2026-12-13T14:00:01+00:00', session_id: 's-cccc', type: 'tool_result',
   payload: {name: 'bash', result: 'saída do agente', is_error: false}},
  {id: 4, at: '2026-12-13T14:00:00+00:00', session_id: 's-cccc', type: 'tool_call',
   payload: {name: 'bash', input: {command: 'ls'}}}
];

const ESTADO = {
  eventos: f('pronto', EVENTOS),
  sessoes: f('pronto', [
    {id: 's-aaaa', project_id: 1, harness: 'claude-code', status: 'active', task: 'Implementar o painel\nsegunda linha'},
    {id: 's-bbbb', project_id: 2, harness: 'codex', status: 'ended', task: 'outra'},
    {id: 's-cccc', project_id: 1, harness: 'lea-agent', status: 'ended', task: 'agente'},
    {id: 's-vazia', project_id: 1, harness: 'agy', status: 'active', task: 'sem eventos'}
  ]),
  projetos: f('pronto', [{id: 1, slug: 'lea-core'}, {id: 2, slug: 'infra-homelab'}]),
  harnesses: f('pronto', [])
};

const abre = (id, extra) => P.console(ESTADO, U, Object.assign({sessao: id}, extra || {}));
const SEM_JSON = (t) => assert.ok(!/[{}\[\]]|"[a-z_]+":/.test(t), 'JSON cru na linha: ' + t);

// --- a invariante, nos quatro estados de fatia -----------------------------

teste('fatia ausente: conversa vazia e aviso carregando, sem inventar mensagem', () => {
  const v = P.console({}, U, {sessao: 's-aaaa'});
  assert.deepEqual(v.messages, []);
  assert.match(v.messagesAviso.texto, /carregando/);
  assert.equal(v.messagesAviso.motivo, 'fatia');
  assert.deepEqual(v.models, []);
  assert.equal(v.model, '—');
});

teste('fatia carregando: mesmo aviso, mesmo sem mensagem', () => {
  const v = P.console({eventos: f('carregando', null)}, U, {sessao: 's-aaaa'});
  assert.deepEqual(v.messages, []);
  assert.match(v.messagesAviso.texto, /carregando/);
});

teste('fatia com erro mostra o erro, não "sessão sem eventos"', () => {
  const v = P.console({eventos: f('erro', null, '401 sem token')}, U, {sessao: 's-aaaa'});
  assert.match(v.messagesAviso.texto, /erro ao ler conversa: 401 sem token/);
  assert.notEqual(v.messagesAviso.motivo, 'sem-eventos');
  assert.deepEqual(v.messages, []);
});

teste('fatia vazia com sessão aberta: sessão sem eventos, não carregando', () => {
  const v = P.console({eventos: f('vazio', [])}, U, {sessao: 's-aaaa'});
  assert.equal(v.messagesAviso.motivo, 'sem-eventos');
  assert.doesNotMatch(v.messagesAviso.texto, /carregando|erro/);
});

// --- sem sessão escolhida vs sessão sem eventos ----------------------------

teste('sem sessão escolhida e sessão sem eventos são casos diferentes', () => {
  const nenhuma = P.console(ESTADO, U, {});
  const vazia = abre('s-vazia');
  assert.equal(nenhuma.messagesAviso.motivo, 'sem-sessao');
  assert.equal(vazia.messagesAviso.motivo, 'sem-eventos');
  assert.match(nenhuma.messagesAviso.texto, /nenhuma sessão escolhida/);
  assert.match(vazia.messagesAviso.texto, /sessão sem eventos/);
  assert.notEqual(nenhuma.messagesAviso.texto, vazia.messagesAviso.texto);
  assert.deepEqual(nenhuma.messages, []);
  assert.deepEqual(vazia.messages, []);
  assert.equal(nenhuma.th.title, 'nenhuma sessão');
  assert.equal(vazia.th.id, 's-vazia', 'a sessão sem eventos continua identificada no cabeçalho');
});

teste('sem sessão escolhida não vaza evento nenhum, mesmo com a fatia cheia', () => {
  assert.deepEqual(P.console(ESTADO, U, {}).messages, []);
});

// --- filtro por sessão -----------------------------------------------------

teste('evento de outra sessão não entra na transcrição', () => {
  const v = abre('s-aaaa');
  const texto = JSON.stringify(v.messages);
  assert.ok(!/OUTRA SESSÃO/.test(texto), 'vazou evento de s-bbbb');
  const w = abre('s-bbbb');
  assert.ok(/TAREFA DA OUTRA SESSÃO/.test(JSON.stringify(w.messages)));
  assert.ok(!/Implementar o painel|testes verdes/.test(JSON.stringify(w.messages)), 'vazou evento de s-aaaa');
});

teste('transcrição sai em ordem cronológica, apesar do feed vir do mais novo', () => {
  const v = abre('s-aaaa');
  assert.equal(v.messages[0].isUser, true);
  assert.match(v.messages[0].text, /^Implementar o painel/);
  const ultimo = v.messages[v.messages.length - 1];
  assert.match(ultimo.text, /sessão encerrada/);
});

teste('o mesmo evento chegando duas vezes (carga e /ws) aparece uma vez', () => {
  const dup = Object.assign({}, ESTADO, {eventos: f('pronto', EVENTOS.concat([EVENTOS[2]]))});
  const v = P.console(dup, U, {sessao: 's-aaaa'});
  assert.equal(v.messages.filter((m) => m.isAgent).length, 1);
});

// --- cada tipo sai legível -------------------------------------------------

teste('prompt é fala do usuário; message é fala do agente', () => {
  const v = abre('s-aaaa');
  const user = v.messages.find((m) => m.isUser && m.text === 'rode os testes');
  assert.ok(user, 'prompt vira isUser');
  const agente = v.messages.find((m) => m.isAgent);
  assert.equal(agente.text, 'Pronto, testes verdes.');
  assert.equal(agente.streaming, false, 'o daemon não diz que está escrevendo');
});

teste('task do session_start vira a primeira fala do usuário', () => {
  const v = abre('s-bbbb');
  assert.equal(v.messages[0].isUser, true);
  assert.equal(v.messages[0].text, 'TAREFA DA OUTRA SESSÃO');
});

teste('Pre e Post da mesma chamada viram uma etapa só, com saída e duração', () => {
  const v = abre('s-aaaa');
  const bash = v.messages.filter((m) => m.isTool && m.tool === 'Bash' && m.args === 'uv run pytest -q');
  assert.equal(bash.length, 1, 'Pre+Post duplicaram a etapa');
  assert.equal(bash[0].result, 'ok');
  assert.equal(bash[0].ms, '189ms');
  assert.equal(bash[0].output, '305 passed\nlinha2');
  assert.equal(bash[0].expanded, false);
  assert.equal(bash[0].chev, '▸');
  SEM_JSON(bash[0].args);
});

teste('ferramenta com erro sai como erro, e sem resposta sai como sem resultado', () => {
  const v = abre('s-aaaa');
  const erro = v.messages.find((m) => m.isTool && m.args === 'false');
  assert.equal(erro.result, 'erro');
  assert.equal(erro.sColor, U.C.yel);
  const aberta = v.messages.find((m) => m.isTool && m.tool === 'Read');
  assert.equal(aberta.result, 'sem resultado', 'chamada sem Post não pode virar ok');
  assert.equal(aberta.ms, '—');
  assert.equal(aberta.output, '—');
  assert.equal(aberta.sColor, U.C.off);
  assert.equal(aberta.args, '/x/sem-resposta.py');
});

teste('lea-agent: call e result sem id são ligados por nome', () => {
  const v = abre('s-cccc');
  const tools = v.messages.filter((m) => m.isTool);
  assert.equal(tools.length, 1);
  assert.equal(tools[0].tool, 'bash');
  assert.equal(tools[0].args, 'ls');
  assert.equal(tools[0].result, 'ok');
  assert.equal(tools[0].output, 'saída do agente');
});

teste('etapa de ferramenta respeita o estado de expansão da interface', () => {
  const v = abre('s-aaaa');
  const id = v.messages.find((m) => m.isTool && m.tool === 'Bash').id;
  const w = abre('s-aaaa', {expandidos: {[id]: true}});
  const aberta = w.messages.find((m) => m.id === id);
  assert.equal(aberta.expanded, true);
  assert.equal(aberta.chev, '▾');
});

teste('skill, memória, cron e alerta saem como linhas legíveis', () => {
  const v = abre('s-aaaa');
  const texto = (re) => v.messages.find((m) => m.isSys && re.test(m.text));
  assert.ok(texto(/^skill "backup-restic" v1\.2$/));
  assert.ok(texto(/^contexto compactado$/));
  assert.ok(texto(/^cron: consolidar sessões$/));
  const alerta = texto(/liberado em sessão autônoma: git push origin main/);
  assert.ok(alerta);
  assert.equal(alerta.color, U.C.yel);
});

teste('fim de sessão mostra o handoff', () => {
  const v = abre('s-aaaa');
  const fim = v.messages[v.messages.length - 1];
  assert.equal(fim.text, 'sessão encerrada · handoff hf-0x3e61');
});

teste('nenhuma linha da transcrição sai com JSON cru', () => {
  [abre('s-aaaa'), abre('s-bbbb'), abre('s-cccc')].forEach((v) => {
    v.messages.forEach((m) => { if (!m.isTool) SEM_JSON(m.text); else SEM_JSON(m.args); });
  });
});

teste('Stop sem texto vira "turno encerrado", não mensagem do agente vazia', () => {
  const so = f('pronto', [{id: 1, at: '2026-12-13T10:00:00+00:00', session_id: 's-x', type: 'message',
    payload: {hook: 'Stop', hook_event_name: 'Stop'}}]);
  const v = P.console({eventos: so}, U, {sessao: 's-x'});
  assert.equal(v.messages.length, 1);
  assert.equal(v.messages[0].isAgent, undefined);
  assert.equal(v.messages[0].text, 'turno encerrado');
});

teste('session_end com última mensagem do agente mostra a fala e o encerramento', () => {
  const ev = f('pronto', [{id: 1, at: '2026-12-13T10:00:00+00:00', session_id: 's-x', type: 'session_end',
    payload: {hook: 'Stop', last_assistant_message: 'Fechei.'}}]);
  const v = P.console({eventos: ev}, U, {sessao: 's-x'});
  assert.equal(v.messages[0].isAgent, true);
  assert.equal(v.messages[0].text, 'Fechei.');
  assert.equal(v.messages[1].text, 'sessão encerrada');
});

// --- cabeçalho -------------------------------------------------------------

teste('cabeçalho vem da sessão: harness, projeto, status e título', () => {
  const v = abre('s-aaaa');
  assert.equal(v.th.hCode, 'CC');
  assert.equal(v.th.id, 's-aaaa');
  assert.equal(v.th.proj, 'lea-core');
  assert.equal(v.th.sLabel, 'ATIVA');
  assert.equal(v.th.isLive, true);
  assert.equal(v.th.title, 'Implementar o painel', 'título é a primeira linha da tarefa');
  assert.equal(abre('s-bbbb').th.isLive, false);
  assert.equal(abre('s-bbbb').th.proj, 'infra-homelab', 'projeto vem da sessão aberta');
});

teste('sessão que não está na fatia não inventa harness nem projeto', () => {
  const v = abre('s-fantasma');
  assert.equal(v.th.proj, '—');
  assert.equal(v.th.sLabel, 'SEMDADO');
  assert.equal(v.th.isLive, false);
  assert.equal(v.th.aviso, 'sessão não encontrada');
});

// --- memória injetada ------------------------------------------------------

teste('memória injetada: só o resumo que o daemon registrou, nenhum slug inventado', () => {
  const v = abre('s-aaaa');
  assert.deepEqual(v.injected, []);
  assert.equal(v.injectedAviso.texto, '2 página(s) · 2034 tokens');
  const sem = abre('s-bbbb');
  assert.deepEqual(sem.injected, []);
  assert.match(sem.injectedAviso.texto, /sem registro de memória injetada/);
});

// --- seletor de modelo -----------------------------------------------------

teste('modelo sem preço configurado sai com traço, nunca com preço', () => {
  const v = abre('s-aaaa');
  assert.ok(v.models.length >= 2);
  v.models.forEach((m) => {
    assert.equal(m.meta, '—', m.name + ' não pode ter preço sem rota que o informe');
    assert.ok(!/R\$|\/1k|\d+k/.test(m.meta));
  });
});

teste('modelos listados são os que o daemon viu, e o da sessão é o corrente', () => {
  const v = abre('s-aaaa');
  assert.deepEqual(v.models.map((m) => m.name).sort(), ['claude-opus-5', 'claude-sonnet-5']);
  assert.equal(v.model, 'claude-opus-5', 'o modelo é o da sessão aberta, não o da outra');
  assert.equal(abre('s-bbbb').model, 'claude-sonnet-5');
  assert.equal(v.models.find((m) => m.name === 'claude-opus-5').atual, true);
  assert.notEqual(v.models.find((m) => m.name === 'claude-opus-5').bg, 'transparent');
});

teste('modelo escolhido na interface vence o da sessão, mesmo fora da lista', () => {
  const v = abre('s-aaaa', {modelo: 'qwen-local'});
  assert.equal(v.model, 'qwen-local');
  assert.ok(v.models.some((m) => m.name === 'qwen-local' && m.meta === '—'));
});

teste('sem modelo conhecido: lista vazia e traço, nunca um modelo de mentira', () => {
  const v = P.console({}, U, {});
  assert.deepEqual(v.models, []);
  assert.equal(v.model, '—');
  assert.match(v.modelsAviso.texto, /nenhum modelo conhecido/);
});

// --- estado de interface repassado -----------------------------------------

teste('rascunho e seletor aberto passam como estão', () => {
  const v = abre('s-aaaa', {rascunho: '/skill ', modeloAberto: true});
  assert.equal(v.input, '/skill ');
  assert.equal(v.modelOpen, true);
  const w = abre('s-aaaa');
  assert.equal(w.input, '');
  assert.equal(w.modelOpen, false);
});

teste('o mapeador não muta o estado recebido', () => {
  const antes = JSON.stringify(ESTADO);
  abre('s-aaaa');
  assert.equal(JSON.stringify(ESTADO), antes);
});

console.log('\n' + feitos + ' testes do Console');
