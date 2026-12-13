// Exercita o mapeador da tela Automações no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py.
//
// A invariante: fatia que não chegou mostra o estado dela, nunca uma lista
// plausível. Erro, em particular, não pode virar "nenhuma tarefa agendada".
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/automacoes.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// Forma que a loja entrega (lea-dados.js): `next_run`, `schedule`.
const CRONS = [
  // Propositalmente fora de ordem: a pausada tem o horário mais cedo.
  {id: 3, name: null, instruction_nl: 'lembra da fatura', schedule: '0 10 1 * *', status: 'paused',
   next_run: '2026-12-13T16:31:00+00:00', channel: 'whatsapp', timezone: 'America/Sao_Paulo', backend: 'codex'},
  {id: 2, name: null, instruction_nl: 'sem horário calculado', schedule: '* * * * *', status: 'active',
   next_run: null, channel: null},
  {id: 4, name: 'mais tarde', schedule: '0 23 * * *', status: 'active',
   next_run: '2026-12-13T19:30:00+00:00', channel: 'slack'},
  {id: 1, name: 'consolidar sessões', instruction_nl: 'consolida tudo', schedule: '*/12 * * * *', status: 'active',
   next_run: '2026-12-13T16:42:00+00:00', channel: 'telegram', timezone: 'America/Sao_Paulo',
   backend: 'claude-code', project_slug: 'lea-core'},
];
const ESTADO = {automacoes: f('pronto', CRONS)};
const rodar = (estado, sel) => P.automacoes(estado, U, {agora: AGORA, selecionada: sel});

// --- os quatro estados de fatia ------------------------------------------

teste('fatia ausente ou carregando diz que está carregando', () => {
  [{}, {automacoes: f('carregando', null)}].forEach((e) => {
    const v = rodar(e, null);
    assert.deepEqual(v.crons, []);
    assert.match(v.cronsAviso.texto, /carregando/);
    assert.equal(v.resumo, '—');
  });
});

teste('erro com dado velho na fatia não resgata a lista antiga', () => {
  const v = rodar({automacoes: f('erro', CRONS, 'caiu')}, 1);
  assert.deepEqual(v.crons, []);
  assert.match(v.cronsAviso.texto, /erro ao ler/);
  assert.equal(v.selCron.id, '—');
});

teste('fatia vazia diz que não há tarefa, e é diferente de carregando', () => {
  const v = rodar({automacoes: f('pronto', [])}, null);
  assert.match(v.cronsAviso.texto, /nenhuma tarefa agendada/);
  const vv = rodar({automacoes: f('vazio', null)}, null);
  assert.deepEqual(vv.crons, []);
  assert.ok(vv.cronsAviso.vazio);
  assert.doesNotMatch(vv.cronsAviso.texto, /carregando/);
});

teste('erro mostra o erro e NÃO vira lista vazia', () => {
  const v = rodar({automacoes: f('erro', null, '401 sem token')}, null);
  assert.match(v.cronsAviso.texto, /erro ao ler automações: 401 sem token/);
  assert.doesNotMatch(v.cronsAviso.texto, /nenhuma tarefa/);
  assert.equal(v.resumo, '—');
});

teste('fatia pronta lista as tarefas e some o aviso', () => {
  const v = rodar(ESTADO, null);
  assert.equal(v.crons.length, 4);
  assert.equal(v.cronsAviso.vazio, false);
});

// --- conteúdo -------------------------------------------------------------

teste('cron pausada aparece, marcada como pausada, e vai para o fim', () => {
  const v = rodar(ESTADO, null);
  const p = v.crons.find((c) => c.id === 3);
  assert.ok(p, 'pausada não pode sumir desta tela');
  assert.equal(p.sLabel, 'PAUSADA');
  assert.equal(p.textColor, U.C.mut);
  assert.equal(v.crons[v.crons.length - 1].id, 3);
  assert.equal(v.resumo, '4 tarefas · 1 pausada');
});

teste('pausada não mostra horário que não vai acontecer', () => {
  const p = rodar(ESTADO, null).crons.find((c) => c.id === 3);
  assert.equal(p.next, '—');
});

teste('cron sem next_run fica com traço, não some nem inventa horário', () => {
  const c = rodar(ESTADO, null).crons.find((x) => x.id === 2);
  assert.equal(c.next, '—');
  assert.equal(c.sLabel, 'ATIVA');
  assert.equal(c.channel, 'INTERNO');
});

teste('ordem: próxima primeiro, ativa sem horário depois, pausada por último', () => {
  assert.deepEqual(rodar(ESTADO, null).crons.map((c) => c.id), [1, 4, 2, 3]);
});

teste('"em X" sai do agora injetado, não do relógio da máquina', () => {
  const a = P.automacoes(ESTADO, U, {agora: new Date('2026-12-13T16:30:00Z')}).crons.find((c) => c.id === 1);
  const b = P.automacoes(ESTADO, U, {agora: new Date('2026-12-13T14:42:00Z')}).crons.find((c) => c.id === 1);
  assert.match(a.next, /em 12min$/);
  assert.match(b.next, /em 2h$/);
});

teste('concorda com o Overview: mesmo título e mesmo "em X"', () => {
  const c = rodar(ESTADO, null).crons.find((x) => x.id === 1);
  assert.equal(c.text, 'consolidar sessões');
  assert.equal(c.chColor, U.canal('telegram').chColor);
  assert.equal(c.cron, '*/12 * * * *');
  const sem = rodar(ESTADO, null).crons.find((x) => x.id === 3);
  assert.equal(sem.text, 'lembra da fatura', 'sem name, cai para instruction_nl');
});

teste('o horário vem do instante UTC convertido, sem somar fuso na mão', () => {
  const c = rodar(ESTADO, null).crons.find((x) => x.id === 1);
  const d = new Date('2026-12-13T16:42:00+00:00');
  const hh = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  assert.equal(c.next.slice(0, 5), hh);
});

teste('aceita next_run_at cru do daemon', () => {
  const e = {automacoes: f('pronto', [{id: 9, name: 'x', status: 'active', next_run_at: '2026-12-13T16:42:00+00:00'}])};
  assert.match(rodar(e, null).crons[0].next, /em 12min$/);
});

teste('última execução não é inventada', () => {
  rodar(ESTADO, 1).crons.forEach((c) => assert.equal(c.last, '—'));
});

// --- seleção e detalhe ----------------------------------------------------

teste('selecionada recebe destaque e só ela', () => {
  const v = rodar(ESTADO, 4);
  assert.deepEqual(v.crons.filter((c) => c.selecionada).map((c) => c.id), [4]);
  assert.equal(v.crons.find((c) => c.id === 4).bc, U.C.cyan);
  assert.equal(v.crons.find((c) => c.id === 1).bc, 'transparent');
});

teste('detalhe da selecionada traz os campos reais', () => {
  const d = rodar(ESTADO, 1).selCron;
  assert.equal(d.id, '1');
  assert.equal(d.texto, 'consolida tudo');
  assert.equal(d.backend, 'claude-code');
  assert.equal(d.projeto, 'lea-core');
  assert.equal(d.timezone, 'America/Sao_Paulo');
});

teste('histórico não é inventado: sem fatia, log vazio com aviso', () => {
  const d = rodar(ESTADO, 1).selCron;
  assert.deepEqual(d.log, []);
  assert.match(d.logAviso.texto, /histórico de execuções não disponível/);
});

teste('selecionada que não existe mais é avisada, sem cair em outra cron', () => {
  const d = rodar(ESTADO, 999).selCron;
  assert.equal(d.id, '—');
  assert.match(d.logAviso.texto, /não existe mais/);
  assert.equal(rodar(ESTADO, 999).crons.filter((c) => c.selecionada).length, 0);
});

teste('selecionada com a fatia ainda carregando não diz que foi apagada', () => {
  const d = rodar({automacoes: f('carregando', null)}, 1).selCron;
  assert.doesNotMatch(d.logAviso.texto, /não existe mais/);
  assert.match(d.logAviso.texto, /carregando/);
});

teste('sem seleção, o detalhe pede para selecionar', () => {
  const d = rodar(ESTADO, null).selCron;
  assert.equal(d.id, '—');
  assert.match(d.logAviso.texto, /selecione/);
});

console.log('\n' + feitos + ' testes de Automações');
