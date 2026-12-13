// Exercita o mapeador da tela CANAIS & AGENTES no node, sem navegador e sem
// daemon. Roda pelo pytest em tests/unit/test_paineis.py.
//
// O que estes testes defendem é a invariante do painel: fatia que não chegou
// vira estado e aviso, nunca um valor plausível. Erro e desligado são coisas
// diferentes e não podem se confundir. Canal que a interface não conhece
// continua na tela.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/canais.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// Forma normalizada, como lea-dados.js entrega (kind, rotas, display...).
const HARNESSES = f('pronto', [
  {id: 'claude-code', name: 'Claude Code', instalado: true, versao: '2.1.321 (Claude Code)',
   hooks: 'ok', mcp: 'ok', notes: []},
  {id: 'codex', name: 'Codex CLI', instalado: true, versao: 'codex-cli 0.176.0',
   hooks: 'error', mcp: 'missing', notes: ['2 de 6 hooks instalados']},
  {id: 'agy', name: 'Antigravity CLI', instalado: true, versao: '1.5.28',
   hooks: 'missing', mcp: 'ok', notes: []},
  // Harness que a interface não conhece: precisa continuar na tabela.
  {id: 'harness-novo', name: 'Harness Novo', instalado: true, versao: '0.1',
   hooks: null, mcp: null, notes: []}
]);

const PROJETOS = f('pronto', [{id: 1, slug: 'lea-core'}, {id: 2, slug: 'lea-web'}]);

const EVENTOS = f('pronto', [
  {id: 1, at: '2026-12-13T16:20:00+00:00', type: 'tool_call', harness: 'claude-code', payload: {}},
  {id: 2, at: '2026-12-13T15:00:00+00:00', type: 'prompt', harness: 'claude-code', payload: {}},
  {id: 3, at: '2026-12-13T16:00:00+00:00', type: 'message', harness: 'codex', payload: {}}
]);

const CANAIS = f('pronto', [
  {kind: 'telegram', display: 'LEA Telegram', status: 'connected', last_error: null,
   connected_at: '2026-12-13T14:00:00+00:00',
   rotas: [
     {remote_id: '111', project_id: 1, allowed_user_ids: ['1'], backend: null},
     {remote_id: '-222', project_id: 2, allowed_user_ids: [], backend: null}
   ]},
  {kind: 'discord', display: 'LEA Discord', status: 'error', last_error: '401 Unauthorized',
   connected_at: null,
   rotas: [{remote_id: '9', project_id: 1, allowed_user_ids: [], backend: null}]}
]);

const ESTADO = {harnesses: HARNESSES, projetos: PROJETOS, eventos: EVENTOS, canais: CANAIS};

// Canal com um único status, para testar um estado por vez.
const canalNoStatus = (status, extra) => f('pronto', [Object.assign({
  kind: 'telegram', display: 'LEA Telegram', status: status, last_error: null,
  connected_at: null, rotas: []
}, extra || {})]);

// --- a invariante, nos quatro estados de fatia ---------------------------

teste('quatro estados da fatia de canais: carregando, vazio, erro e pronto', () => {
  const carregando = P.canais({canais: f('carregando', null)}, U, {agora: AGORA});
  assert.deepEqual(carregando.platforms, []);
  assert.match(carregando.platformsAviso.texto, /carregando canais/);

  const vazio = P.canais({canais: f('vazio', null)}, U, {agora: AGORA});
  assert.deepEqual(vazio.platforms, []);
  assert.match(vazio.platformsAviso.texto, /sem canais/);

  const erro = P.canais({canais: f('erro', null, '401 sem token')}, U, {agora: AGORA});
  assert.deepEqual(erro.platforms, []);
  assert.match(erro.platformsAviso.texto, /erro ao ler canais: 401 sem token/);
  assert.equal(erro.platformsAviso.cor, U.C.yel);

  const pronto = P.canais({canais: CANAIS}, U, {agora: AGORA});
  assert.equal(pronto.platforms.length, 2);
  assert.equal(pronto.platformsAviso.vazio, false);
});

teste('os mesmos quatro estados valem para a tabela de agentes', () => {
  assert.match(P.canais({harnesses: f('carregando', null)}, U, {agora: AGORA}).matrixAviso.texto, /carregando harnesses/);
  assert.match(P.canais({harnesses: f('vazio', null)}, U, {agora: AGORA}).matrixAviso.texto, /sem harnesses/);
  const erro = P.canais({harnesses: f('erro', null, 'timeout')}, U, {agora: AGORA});
  assert.deepEqual(erro.matrix, []);
  assert.match(erro.matrixAviso.texto, /erro ao ler harnesses: timeout/);
  assert.equal(P.canais({harnesses: HARNESSES}, U, {agora: AGORA}).matrix.length, 4);
});

teste('erro não vira desligado nem lista vazia silenciosa', () => {
  // Canais em erro: nenhuma rota de canal aparece como se estivesse fora.
  const v = P.canais({canais: f('erro', null, 'timeout'), harnesses: HARNESSES}, U, {agora: AGORA});
  assert.equal(v.platforms.length, 0);
  assert.equal(v.platformsAviso.vazio, true);
  assert.match(v.platformsAviso.texto, /erro/);
  assert.ok(!/DESLIGADO|OFFLINE/.test(JSON.stringify(v.platformsAviso)), 'erro não pode virar desligado');
  assert.ok(!/nenhum canal configurado/.test(v.platformsAviso.texto), 'erro não pode parecer "nenhum canal configurado"');

  // Harnesses em erro: a tabela de agentes fica sem linhas, com o erro escrito,
  // e a lista de canais, que chegou, segue intacta.
  const w = P.canais({harnesses: f('erro', null, 'timeout'), canais: CANAIS}, U, {agora: AGORA});
  assert.equal(w.matrix.length, 0);
  assert.match(w.matrixAviso.texto, /erro ao ler harnesses/);
  assert.equal(w.platforms.length, 2, 'erro numa fatia não pode apagar a outra');
});

// --- estados reais dos canais ---------------------------------------------

teste('canal em erro mostra ERRO com a mensagem, e canal desligado mostra DESLIGADO', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  const discord = v.platforms.find((p) => p.name === 'DISCORD');
  assert.equal(discord.sLabel, 'ERRO');
  assert.match(discord.note, /401 Unauthorized/);
  assert.equal(discord.border, U.C.yel);

  const desligado = P.canais({canais: canalNoStatus('disconnected')}, U, {agora: AGORA});
  assert.equal(desligado.platforms[0].sLabel, 'DESLIGADO');
  assert.notEqual(desligado.platforms[0].sLabel, 'ERRO');
});

teste('só connected é ONLINE; configured e connecting não contam como ligados', () => {
  const conf = P.canais({canais: canalNoStatus('configured')}, U, {agora: AGORA}).platforms[0];
  assert.equal(conf.sLabel, 'CONFIGURADO');
  assert.notEqual(conf.sLabel, 'ONLINE');

  const subindo = P.canais({canais: canalNoStatus('connecting')}, U, {agora: AGORA}).platforms[0];
  assert.equal(subindo.sLabel, 'INICIANDO');
  assert.notEqual(subindo.sLabel, 'ONLINE');

  const on = P.canais(ESTADO, U, {agora: AGORA}).platforms[0];
  assert.equal(on.sLabel, 'ONLINE');
  assert.match(on.note, /conectado há 2h/);
});

teste('nenhum canal configurado é estado próprio, e a tabela de agentes continua', () => {
  const v = P.canais({canais: f('pronto', []), harnesses: HARNESSES}, U, {agora: AGORA});
  assert.deepEqual(v.platforms, []);
  assert.equal(v.platformsAviso.texto, 'nenhum canal configurado');
  assert.equal(v.platformsAviso.vazio, true);
  assert.equal(v.matrix.length, 4, 'não haver canal não pode apagar os agentes');
});

teste('canal de tipo desconhecido continua visível, com nome e sem cor de canal conhecido', () => {
  const v = P.canais({canais: f('pronto', [
    {kind: 'matrix', display: 'Sala Matrix', status: 'connected', connected_at: null, rotas: []},
    {kind: null, display: 'sem tipo', status: 'configured', rotas: []}
  ])}, U, {agora: AGORA});
  assert.equal(v.platforms.length, 2, 'nenhum canal pode desaparecer');
  const matrix = v.platforms.find((p) => p.name === 'MATRIX');
  assert.ok(matrix, 'canal desconhecido tem que aparecer com o próprio nome');
  assert.equal(matrix.chColor, U.C.mut);
  const semTipo = v.platforms.find((p) => p.name === 'DESCONHECIDO');
  assert.ok(semTipo, 'canal sem tipo não pode ganhar o rótulo INTERNO, que seria inventado');
});

// --- alcance: quais projetos cada canal atinge -------------------------------

teste('rotas mostram os projetos que o canal alcança', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  const tg = v.platforms.find((p) => p.name === 'TELEGRAM');
  assert.equal(tg.routes, '2 rotas · lea-core, lea-web');
  assert.deepEqual(tg.projetos, ['lea-core', 'lea-web']);
  assert.equal(v.platforms.find((p) => p.name === 'DISCORD').routes, '1 rota · lea-core');
});

teste('rota para projeto fora da fatia aparece pelo id, e canal sem rota diz isso', () => {
  const v = P.canais({canais: f('pronto', [
    {kind: 'telegram', display: 'LEA Telegram', status: 'connected', connected_at: null, rotas: [
      {remote_id: '1', project_id: 99, allowed_user_ids: [], backend: null},
      {remote_id: '2', project_id: null, allowed_user_ids: [], backend: null}
    ]},
    {kind: 'discord', display: 'LEA Discord', status: 'connected', connected_at: null, rotas: []}
  ]), projetos: PROJETOS}, U, {agora: AGORA});
  assert.equal(v.platforms[0].routes, '2 rotas · projeto #99, sem projeto');
  assert.equal(v.platforms[1].routes, 'nenhuma rota');
});

teste('sem a fatia de projetos, o alcance não inventa nomes', () => {
  const v = P.canais({canais: CANAIS, projetos: f('carregando', null)}, U, {agora: AGORA});
  assert.equal(v.platforms[0].routes, '2 rotas · projeto #1, projeto #2');
  assert.ok(!/lea-core/.test(v.platforms[0].routes), 'nome de projeto sem a fatia de projetos é invenção');
});

// --- o que o daemon não tem vira traço ------------------------------------

teste('campos que o protótipo mostra e o daemon não tem viram traço', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  v.platforms.forEach((p) => {
    assert.equal(p.handle, '—', 'o @ do bot não vem do daemon');
    assert.equal(p.msgs, '—', 'contagem de mensagens não vem do daemon');
    assert.equal(p.lat, '—', 'latência não vem do daemon');
  });
});

// --- tabela de agentes: células só com o que o daemon diz ------------------

teste('hooks ok acendem ligado nas quatro colunas; error, parcial, não acende', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  const cc = v.matrix.find((r) => r.name === 'Claude Code');
  [0, 1, 2, 3].forEach((i) => assert.equal(cc.cells[i].g, '●', 'hooks ok em claude-code'));

  const cx = v.matrix.find((r) => r.name === 'Codex CLI');
  [0, 1, 2, 3].forEach((i) => {
    assert.equal(cx.cells[i].g, '◐', 'hooks em erro não podem aparecer como ligados');
    assert.notEqual(cx.cells[i].g, '●');
  });
});

teste('hook ausente vira desligado, e saúde desconhecida vira traço, nunca ligado', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  const agy = v.matrix.find((r) => r.name === 'Antigravity CLI');
  assert.equal(agy.cells[0].g, '○');

  const novo = v.matrix.find((r) => r.name === 'Harness Novo');
  assert.equal(novo.hCode, 'HA', 'harness desconhecido fica na tabela com o próprio código');
  novo.cells.forEach((c) => assert.notEqual(c.g, '●', 'saúde desconhecida não pode acender'));
  assert.equal(novo.cells[0].g, '—');
});

teste('MEMÓRIA e HANDOFF são traço em todo agente, porque o daemon não informa', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  v.matrix.forEach((r) => {
    assert.equal(r.cells[5].g, '—', 'memória não vem do daemon');
    assert.equal(r.cells[6].g, '—', 'handoff não vem do daemon');
  });
});

teste('MCP usa a saúde do daemon, e ausência não vira ligado', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  assert.equal(v.matrix.find((r) => r.name === 'Claude Code').cells[4].g, '●');
  assert.equal(v.matrix.find((r) => r.name === 'Codex CLI').cells[4].g, '○');
});

teste('ÚLTIMO SINAL vem do feed; sem a fatia de eventos é traço', () => {
  const v = P.canais(ESTADO, U, {agora: AGORA});
  assert.equal(v.matrix.find((r) => r.name === 'Claude Code').last, 'há 10min');
  assert.equal(v.matrix.find((r) => r.name === 'Codex CLI').last, 'há 30min');
  assert.equal(v.matrix.find((r) => r.name === 'Antigravity CLI').last, '—', 'sem evento na janela, traço');

  // A fatia em erro ainda traz dados antigos: a tela não pode usá-los.
  const semEventos = P.canais({harnesses: HARNESSES, eventos: f('erro', EVENTOS.dados, 'x')}, U, {agora: AGORA});
  semEventos.matrix.forEach((r) => assert.equal(r.last, '—', 'dado de fatia em erro não pode aparecer como sinal'));
});

console.log('\n' + feitos + ' testes da tela Canais');
