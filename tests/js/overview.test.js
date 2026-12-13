// Exercita o mapeador da tela Overview no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_painel_overview.py.
//
// O que estes testes defendem é a invariante do painel: fatia que não chegou
// vira traço e aviso, nunca um valor plausível. O protótipo que esta tela
// substitui mostrava "4/6 harnesses" e "R$ 18,42" sem ter falado com o daemon.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/lea-eventos.js'));
require(path.join(raiz, 'app/assets/paineis/overview.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// --- a invariante, nos quatro estados de fatia ---------------------------

teste('estado vazio não inventa número nenhum', () => {
  const v = P.overview({}, U, {agora: AGORA});
  v.stats.forEach((s) => {
    assert.equal(s.value, '—', s.label + ' deveria mostrar traço, mostrou ' + s.value);
    assert.match(s.sub, /carregando/, s.label + ' deveria dizer que está carregando');
  });
  assert.deepEqual(v.agents, []);
  assert.deepEqual(v.feed, []);
  assert.deepEqual(v.costs, []);
});

teste('fatia com erro mostra o erro, não um zero', () => {
  const v = P.overview({custo: f('erro', null, '401 sem token')}, U, {agora: AGORA});
  const cartao = v.stats.find((s) => s.label === 'CUSTO HOJE');
  assert.equal(cartao.value, '—');
  assert.match(cartao.sub, /erro ao ler custo: 401 sem token/);
  assert.ok(!/R\$ 0,00/.test(cartao.value + cartao.sub), 'erro não pode virar R$ 0,00');
});

teste('fatia carregando é diferente de fatia vazia', () => {
  const carregando = P.overview({automacoes: f('carregando', null)}, U, {agora: AGORA});
  const pronta = P.overview({automacoes: f('pronto', [])}, U, {agora: AGORA});
  assert.match(carregando.cronAviso.texto, /carregando/);
  assert.match(pronta.cronAviso.texto, /nenhuma cron agendada/);
  assert.notEqual(carregando.cronAviso.texto, pronta.cronAviso.texto);
});

// --- dados reais ---------------------------------------------------------

const ESTADO = {
  harnesses: f('pronto', [
    {id: 'claude-code', name: 'claude-code', instalado: true},
    {id: 'codex', name: 'codex', instalado: true},
    {id: 'agy', name: 'agy', instalado: true},
    {id: 'aider', name: 'aider', instalado: false}
  ]),
  sessoes: f('pronto', [
    {id: 's-7f3a', harness: 'claude-code', project_id: 1, status: 'active', mode: 'autonomous',
     started_at: '2026-12-13T15:43:00+00:00', tokens_in: 700000, tokens_out: 142000},
    {id: 's-velha', harness: 'claude-code', project_id: 1, status: 'ended', mode: 'interactive',
     started_at: '2026-12-13T10:00:00+00:00', tokens_in: 1, tokens_out: 1},
    // O codex só tem sessão encerrada, e ela é a mais recente dele. É este o
    // caso que separa "filtra por status" de "pega a última": sem o filtro,
    // o codex apareceria ONLINE com uma sessão que já morreu.
    {id: 's-morta', harness: 'codex', project_id: 1, status: 'ended', mode: 'interactive',
     started_at: '2026-12-13T16:00:00+00:00', tokens_in: 400, tokens_out: 100}
  ]),
  projetos: f('pronto', [{id: 1, slug: 'lea-core'}]),
  contadores: f('pronto', {pages: 1284, pages_hot: 312, pages_warm: 604, handoffs_pending: 2}),
  paginas: f('pronto', {total: 1284, por_tier: {hot: 312, warm: 604}}),
  handoffs: f('pronto', [{id: 'hf-1', status: 'pending', created_at: '2026-12-13T13:47:00+00:00'}]),
  custo: f('pronto', {hoje_brl: 18.42, orcamento_brl: 40, entradas: [
    {day: '2026-12-13', harness: 'claude-code', cost_brl: 8.91, tokens_in: 1000, tokens_out: 0},
    {day: '2026-12-01', harness: 'codex', cost_brl: 500, tokens_in: 9000000, tokens_out: 0}
  ]}),
  servidor: f('pronto', {host: '127.0.0.1', port: 7420}),
  automacoes: f('pronto', [
    {id: 1, name: 'consolidar sessões', status: 'active', next_run: '2026-12-13T16:42:00+00:00', channel: 'telegram'},
    {id: 2, name: 'pausada', status: 'paused', next_run: '2026-12-13T16:31:00+00:00', channel: null}
  ]),
  eventos: f('pronto', [
    {id: 9, at: '2026-12-13T16:29:51+00:00', type: 'tool_call', harness: 'claude-code',
     // Payload com os nomes que o harness manda de verdade (tool_name/tool_input),
     // não os que pareciam razoáveis. Foi aqui que o teste concordou com o bug.
     payload: {hook: 'PostToolUse', tool_name: 'Bash', tool_input: {command: 'uv run pytest -q'},
               tool_response: {stdout: 'ok', stderr: ''}, duration_ms: 34}, novo: true},
    {id: 8, at: '2026-12-13T16:28:03+00:00', type: 'alert', harness: 'agy',
     payload: {event: 'protected_allowed', pattern: 'git push', command: 'git push origin main'}},
    {id: 6, at: '2026-12-13T16:20:00+00:00', type: 'session_end', harness: 'harness-que-nao-existe',
     payload: {handoff_id: 'hf-0x3e61'}}
  ])
};

teste('sessão encerrada não conta como agente online', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  // Duas sessões no estado, só uma viva: o cartão conta a viva.
  assert.equal(v.stats[0].value, '1/4', 'a sessão encerrada não pode contar como agente online');
  const cc = v.agents.find((a) => a.name === 'claude-code');
  assert.equal(cc.session, 's-7f3a', 'tem que pegar a sessão viva, não a encerrada');
  assert.equal(cc.sLabel, 'ATIVA');
});

teste('harness instalado sem sessão fica ocioso, não instalado fica offline', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  assert.equal(v.agents.find((a) => a.name === 'agy').sLabel, 'OCIOSO');
  assert.equal(v.agents.find((a) => a.name === 'aider').sLabel, 'OFFLINE');
  assert.equal(v.stats[0].sub, '2 ocioso · 1 offline');
});

teste('harness cuja última sessão morreu fica ocioso, e sem número de sessão', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  const codex = v.agents.find((a) => a.name === 'codex');
  assert.equal(codex.sLabel, 'OCIOSO', 'sessão encerrada não deixa o agente online');
  assert.equal(codex.session, '—', 'não pode mostrar o id de uma sessão morta como se estivesse viva');
  assert.equal(codex.tokens, '—');
});

teste('uso de contexto não é inventado', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  v.agents.forEach((a) => {
    assert.ok(!/\d+%/.test(a.ctx), 'o daemon não mede contexto; não pode sair porcentagem: ' + a.ctx);
  });
});

teste('tokens do cartão de custo são só do dia de hoje', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  const cartao = v.stats.find((s) => s.label === 'CUSTO HOJE');
  assert.equal(cartao.sub, '1k tokens', 'os 9M de 01/12 não podem entrar no cartão de hoje');
});

teste('custo por harness ignora dias anteriores', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  assert.equal(v.costs.length, 1, 'só o harness que gastou hoje');
  assert.equal(v.costs[0].value, 'R$ 8,91');
});

teste('cron pausada não aparece nas próximas', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  assert.equal(v.cronNext.length, 1);
  assert.equal(v.cronNext[0]['in'], 'em 12min');
  assert.equal(v.cronNext[0].channel, 'TELEGRAM');
});

teste('harness desconhecido ganha crachá neutro em vez de sumir do feed', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  assert.equal(v.feed.length, 3, 'nenhum evento pode desaparecer');
  const estranho = v.feed[2];
  assert.equal(estranho.hCode, 'HA');
  assert.match(estranho.text, /sessão encerrada · handoff hf-0x3e61/);
});

teste('liberação de comando protegido aparece legível no feed', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  const alerta = v.feed.find((x) => x.type === 'ALERTA');
  assert.match(alerta.text, /liberado em sessão autônoma: git push origin main/);
});

teste('evento de ferramenta mostra o comando, não o JSON cru', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  const tool = v.feed.find((x) => x.type === 'TOOL');
  assert.equal(tool.text, 'Bash uv run pytest -q');
  assert.ok(!/[{}]/.test(tool.text), 'não pode sobrar JSON na linha');
});

teste('horário do feed sai em hora local, não em UTC', () => {
  const v = P.overview(ESTADO, U, {agora: AGORA});
  // O banco grava ISO com +00:00; a tela mostra a hora de quem está olhando.
  const esperado = new Date('2026-12-13T16:29:51+00:00');
  const hh = String(esperado.getHours()).padStart(2, '0');
  assert.equal(v.feed[0].ts.slice(0, 2), hh);
});

console.log('\n' + feitos + ' testes do Overview');
