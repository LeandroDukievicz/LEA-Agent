// Exercita o mapeador da tela Histórico & Handoffs no node, sem navegador e
// sem daemon. Roda pelo pytest em tests/unit/test_paineis.py.
//
// O protótipo calculava "aguardando" como `3 - claimed` e filtrava uma lista
// fixa de cinco harnesses. Estes testes defendem o contrário: o número vem do
// daemon, e o harness que a interface não conhece continua na lista.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/sessoes.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});
const mapa = (estado, opcoes) => P.sessoes(estado, U, Object.assign({agora: AGORA}, opcoes || {}));

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// --- os quatro estados de fatia -----------------------------------------

teste('estado vazio não inventa sessão, handoff nem contagem', () => {
  const v = mapa({});
  assert.deepEqual(v.sessions, []);
  assert.deepEqual(v.handoffs, []);
  assert.equal(v.pendingCount, '—');
  assert.match(v.sessionsAviso.texto, /carregando/);
  assert.match(v.handoffsAviso.texto, /carregando/);
});

teste('carregando é diferente de vazio e de erro', () => {
  const carregando = mapa({sessoes: f('carregando', null), handoffs: f('carregando', null)});
  const vazio = mapa({sessoes: f('vazio', []), handoffs: f('vazio', [])});
  const pronto = mapa({sessoes: f('pronto', []), handoffs: f('pronto', [])});
  const erro = mapa({sessoes: f('erro', null, 'timeout'), handoffs: f('erro', null, 'timeout')});
  const textos = [carregando, vazio, pronto, erro].map((v) => v.sessionsAviso.texto);
  assert.equal(new Set(textos).size, 4, 'os quatro estados precisam dizer coisas diferentes: ' + textos.join(' | '));
  assert.match(carregando.sessionsAviso.texto, /carregando/);
  assert.match(erro.sessionsAviso.texto, /erro ao ler sessões: timeout/);
  assert.match(pronto.sessionsAviso.texto, /nenhuma sessão registrada/);
  assert.match(pronto.handoffsAviso.texto, /nenhum handoff pendente/);
  assert.match(erro.handoffsAviso.texto, /erro ao ler handoffs: timeout/);
});

teste('erro não vira lista vazia nem contagem zero', () => {
  const v = mapa({
    sessoes: f('erro', null, '401 sem token'),
    handoffs: f('erro', null, '401 sem token'),
    contadores: f('erro', null, '401 sem token')
  });
  assert.equal(v.pendingCount, '—', 'erro não pode virar 0 aguardando');
  assert.notEqual(v.pendingCount, 0);
  assert.equal(v.sessionsAviso.vazio, true);
  assert.match(v.sessionsAviso.texto, /401 sem token/);
  assert.doesNotMatch(v.handoffsAviso.texto, /nenhum handoff/, 'erro não pode dizer "nenhum handoff"');
});

teste('handoffs com erro usa o contador do daemon, e sem ele mostra traço', () => {
  const com = mapa({handoffs: f('erro', null, 'x'), contadores: f('pronto', {handoffs_pending: 4})});
  assert.equal(com.pendingCount, 4);
  const sem = mapa({handoffs: f('erro', null, 'x'), contadores: f('pronto', {})});
  assert.equal(sem.pendingCount, '—');
});

// --- dados reais --------------------------------------------------------

const ESTADO = {
  sessoes: f('pronto', [
    {id: 's-cc1', harness: 'claude-code', project_id: 1, status: 'active', started_at: '2026-12-13T15:43:00+00:00',
     task: 'Implementar o painel\n\nlinha longa que não deve aparecer', tokens_in: 700000, tokens_out: 142000, cost_brl: 3.5, branch: 'feat/painel'},
    {id: 's-cc2', harness: 'claude-code', project_id: 1, status: 'ended', started_at: '2026-12-13T10:00:00+00:00',
     ended_at: '2026-12-13T11:40:00+00:00', task: 'Formato v2', tokens_in: 0, tokens_out: 0, cost_brl: 0},
    {id: 's-cx1', harness: 'codex', project_id: 2, status: 'handoff', started_at: '2026-12-13T12:00:00+00:00',
     ended_at: '2026-12-13T12:34:00+00:00', task: null, tokens_in: 10, tokens_out: 5},
    {id: 's-xx1', harness: 'harness-novo', project_id: null, status: 'paused', started_at: '2026-12-13T14:00:00+00:00', task: 'sessão estranha'}
  ]),
  projetos: f('pronto', [{id: 1, slug: 'lea-core'}, {id: 2, slug: 'infra'}]),
  contadores: f('pronto', {handoffs_pending: 9}),
  handoffs: f('pronto', [
    {id: 'hf-a', status: 'pending', title: 'Backup restic\n\ncorpo do prompt', session_id: 's-cx1', project_id: 2,
     created_at: '2026-12-13T16:20:00+00:00', stopped_at: 'Script ajustado.', failed: 'Prune travou.',
     open_items: ['rodar unlock', 'agendar prune'], cited_pages: ['a', 'b'], suggested_harness: 'claude-code'},
    {id: 'hf-b', status: 'pending', title: 'Rate limit', session_id: 's-gone', project_id: 1,
     created_at: '2026-12-13T13:47:00+00:00', stopped_at: '', failed: null, open_items: [], cited_pages: []},
    {id: 'hf-c', status: 'claimed', title: 'Já assumido', session_id: 's-cc2', project_id: 1,
     created_at: '2026-12-13T09:00:00+00:00', claimed_by_session_id: 's-cc1', cited_pages: []},
    {id: 'hf-d', status: 'done', title: 'Concluído', session_id: 's-cc2', project_id: 1, created_at: '2026-12-12T09:00:00+00:00'}
  ])
};

const ids = (v) => v.sessions.map((s) => s.id);

teste('filtro ALL mostra todas, mais novas primeiro', () => {
  const v = mapa(ESTADO, {filtro: 'ALL'});
  assert.deepEqual(ids(v), ['s-cc1', 's-xx1', 's-cx1', 's-cc2']);
});

teste('filtro por harness mostra só aquele harness', () => {
  assert.deepEqual(ids(mapa(ESTADO, {filtro: 'CC'})), ['s-cc1', 's-cc2']);
  assert.deepEqual(ids(mapa(ESTADO, {filtro: 'CX'})), ['s-cx1']);
});

teste('filtro sem sessões diz o motivo em vez de cair em "carregando"', () => {
  const v = mapa(ESTADO, {filtro: 'GM'});
  assert.deepEqual(v.sessions, []);
  assert.match(v.sessionsAviso.texto, /nenhuma sessão de GM \(4 em outros harnesses\)/);
});

teste('sessão de harness desconhecido continua visível, com crachá neutro', () => {
  const v = mapa(ESTADO, {filtro: 'ALL'});
  const s = v.sessions.find((x) => x.id === 's-xx1');
  assert.ok(s, 'harness que a interface não conhece não pode sumir');
  assert.equal(s.hCode, 'HA');
  assert.equal(s.agent, 'harness-novo');
  // E ganha botão de filtro próprio, para dar para isolá-lo.
  const botao = v.sessFilters.find((b) => b.filtro === 'HA');
  assert.ok(botao);
  assert.equal(botao.n, 1);
  assert.deepEqual(ids(mapa(ESTADO, {filtro: 'HA'})), ['s-xx1']);
});

teste('botões de filtro: um por harness presente, o ativo marcado', () => {
  const v = mapa(ESTADO, {filtro: 'CX'});
  assert.deepEqual(v.sessFilters.map((b) => b.filtro), ['ALL', 'CC', 'CX', 'HA']);
  assert.deepEqual(v.sessFilters.filter((b) => b.ativo).map((b) => b.filtro), ['CX']);
  assert.equal(v.sessFilters[0].label, 'TODOS');
  assert.equal(v.sessFilters[1].n, 2);
});

teste('filtro ativo sem sessões continua com botão, para dar para voltar', () => {
  const v = mapa(ESTADO, {filtro: 'GM'});
  const botao = v.sessFilters.find((b) => b.filtro === 'GM');
  assert.ok(botao, 'sem o botão ativo a tela fica sem indicar qual filtro a esvaziou');
  assert.equal(botao.ativo, true);
  assert.equal(botao.n, 0);
});

teste('campos da sessão: duração, projeto, resumo de uma linha', () => {
  const v = mapa(ESTADO);
  const viva = v.sessions.find((x) => x.id === 's-cc1');
  assert.equal(viva.dur, '47m', 'sessão viva conta até agora');
  assert.equal(viva.project, 'lea-core');
  assert.equal(viva.summary, 'Implementar o painel');
  assert.equal(viva.sLabel, 'ATIVA');
  assert.match(viva.meta, /842k tokens/);
  const morta = v.sessions.find((x) => x.id === 's-cc2');
  assert.equal(morta.dur, '1h40', 'sessão encerrada conta até ended_at, não até agora');
  assert.equal(morta.meta, 'handoff hf-c', 'sem tokens nem custo só sobra o que existe');
  assert.equal(v.sessions.find((x) => x.id === 's-xx1').meta, '—', 'sem nada para dizer, traço');
  const semTask = v.sessions.find((x) => x.id === 's-cx1');
  assert.equal(semTask.summary, '—');
  assert.match(semTask.meta, /handoff hf-a/);
  assert.equal(v.sessions.find((x) => x.id === 's-xx1').project, '—');
});

teste('sessão encerrada sem ended_at não ganha duração inventada', () => {
  const v = mapa({sessoes: f('pronto', [{id: 's-1', harness: 'codex', status: 'ended', started_at: '2026-12-13T10:00:00+00:00'}])});
  assert.equal(v.sessions[0].dur, '—');
});

// --- handoffs -----------------------------------------------------------

teste('handoff reivindicado sai diferente de pendente', () => {
  const sem = mapa(ESTADO).handoffs.find((h) => h.id === 'hf-a');
  const com = mapa(ESTADO, {reivindicados: {'hf-a': '16:31'}}).handoffs.find((h) => h.id === 'hf-a');
  assert.equal(sem.isOpen, true);
  assert.equal(sem.isClaimed, false);
  assert.equal(sem.opacity, 1);
  assert.equal(com.isOpen, false);
  assert.equal(com.isClaimed, true);
  assert.equal(com.opacity, 0.55);
  assert.match(com.claimedBy, /ASSUMIDO · 16:31/);
  assert.notEqual(com.border, sem.border);
});

teste('reivindicados aceita lista de ids também', () => {
  const h = mapa(ESTADO, {reivindicados: ['hf-b']}).handoffs.find((x) => x.id === 'hf-b');
  assert.equal(h.isClaimed, true);
});

teste('handoff já assumido no daemon aparece assumido, com quem assumiu', () => {
  const h = mapa(ESTADO).handoffs.find((x) => x.id === 'hf-c');
  assert.equal(h.isClaimed, true);
  assert.equal(h.isOpen, false);
  assert.equal(h.claimedBy, 'ASSUMIDO POR CLAUDE-CODE · s-cc1');
});

teste('handoff concluído não entra na lista de pendentes', () => {
  assert.ok(!mapa(ESTADO).handoffs.some((h) => h.id === 'hf-d'));
});

teste('pendentes vêm antes dos assumidos', () => {
  const v = mapa(ESTADO);
  assert.deepEqual(v.handoffs.map((h) => h.id), ['hf-a', 'hf-b', 'hf-c']);
  const v2 = mapa(ESTADO, {reivindicados: {'hf-a': 'x'}});
  assert.deepEqual(v2.handoffs.map((h) => h.id), ['hf-b', 'hf-a', 'hf-c']);
});

teste('pendingCount sai do daemon e desconta o reivindicado, sem partir de constante', () => {
  assert.equal(mapa(ESTADO).pendingCount, 2);
  assert.equal(mapa(ESTADO, {reivindicados: {'hf-a': 'x'}}).pendingCount, 1);
  assert.equal(mapa(ESTADO, {reivindicados: {'hf-a': 'x', 'hf-b': 'x'}}).pendingCount, 0);
  // Lista vinda do daemon com cinco pendentes: o número acompanha, não é 3.
  const cinco = {handoffs: f('pronto', [1, 2, 3, 4, 5].map((n) => ({id: 'h' + n, status: 'pending', title: 't', created_at: '2026-12-13T10:00:00+00:00'})))};
  assert.equal(mapa(cinco).pendingCount, 5);
  // Lista pronta e vazia é zero de verdade.
  assert.equal(mapa({handoffs: f('pronto', [])}).pendingCount, 0);
});

teste('handoff mostra título de uma linha, origem, projeto e traços onde falta dado', () => {
  const v = mapa(ESTADO);
  const a = v.handoffs.find((h) => h.id === 'hf-a');
  assert.equal(a.title, 'Backup restic');
  assert.equal(a.from, 'codex · s-cx1');
  assert.equal(a.project, 'infra');
  assert.equal(a.when, 'há 10min');
  assert.equal(a.pages, 'cita 2 páginas · sugerido: claude-code');
  assert.deepEqual(a.open, ['rodar unlock', 'agendar prune']);
  assert.equal(a.handoffId, 'hf-a');
  assert.equal(a.projectId, 2);
  assert.equal(a.hCode, 'CX');
  const b = v.handoffs.find((h) => h.id === 'hf-b');
  assert.equal(b.stopped, '—');
  assert.equal(b.failed, '—');
  assert.equal(b.from, 's-gone', 'sessão de origem fora da lista: mostra o id, não inventa harness');
  assert.equal(b.hCode, '??');
  assert.equal(b.pages, 'sem páginas citadas');
});

teste('ferramentas concluídas entram na meta da sessão de CLI', () => {
  // Em sessão de CLI a meta ficava inteira em traço: tokens só existem em
  // sessão do lea-agent. Ferramentas concluídas é o único número que o daemon
  // tem sobre uma sessão de CLI, e ele vem do PostToolUse -- contar o
  // `type = 'tool_call'` daria mais que o dobro, porque o PreToolUse cai no
  // mesmo tipo.
  const estado = Object.assign({}, ESTADO, {
    sessoes: f('pronto', [
      {id: 's-f1', harness: 'codex', status: 'ended', started_at: '2026-12-13T15:00:00Z',
       ended_at: '2026-12-13T15:30:00Z', task: 'rodar', tool_calls: 20,
       tokens_in: 0, tokens_out: 0, cost_brl: 0},
      {id: 's-f2', harness: 'codex', status: 'ended', started_at: '2026-12-13T14:00:00Z',
       ended_at: '2026-12-13T14:30:00Z', task: 'rodar', tool_calls: 1,
       tokens_in: 0, tokens_out: 0, cost_brl: 0},
      {id: 's-f3', harness: 'codex', status: 'ended', started_at: '2026-12-13T13:00:00Z',
       ended_at: '2026-12-13T13:30:00Z', task: 'rodar', tool_calls: 0,
       tokens_in: 0, tokens_out: 0, cost_brl: 0}
    ])
  });
  const v = mapa(estado);
  const porId = (id) => v.sessions.find((x) => x.id === id);
  assert.match(porId('s-f1').meta, /20 ferramentas/);
  assert.match(porId('s-f2').meta, /\b1 ferramenta\b/, 'uma só não vira "1 ferramentas"');
  assert.equal(porId('s-f3').meta, '—', 'zero ferramenta não vira "0 ferramentas"');
});

console.log('\n' + feitos + ' testes de Histórico & Handoffs');
