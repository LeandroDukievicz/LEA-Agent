// Exercita o mapeador do launcher no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py.
//
// O que estes testes defendem: a lista de agentes é a que o daemon respondeu, e
// a opção carrega o `id` que `POST /api/sessions` aceita. O seletor antigo era
// uma lista fixa de cinco códigos no template e mandava o código de duas letras
// para o daemon -- `422 harness desconhecido: CC` em todo lançamento.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/paineis/lancador.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// Forma normalizada, como lea-dados.js entrega a fatia `harnesses`.
const TRES = f('pronto', [
  {id: 'claude-code', name: 'Claude Code', instalado: true,
   versao: '2.1.321 (Claude Code)', hooks: 'ok', mcp: 'ok', notes: []},
  {id: 'codex', name: 'Codex CLI', instalado: true,
   versao: 'codex-cli 0.177.4', hooks: 'ok', mcp: 'ok', notes: []},
  {id: 'agy', name: 'Antigravity CLI', instalado: true, versao: '1.5.30',
   hooks: 'missing', mcp: 'ok',
   notes: ['não expõe hooks de ciclo de vida; a sessão é observada pelo PTY']}
]);

function agentes(fatia, opcoes) {
  return P.lancador.agentes({harnesses: fatia}, U, opcoes || {});
}

teste('a opção leva o id do harness, que é o que o daemon aceita', () => {
  const r = agentes(TRES);
  assert.deepEqual(r.agentes.map(a => a.id), ['claude-code', 'codex', 'agy']);
  // O código de duas letras continua sendo o crachá, e não pode virar o alvo.
  r.agentes.forEach(a => assert.notEqual(a.id, a.hCode));
});

teste('o agente que o daemon não acha na máquina não vira opção', () => {
  const r = agentes(f('pronto', [
    {id: 'claude-code', name: 'Claude Code', instalado: false, versao: '',
     hooks: 'missing', mcp: 'missing', notes: ['não encontrado no PATH']},
    {id: 'agy', name: 'Antigravity CLI', instalado: true, versao: '1.5.30',
     hooks: 'missing', mcp: 'ok', notes: []}
  ]));
  assert.deepEqual(r.agentes.map(a => a.id), ['agy']);
  assert.equal(r.escolhido.id, 'agy');
  // E quem ficou de fora é dito, em vez de sumir sem explicação.
  assert.equal(r.agentesAviso.vazio, true);
  assert.match(r.agentesAviso.texto, /Claude Code/);
});

teste('sem nenhum agente instalado o launcher não escolhe ninguém', () => {
  const r = agentes(f('pronto', [
    {id: 'codex', name: 'Codex CLI', instalado: false, versao: '',
     hooks: 'missing', mcp: 'missing', notes: []}
  ]));
  assert.deepEqual(r.agentes, []);
  assert.equal(r.escolhido, null);
  assert.equal(r.agentesAviso.vazio, true);
  assert.match(r.agentesAviso.texto, /nenhum agente encontrado/);
  assert.equal(r.agentesAviso.cor, U.C.yel);
});

teste('fatia que não chegou vira aviso de carregando, não lista vazia', () => {
  const r = agentes(f('carregando', null));
  assert.deepEqual(r.agentes, []);
  assert.equal(r.escolhido, null);
  assert.equal(r.agentesAviso.vazio, true);
  // Carregando é não saber: não pode virar "nenhum agente nesta máquina".
  assert.doesNotMatch(r.agentesAviso.texto, /nenhum agente encontrado/);
});

teste('o erro da fatia aparece como erro, não como ausência de agente', () => {
  const r = agentes(f('erro', null, 'daemon fora do ar'));
  assert.deepEqual(r.agentes, []);
  assert.equal(r.agentesAviso.vazio, true);
  assert.match(r.agentesAviso.texto, /daemon fora do ar/);
});

teste('o escolhido é o pedido quando ele pode rodar', () => {
  const r = agentes(TRES, {escolhido: 'agy'});
  assert.equal(r.escolhido.id, 'agy');
  assert.equal(r.escolhido.label, 'Antigravity CLI');
  assert.deepEqual(r.agentes.filter(a => a.ativo).map(a => a.id), ['agy']);
});

teste('escolhido que não está mais na lista cai no primeiro instalado', () => {
  // É o estado da interface depois de desinstalar um agente -- e era também o
  // estado inicial antigo, `lAgent:'CC'`, que não é id de harness nenhum.
  const r = agentes(TRES, {escolhido: 'CC'});
  assert.equal(r.escolhido.id, 'claude-code');
  assert.deepEqual(r.agentes.filter(a => a.ativo).map(a => a.id), ['claude-code']);
});

teste('exatamente um agente fica ativo', () => {
  const r = agentes(TRES, {escolhido: 'codex'});
  assert.equal(r.agentes.filter(a => a.ativo).length, 1);
});

teste('a versão aparece recortada, e é pedaço do que o daemon mandou', () => {
  const r = agentes(TRES);
  assert.deepEqual(r.agentes.map(a => a.ver), ['2.1.321', '0.177.4', '1.5.30']);
  r.agentes.forEach((a, i) => {
    const bruta = U.dados(TRES, [])[i].versao;
    assert.ok(bruta.indexOf(a.ver) !== -1, a.ver + ' não está em ' + bruta);
  });
});

teste('versão sem número nenhum não vira traço silencioso', () => {
  const r = agentes(f('pronto', [{id: 'x', name: 'X', instalado: true,
    versao: 'build de desenvolvimento', hooks: 'ok', mcp: 'ok', notes: []}]));
  assert.match(r.agentes[0].ver, /^build de desenvo/);
});

teste('versão vazia é traço, não zero nem texto inventado', () => {
  const r = agentes(f('pronto', [{id: 'x', name: 'X', instalado: true,
    versao: '', hooks: 'ok', mcp: 'ok', notes: []}]));
  assert.equal(r.agentes[0].ver, '—');
});

teste('a nota do daemon vence a nossa frase sobre a integração', () => {
  const r = agentes(TRES);
  const ag = r.agentes.find(a => a.id === 'agy');
  assert.match(ag.note, /observada pelo PTY/);
});

teste('sem nota do daemon, a nota diz que peça está faltando', () => {
  const r = agentes(f('pronto', [
    {id: 'a', name: 'A', instalado: true, versao: '1', hooks: 'missing', mcp: 'ok', notes: []},
    {id: 'b', name: 'B', instalado: true, versao: '1', hooks: 'error', mcp: 'missing', notes: []},
    {id: 'c', name: 'C', instalado: true, versao: '1', hooks: 'ok', mcp: 'error', notes: []},
    {id: 'd', name: 'D', instalado: true, versao: '1', hooks: 'ok', mcp: 'ok', notes: []}
  ]));
  const nota = id => r.agentes.find(a => a.id === id).note;
  assert.equal(nota('a'), 'sem hooks');
  assert.equal(nota('b'), 'hooks parciais · sem MCP');
  assert.equal(nota('c'), 'MCP em outro lugar');
  assert.equal(nota('d'), 'hooks e MCP ok');
});

teste('saúde que o daemon não informou é traço, nunca "ok"', () => {
  const r = agentes(f('pronto', [{id: 'x', name: 'X', instalado: true,
    versao: '1', hooks: null, mcp: undefined, notes: []}]));
  assert.equal(r.agentes[0].note, 'hooks: — · MCP: —');
});

teste('harness que a interface não conhece continua escolhível', () => {
  // A lista do daemon é a verdade: adaptador novo aparece sem tocar no painel.
  const r = agentes(f('pronto', [{id: 'harness-novo', name: 'Harness Novo',
    instalado: true, versao: '0.1', hooks: 'ok', mcp: 'ok', notes: []}]));
  assert.equal(r.agentes.length, 1);
  assert.equal(r.agentes[0].id, 'harness-novo');
  assert.equal(r.agentes[0].hCode, 'HA');
  assert.equal(r.escolhido.id, 'harness-novo');
});

teste('as colunas do grid seguem quantos agentes podem rodar', () => {
  assert.equal(agentes(TRES).agentesColunas, 3);
  // Nunca 0: `repeat(0,...)` é CSS inválido e derrubaria o grid inteiro.
  assert.equal(agentes(f('pronto', [])).agentesColunas, 1);
  const muitos = [];
  for (var i = 0; i < 9; i++) {
    muitos.push({id: 'h' + i, name: 'H' + i, instalado: true, versao: '1',
      hooks: 'ok', mcp: 'ok', notes: []});
  }
  assert.equal(agentes(f('pronto', muitos)).agentesColunas, 5);
});

teste('o mapeador não altera a fatia que recebeu', () => {
  const copia = JSON.stringify(TRES);
  agentes(TRES, {escolhido: 'codex'});
  assert.equal(JSON.stringify(TRES), copia);
});

// ── ação e corpo da escrita ──────────────────────────────────────────────────
// Os nomes dos campos e a rota são contrato com o daemon. O template montava
// isso à mão e errava, sem nada na suíte olhando para o template.

const PEDIDO = {projetoId: 7, modo: 'interativo', tarefa: 'rodar os testes',
  branch: 'feat/x', worktree: true};

function pedir(escolhido, pedido) {
  return P.lancador.lancamento(escolhido, pedido);
}

teste('o corpo leva o id do harness, não o crachá', () => {
  const r = agentes(TRES, {escolhido: 'codex'});
  const p = pedir(r.escolhido, PEDIDO);
  assert.equal(p.acao, 'lancar');
  assert.equal(p.dados.harness, 'codex');
});

teste('a chave de worktree é `use_worktree`, que é a que a rota lê', () => {
  // Com `worktree`, a rota lia `undefined` -> false: a chave ficava ligada na
  // tela e a sessão rodava no checkout do projeto, não numa árvore isolada.
  const d = pedir({id: 'codex'}, PEDIDO).dados;
  assert.equal(d.use_worktree, true);
  assert.ok(!('worktree' in d), 'campo `worktree` não existe na rota');
  // `use_worktree` é obrigatório: false precisa VIAJAR, senão o daemon não
  // sabe a diferença entre "sem worktree" e "não disse".
  assert.equal(pedir({id: 'codex'}, {...PEDIDO, worktree: false}).dados.use_worktree, false);
});

teste('o modo vai no vocabulário do daemon, não no da tela', () => {
  // `sessions.mode` tem CHECK IN (...): palavra errada vira 500, não 422.
  const modo = m => pedir({id: 'codex'}, {...PEDIDO, modo: m}).dados.mode;
  assert.equal(modo('interativo'), 'interactive');
  assert.equal(modo('autonomo'), 'autonomous');
});

teste('modo que a tela não conhece cai em interativo, nunca no CHECK', () => {
  assert.equal(pedir({id: 'codex'}, {...PEDIDO, modo: 'autônomo'}).dados.mode, 'interactive');
  assert.equal(pedir({id: 'codex'}, {...PEDIDO, modo: undefined}).dados.mode, 'interactive');
});

teste('tarefa vazia segue vazia, e não vira prompt inicial inventado', () => {
  // A tarefa é o PRIMEIRO PROMPT do CLI: um rótulo de cortesia viraria a
  // mensagem que o agente responde.
  assert.equal(pedir({id: 'codex'}, {...PEDIDO, tarefa: '   '}).dados.task, '');
  assert.equal(pedir({id: 'codex'}, {...PEDIDO, tarefa: ' oi '}).dados.task, 'oi');
});

teste('sem agente que possa rodar não se monta requisição', () => {
  const r = agentes(f('pronto', []));
  assert.equal(r.escolhido, null);
  assert.equal(pedir(r.escolhido, PEDIDO), null);
});

teste('assumir handoff vai pela rota de claim, não por /api/sessions', () => {
  // A rota de claim deriva projeto e modo do próprio handoff, fixa a página
  // dele como primeira da memória injetada e marca o claim quando o processo
  // sobe. `/api/sessions` com `mode: handoff` não faz nada disso.
  const p = pedir({id: 'codex'}, {...PEDIDO, modo: 'handoff', handoff: 'hf-0x1bb0'});
  assert.equal(p.acao, 'reivindicar');
  assert.equal(p.dados.id, 'hf-0x1bb0');
  assert.equal(p.dados.harness, 'codex');
  // Projeto e modo não viajam: quem os define é o handoff.
  assert.ok(!('project_id' in p.dados));
  assert.ok(!('mode' in p.dados));
});

teste('modo handoff sem handoff vira lançamento interativo', () => {
  // `sessions.mode = 'handoff'` sem handoff assumido seria uma sessão que se
  // diz continuação de um trabalho que ninguém reivindicou.
  const p = pedir({id: 'codex'}, {...PEDIDO, modo: 'handoff', handoff: null});
  assert.equal(p.acao, 'lancar');
  assert.equal(p.dados.mode, 'interactive');
});

teste('fora do modo handoff o id do handoff não viaja', () => {
  const p = pedir({id: 'codex'}, {...PEDIDO, modo: 'interativo', handoff: 'hf-0x1bb0'});
  assert.equal(p.acao, 'lancar');
  assert.ok(!('id' in p.dados), 'o id do handoff não entra num lançamento comum');
});

teste('o corpo tem exatamente os campos que cada rota lê', () => {
  assert.deepEqual(Object.keys(pedir({id: 'codex'}, PEDIDO).dados).sort(),
    ['branch', 'harness', 'mode', 'project_id', 'task', 'use_worktree']);
  assert.deepEqual(
    Object.keys(pedir({id: 'codex'}, {...PEDIDO, modo: 'handoff', handoff: 'hf-1'}).dados).sort(),
    ['branch', 'harness', 'id', 'task', 'use_worktree']);
  // Sem nada opcional, o corpo é só o essencial.
  assert.deepEqual(
    Object.keys(pedir({id: 'codex'}, {projetoId: 1, modo: 'interativo'}).dados).sort(),
    ['harness', 'mode', 'project_id', 'task', 'use_worktree']);
});

console.log('\n' + feitos + ' testes do launcher');
