// Exercita o mapeador da tela Projetos no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py.
//
// O protótipo mostrava por projeto um commit "a3f9c12 · há 2h", contagem de
// páginas e uso de contexto por sessão. O daemon não sabe nenhum dos três: o
// que estes testes defendem é que continuam traço, e que fatia que não chegou
// mostra o estado dela em vez de "nenhum agente".
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/projetos.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

const mapa = (estado, sel) => P.projetos(estado, U, {agora: AGORA, selecionado: sel});

// --- a invariante, nos quatro estados de fatia ---------------------------

teste('estado vazio (nada chegou) não inventa projeto nem diz "nenhum agente"', () => {
  const v = mapa({}, 'lea-core');
  assert.deepEqual(v.projList, []);
  assert.deepEqual(v.running, []);
  assert.equal(v.projCount, '—');
  assert.equal(v.P.id, '—');
  assert.equal(v.P.commit, '—');
  assert.equal(v.noRunning, false, 'sem projeto não há "nenhum agente rodando neste projeto"');
  assert.match(v.projetosAviso.texto, /carregando projetos/);
});

teste('projetos carregando, com sessões já prontas, continua sem inventar', () => {
  const v = mapa({projetos: f('carregando', null), sessoes: f('pronto', [])}, 'lea-core');
  assert.deepEqual(v.projList, []);
  assert.match(v.projetosAviso.texto, /carregando/);
  assert.equal(v.noRunning, false);
});

teste('fatia de projetos com erro mostra o erro, não lista zerada', () => {
  const v = mapa({projetos: f('erro', null, '401 sem token'), sessoes: f('pronto', [])}, 'lea-core');
  assert.equal(v.projCount, '—', 'erro não pode virar "0" projetos');
  assert.match(v.projetosAviso.texto, /erro ao ler projetos: 401 sem token/);
  assert.match(v.runningAviso.texto, /erro ao ler projetos: 401 sem token/);
});

teste('fatia de sessões com erro não vira "nenhum agente rodando"', () => {
  const v = mapa({projetos: f('pronto', [{id: 1, slug: 'lea-core'}]), sessoes: f('erro', null, 'boom')}, 'lea-core');
  assert.equal(v.noRunning, false, 'erro não é ausência de agentes');
  assert.match(v.runningAviso.texto, /erro ao ler sessões: boom/);
  assert.equal(v.projList[0].activeTxt, '—', 'sem sessões lidas a lista não pode dizer "nenhum agente"');
  assert.deepEqual(v.running, []);
});

teste('sessões carregando é diferente de sessões vazias', () => {
  const base = {projetos: f('pronto', [{id: 1, slug: 'lea-core'}])};
  const carregando = mapa(Object.assign({sessoes: f('carregando', null)}, base), 'lea-core');
  const pronta = mapa(Object.assign({sessoes: f('pronto', [])}, base), 'lea-core');
  assert.match(carregando.runningAviso.texto, /carregando/);
  assert.match(pronta.runningAviso.texto, /nenhum agente rodando neste projeto/);
  assert.equal(carregando.noRunning, false);
  assert.equal(pronta.noRunning, true);
});

teste('fatia de projetos "vazio" mostra o aviso de vazio', () => {
  const v = mapa({projetos: f('vazio', []), sessoes: f('pronto', [])}, null);
  assert.deepEqual(v.projList, []);
  assert.match(v.projetosAviso.texto, /sem projetos/);
});

// --- dados reais ---------------------------------------------------------

const ESTADO = {
  projetos: f('pronto', [
    {id: 1, slug: 'lea-core', name: 'lea-core', path: '/home/x/LEA', remote: 'https://github.com/x/LEA.git',
     branch: 'main', language: 'Python', autonomy: true},
    {id: 2, slug: 'sem-nada', name: 'sem-nada', path: '/home/x/sem', remote: null, branch: null, language: null},
    {id: 3, slug: 'so-morta', name: 'so-morta', path: '/home/x/morta', remote: null, branch: 'dev', language: 'Go'}
  ]),
  sessoes: f('pronto', [
    {id: 's-velha', project_id: 1, harness: 'claude-code', status: 'active', mode: 'interactive', branch: 'feat/a',
     started_at: '2026-12-13T15:00:00+00:00', task: 'tarefa velha', tokens_in: 1000, tokens_out: 500},
    {id: 's-nova', project_id: 1, harness: 'codex', status: 'paused', mode: 'autonomous', branch: null,
     started_at: '2026-12-13T16:00:00+00:00', task: null, tokens_in: null, tokens_out: null},
    // Sessão mais recente do projeto 1, mas encerrada: não pode aparecer nem contar.
    {id: 's-morta', project_id: 1, harness: 'agy', status: 'ended', mode: 'interactive', branch: 'x',
     started_at: '2026-12-13T16:20:00+00:00', task: 'já acabou', tokens_in: 9, tokens_out: 9},
    {id: 's-morta3', project_id: 3, harness: 'claude-code', status: 'error', started_at: '2026-12-13T16:00:00+00:00'},
    {id: 's-sem-projeto', project_id: null, harness: 'claude-code', status: 'active', started_at: '2026-12-13T16:00:00+00:00'}
  ]),
  handoffs: f('pronto', [
    {id: 'hf-feito', project_id: 1, status: 'done', title: 'já resolvido', created_at: '2026-12-13T16:25:00+00:00'},
    {id: 'hf-velho', project_id: 1, status: 'pending', title: 'Rate limit no MCP', created_at: '2026-12-12T10:00:00+00:00'},
    {id: 'hf-outro', project_id: 2, status: 'claimed', title: 'assumido', created_at: '2026-12-12T10:00:00+00:00'}
  ])
};

teste('só sessão viva aparece rodando, a mais nova primeiro', () => {
  const v = mapa(ESTADO, 'lea-core');
  assert.deepEqual(v.running.map((r) => r.id), ['s-nova', 's-velha'],
    'encerrada fora; pausada dentro; ordem da mais nova para a mais velha');
  assert.equal(v.projList[0].activeTxt, '2 agentes ativos');
  assert.equal(v.projList[0].badges.length, 2);
});

teste('sessão encerrada ou com erro não faz o projeto parecer ocupado', () => {
  const v = mapa(ESTADO, 'so-morta');
  assert.deepEqual(v.running, []);
  assert.equal(v.noRunning, true);
  assert.equal(v.projList[2].activeTxt, 'nenhum agente');
  assert.deepEqual(v.projList[2].badges, []);
});

teste('projeto sem sessão nenhuma: vazio honesto, painel direito inteiro', () => {
  const v = mapa(ESTADO, 'sem-nada');
  assert.equal(v.P.id, 'sem-nada');
  assert.deepEqual(v.running, []);
  assert.equal(v.noRunning, true);
  assert.match(v.runningAviso.texto, /nenhum agente rodando neste projeto/);
  assert.equal(v.projList[1].activeTxt, 'nenhum agente');
  assert.equal(v.P.branch, '—');
  assert.equal(v.P.remote, '—');
  assert.equal(v.P.lang, '—');
});

teste('sessão de outro projeto ou sem projeto não vaza para o selecionado', () => {
  const v = mapa(ESTADO, 'lea-core');
  assert.ok(!v.running.some((r) => r.id === 's-sem-projeto' || r.id === 's-morta3'));
});

teste('projeto selecionado que não existe mais cai no primeiro e avisa', () => {
  const v = mapa(ESTADO, 'apagado');
  assert.equal(v.P.id, 'lea-core');
  assert.equal(v.selecaoCaiu, true, 'a tela tem que saber que a seleção não era aquela');
  const ok = mapa(ESTADO, 'lea-core');
  assert.equal(ok.selecaoCaiu, false);
  const semSelecao = mapa(ESTADO, null);
  assert.equal(semSelecao.selecaoCaiu, false, 'sem seleção ainda não é seleção perdida');
  assert.equal(semSelecao.P.id, 'lea-core');
});

teste('seleção em lista vazia não quebra', () => {
  const v = mapa({projetos: f('pronto', []), sessoes: f('pronto', [])}, 'lea-core');
  assert.equal(v.P.id, '—');
  assert.equal(v.noRunning, false);
  assert.equal(v.selecaoCaiu, false);
});

teste('a seleção marca só o projeto escolhido, por slug ou por id numérico', () => {
  const porSlug = mapa(ESTADO, 'sem-nada');
  assert.equal(porSlug.projList[1].border, U.C.cyan);
  assert.notEqual(porSlug.projList[0].border, U.C.cyan);
  const porId = mapa(ESTADO, 2);
  assert.equal(porId.P.id, 'sem-nada');
});

teste('campos que o daemon não tem continuam traço, em todos os projetos', () => {
  const v = mapa(ESTADO, 'lea-core');
  v.projList.concat([v.P]).forEach((p) => {
    assert.equal(p.commit, '—', 'o daemon não guarda o último commit');
    assert.equal(p.pages, '—', 'o daemon não conta páginas por projeto');
  });
  v.running.forEach((r) => {
    assert.ok(!/\d+%/.test(r.ctxBar), 'contexto não é medido; não pode sair porcentagem: ' + r.ctxBar);
    assert.ok(!/▮/.test(r.ctxBar), 'nem barra preenchida');
  });
});

teste('campos reais aparecem: remoto sem envoltório, branch, linguagem', () => {
  const v = mapa(ESTADO, 'lea-core');
  assert.equal(v.P.remote, 'github.com/x/LEA');
  assert.equal(v.P.branch, 'main');
  assert.equal(v.P.lang, 'Python');
  assert.equal(v.P.path, '/home/x/LEA');
  assert.equal(v.P.projetoId, 1, 'alvo do clique');
});

teste('handoff é só o pendente do próprio projeto', () => {
  const v = mapa(ESTADO, 'lea-core');
  assert.equal(v.P.hasHandoff, true);
  assert.equal(v.P.handoff, 'hf-velho', 'o feito, mais recente, não conta');
  assert.equal(v.P.handoffTitle, 'Rate limit no MCP');
  assert.equal(v.projList[1].hasHandoff, false, 'handoff claimed de outro projeto não conta');
});

teste('linha de sessão: tarefa e branch ausentes viram traço, tokens somam', () => {
  const v = mapa(ESTADO, 'lea-core');
  const nova = v.running[0];
  assert.equal(nova.task, '—');
  assert.equal(nova.branch, '—');
  assert.equal(nova.tokens, '—', 'tokens nulos não são zero');
  assert.equal(nova.isPaused, true);
  assert.equal(nova.notPaused, false);
  assert.equal(nova.sessao, 's-nova');
  assert.equal(nova.hCode, 'CX');
  const velha = v.running[1];
  assert.equal(velha.tokens, '2k');
  assert.equal(velha.task, 'tarefa velha');
  assert.equal(velha.up, '1h30');
  assert.equal(velha.status, 'ATIVA');
  assert.equal(velha.isPaused, false);
});

console.log('\n' + feitos + ' testes do Projetos');
