// Exercita o mapeador da tela Skills no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py.
//
// A invariante: fatia que não chegou vira traço e aviso; erro nunca vira lista
// vazia; taxa de sucesso só existe quando há execução para calcular.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/skills.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});
const nomes = (v) => v.skills.map((k) => k.name).sort();

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// Origens e evolução misturadas de propósito: cada filtro pega um subconjunto
// diferente e nenhum pega tudo, então tirar um filtro derruba o teste dele.
const LISTA = [
  {name: 'auto-evoluida', origem: 'auto', version: '1.4', description: 'a', execucoes: 10, sucessos: 9,
   evoluiu_em: '2026-12-13T10:30:00+00:00',
   versoes: [{version: '1.4', reason: 'agrupa', created_at: '2026-12-13T10:30:00+00:00'},
             {version: '1.3', reason: 'ignora bots', created_at: '2026-12-10T10:30:00+00:00'}]},
  {name: 'auto-parada', origem: 'auto', version: '1.0', execucoes: 4, sucessos: 4,
   versoes: [{version: '1.0', reason: 'criada', created_at: '2026-12-01T10:30:00+00:00'}]},
  {name: 'manual-evoluida', origem: 'manual', version: '2.0', execucoes: 0, sucessos: 0,
   versoes: [{version: '2.0', reason: 'x', created_at: '2026-12-12T10:30:00+00:00'},
             {version: '1.0', reason: 'y', created_at: '2026-12-01T10:30:00+00:00'}]},
  {name: 'manual-parada', origem: 'manual', version: '1.0', execucoes: null,
   versoes: [{version: '1.0', reason: 'z', created_at: '2026-12-01T10:30:00+00:00'}]}
];
const ESTADO = {skills: f('pronto', LISTA)};
const com = (filtro) => P.skills(ESTADO, U, {agora: AGORA, filtro});

// --- a invariante, nos quatro estados de fatia ---------------------------

teste('estado vazio (nada chegou) não inventa skill nem contagem', () => {
  const v = P.skills({}, U, {agora: AGORA, filtro: 'Todas'});
  assert.deepEqual(v.skills, []);
  assert.match(v.skillsAviso.texto, /carregando/);
  assert.deepEqual(v.resumo, {total: '—', auto: '—', manual: '—', evoluidas: '—'});
});

teste('fatia carregando diz que carrega', () => {
  const v = P.skills({skills: f('carregando', null)}, U, {agora: AGORA, filtro: 'Todas'});
  assert.match(v.skillsAviso.texto, /carregando skills/);
  assert.equal(v.resumo.total, '—');
});

teste('fatia vazia diz que não há skills, e conta traço', () => {
  const v = P.skills({skills: f('vazio', [])}, U, {agora: AGORA, filtro: 'Todas'});
  assert.deepEqual(v.skills, []);
  assert.match(v.skillsAviso.texto, /sem skills/);
  assert.equal(v.resumo.total, '—');
});

teste('fatia com erro mostra o erro e não vira lista vazia', () => {
  const v = P.skills({skills: f('erro', null, '401 sem token')}, U, {agora: AGORA, filtro: 'Todas'});
  assert.match(v.skillsAviso.texto, /erro ao ler skills: 401 sem token/);
  assert.notEqual(v.skillsAviso.texto, 'nenhuma skill cadastrada');
  assert.equal(v.resumo.total, '—', 'erro não pode virar 0 skills');
});

teste('os quatro estados têm avisos distintos entre si', () => {
  const tx = [f('carregando', null), f('vazio', []), f('erro', null, 'x'), f('pronto', [])]
    .map((fa) => P.skills({skills: fa}, U, {agora: AGORA, filtro: 'Todas'}).skillsAviso.texto);
  assert.equal(new Set(tx).size, 4, tx.join(' | '));
});

teste('fatia pronta com lista vazia explica, não fica muda', () => {
  const v = P.skills({skills: f('pronto', [])}, U, {agora: AGORA, filtro: 'Todas'});
  assert.equal(v.skillsAviso.texto, 'nenhuma skill cadastrada');
  assert.equal(v.resumo.total, '0');
});

// --- filtros, com dados que os distinguem --------------------------------

teste('Todas mostra tudo e não tem aviso', () => {
  const v = com('Todas');
  assert.deepEqual(nomes(v), ['auto-evoluida', 'auto-parada', 'manual-evoluida', 'manual-parada']);
  assert.equal(v.skillsAviso.vazio, false);
});

teste('Automáticas só traz origem auto', () => {
  assert.deepEqual(nomes(com('Automáticas')), ['auto-evoluida', 'auto-parada']);
});

teste('Manuais só traz origem manual', () => {
  assert.deepEqual(nomes(com('Manuais')), ['manual-evoluida', 'manual-parada']);
});

teste('Evoluídas traz quem tem mais de uma versão, de qualquer origem', () => {
  assert.deepEqual(nomes(com('Evoluídas')), ['auto-evoluida', 'manual-evoluida']);
});

teste('filtro desconhecido cai em Todas e marca Todas como ativo', () => {
  const v = com('Inexistente');
  assert.equal(v.skills.length, 4);
  assert.equal(v.skillFilters.find((x) => x.filtro === 'Todas').bg, U.C.cyan);
});

teste('filtro ativo é o único com fundo preenchido', () => {
  const v = com('Manuais');
  const ativos = v.skillFilters.filter((x) => x.bg === U.C.cyan).map((x) => x.filtro);
  assert.deepEqual(ativos, ['Manuais']);
  assert.deepEqual(v.skillFilters.map((x) => x.label), ['TODAS', 'AUTOMÁTICAS', 'MANUAIS', 'EVOLUÍDAS']);
});

teste('contagem do cabeçalho é da lista inteira, não do filtro', () => {
  const v = com('Manuais');
  assert.deepEqual(v.resumo, {total: '4', auto: '2', manual: '2', evoluidas: '2'});
});

teste('filtro sem resultado diz isso, e não confunde com fatia vazia', () => {
  const so = {skills: f('pronto', [{name: 'a', origem: 'manual', version: '1.0'}])};
  const v = P.skills(so, U, {agora: AGORA, filtro: 'Automáticas'});
  assert.deepEqual(v.skills, []);
  assert.equal(v.skillsAviso.texto, 'nenhuma skill neste filtro');
});

// --- o que o daemon não tem ----------------------------------------------

teste('skill sem execução nenhuma não ganha taxa de sucesso', () => {
  const v = com('Todas');
  const zero = v.skills.find((k) => k.name === 'manual-evoluida'); // execucoes: 0
  const nula = v.skills.find((k) => k.name === 'manual-parada');   // execucoes: null
  assert.equal(zero.success, '—', '0 execuções não é 0% nem 100%');
  assert.equal(zero.uses, '0×');
  assert.equal(nula.success, '—');
  assert.equal(nula.uses, '—', 'sem contagem é traço, não 0×');
});

teste('taxa de sucesso é calculada de verdade quando há execução', () => {
  const v = com('Todas');
  assert.equal(v.skills.find((k) => k.name === 'auto-evoluida').success, '90%');
  assert.equal(v.skills.find((k) => k.name === 'auto-parada').success, '100%');
});

teste('fatia sem execucoes/sucessos (o que o daemon manda hoje) dá traço em tudo', () => {
  const real = {skills: f('pronto', [{name: 'x', origem: 'auto', version: '1.2', description: 'd', triggers: [], path: '/p', atualizada: '2026-12-13T10:00:00+00:00', execucoes: null, ultima: null}])};
  const k = P.skills(real, U, {agora: AGORA, filtro: 'Todas'}).skills[0];
  assert.equal(k.uses, '—');
  assert.equal(k.success, '—');
  assert.equal(k.spark, '—');
  assert.deepEqual(k.history, []);
  assert.equal(k.evolved, false, 'sem histórico não se afirma que evoluiu');
  assert.equal(k.evolvedWhen, '');
});

teste('sem histórico de versões, Evoluídas explica em vez de dizer "nenhuma"', () => {
  const real = {skills: f('pronto', [{name: 'x', origem: 'auto', version: '9.9'}])};
  const v = P.skills(real, U, {agora: AGORA, filtro: 'Evoluídas'});
  assert.deepEqual(v.skills, []);
  assert.match(v.skillsAviso.texto, /histórico de versões não disponível/);
  assert.equal(v.resumo.evoluidas, '—', 'não sei quantas evoluíram: traço, não 0');
});

teste('origem fora de auto/manual não vira nenhuma das duas', () => {
  const so = {skills: f('pronto', [{name: 'x', origem: 'estranha', version: '1.0'}])};
  assert.equal(P.skills(so, U, {agora: AGORA, filtro: 'Todas'}).skills[0].origin, '? ORIGEM DESCONHECIDA');
  assert.deepEqual(P.skills(so, U, {agora: AGORA, filtro: 'Automáticas'}).skills, []);
  assert.deepEqual(P.skills(so, U, {agora: AGORA, filtro: 'Manuais'}).skills, []);
});

teste('contagem de evoluídas ignora skill de evolução desconhecida', () => {
  const misto = {skills: f('pronto', [
    {name: 'sabe-sim', origem: 'auto', versoes: [{version: '2'}, {version: '1'}]},
    {name: 'sabe-nao', origem: 'auto', versoes: [{version: '1'}]},
    {name: 'nao-sabe', origem: 'auto'}
  ])};
  const v = P.skills(misto, U, {agora: AGORA, filtro: 'Evoluídas'});
  assert.equal(v.resumo.evoluidas, '1');
  assert.deepEqual(nomes(v), ['sabe-sim']);
});

teste('fatia com erro ignora dado velho que sobrou nela', () => {
  const v = P.skills({skills: f('erro', LISTA, 'caiu')}, U, {agora: AGORA, filtro: 'Todas'});
  assert.deepEqual(v.skills, [], 'dado de antes do erro não pode aparecer como atual');
  assert.equal(v.resumo.total, '—');
});

// --- forma de saída -------------------------------------------------------

teste('cartão evoluído leva selo, data relativa e histórico com a versão nova em destaque', () => {
  const k = com('Todas').skills.find((x) => x.name === 'auto-evoluida');
  assert.equal(k.origin, '◆ CRIADA PELO AGENTE');
  assert.equal(k.originColor, U.C.cyan);
  assert.equal(k.evolved, true);
  assert.equal(k.evolvedWhen, 'HÁ 6H');
  assert.equal(k.border, U.C.mag);
  assert.deepEqual(k.history.map((h) => h.v), ['1.4', '1.3']);
  assert.equal(k.history[0].color, U.C.mag);
  assert.notEqual(k.history[1].color, U.C.mag);
  const parada = com('Todas').skills.find((x) => x.name === 'auto-parada');
  assert.equal(parada.border, '#475c70');
  assert.equal(parada.shadow, 'none');
});

console.log('\n' + feitos + ' testes de Skills');
