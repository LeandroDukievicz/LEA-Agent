// Exercita o mapeador da tela Memória no node, sem navegador e sem daemon.
// Roda pelo pytest em tests/unit/test_paineis.py, que descobre este arquivo.
//
// O que estes testes defendem é a invariante do painel: fatia que não chegou
// vira traço e aviso, nunca um valor plausível. O protótipo que esta tela
// substitui mostrava força "0.71", "acessos 7d 14", "7 versões" e
// "17 nós · 24 arestas · profundidade 2" sem ter falado com o daemon.
//
// Os dados abaixo imitam o que as rotas devolvem de verdade (conferido com
// curl em 127.0.0.1:7420 e com `select` no ~/.lea/lea.db), inclusive o título
// de página de handoff com quebra de linha dentro -- os três títulos do banco
// real são assim.
'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');

const raiz = path.resolve(__dirname, '..', '..');
global.window = {};
require(path.join(raiz, 'app/assets/lea-ui.js'));
require(path.join(raiz, 'app/assets/lea-eventos.js'));
require(path.join(raiz, 'app/assets/paineis/memoria.js'));

const U = global.window.LeaUI;
const P = global.window.LeaPaineis;
const AGORA = new Date('2026-12-13T16:30:00Z');
const f = (estado, dados, erro) => ({estado, em: 1, erro: erro || null, dados});

let feitos = 0;
function teste(nome, fn) {
  try { fn(); feitos++; console.log('ok   ' + nome); }
  catch (e) { console.log('FALHA ' + nome + '\n      ' + e.message); process.exitCode = 1; }
}

// --- dados -----------------------------------------------------------------

const TITULO_HANDOFF =
  '[lea-fleet] Implementador\n\nVocê é o **implementador** da frota da LEA neste projeto.';

// Dois `notas.md` em pastas diferentes: é o par que separa "resolve pelo nome
// do arquivo" de "resolve pelo nome do arquivo quando ele é único".
const ARVORE = [
  {tipo: 'pasta', nome: 'handoffs', caminho: 'handoffs', nivel: 0, id: null, title: 'handoffs', tier: null, strength: null},
  {tipo: 'pagina', nome: 'hf-0x1bb0.md', caminho: 'handoffs/hf-0x1bb0.md', nivel: 1, id: '0xd09cbe', title: TITULO_HANDOFF, tier: 'hot', strength: 0.5434},
  {tipo: 'pasta', nome: 'lea-core', caminho: 'lea-core', nivel: 0, id: null, title: 'lea-core', tier: null, strength: null},
  {tipo: 'pasta', nome: 'decisoes', caminho: 'lea-core/decisoes', nivel: 1, id: null, title: 'decisoes', tier: null, strength: null},
  {tipo: 'pagina', nome: 'adr-07-decaimento.md', caminho: 'lea-core/decisoes/adr-07-decaimento.md', nivel: 2, id: '0xadr07', title: 'ADR-07 decaimento', tier: 'cold', strength: 0.2},
  {tipo: 'pasta', nome: 'memoria', caminho: 'lea-core/memoria', nivel: 1, id: null, title: 'memoria', tier: null, strength: null},
  {tipo: 'pagina', nome: 'decaimento-de-forca.md', caminho: 'lea-core/memoria/decaimento-de-forca.md', nivel: 2, id: '0x7a3f19', title: 'Decaimento de força da memória', tier: 'warm', strength: 0.71},
  {tipo: 'pagina', nome: 'notas.md', caminho: 'lea-core/memoria/notas.md', nivel: 2, id: '0xnota1', title: 'Notas', tier: 'cold', strength: 0.1},
  {tipo: 'pagina', nome: 'tiers-e-promocao.md', caminho: 'lea-core/memoria/tiers-e-promocao.md', nivel: 2, id: '0x7a3f20', title: 'Tiers e promoção', tier: 'hot', strength: 0.9},
  {tipo: 'pasta', nome: 'pessoal', caminho: 'pessoal', nivel: 0, id: null, title: 'pessoal', tier: null, strength: null},
  {tipo: 'pagina', nome: 'notas.md', caminho: 'pessoal/notas.md', nivel: 1, id: '0xnota2', title: 'Notas pessoais', tier: 'cold', strength: 0.3}
];

const CORPO = [
  '## Fórmula',
  '',
  'Cada página carrega uma força entre 0 e 1. A força cai com o tempo',
  'e sobe quando um agente lê. Ver [[tiers-e-promocao]] e [[pagina-que-nao-existe]].',
  '',
  '```python',
  'forca = base * exp(-dt / meia_vida)',
  '```',
  '',
  '| TIER | MEIA-VIDA |',
  '| --- | --- |',
  '| HOT | 3 dias |',
  '| WARM | 21 dias |',
  '',
  '- Força abaixo de 0.25 rebaixa o tier na consolidação',
  '  das 23h.',
  '- Três acessos em 48h promovem. Ver [[notas]].',
  '',
  'O `strength` fica no índice, não no arquivo.'
].join('\n');

const PAGINA = {
  id: '0x7a3f19',
  path: 'lea-core/memoria/decaimento-de-forca.md',
  slug: 'lea-core/decaimento-de-forca',
  title: 'Decaimento de força da memória',
  body: CORPO,
  tier: 'warm',
  // A força armazenada e a projetada são diferentes de propósito: a tela mostra
  // a de agora, que já desceu desde o último acesso.
  strength: 0.71,
  tags: ['memoria', 'arquitetura'],
  created_by: 'codex',
  updated_by: 'claude-code',
  links: ['tiers-e-promocao', 'pagina-que-nao-existe', 'notas'],
  backlinks: [{id: '0xadr07', path: 'lea-core/decisoes/adr-07-decaimento.md', title: 'ADR-07 decaimento'}],
  projection: {now: 0.1810, in_7d: 0.0910, in_30d: 0.0688}
};

const VERSOES = [
  {sha: '79e8eca387a7856572495c114fcc0a0b12f758cd', author: 'lea', at: '2026-12-13T14:30:00+00:00', message: 'ajusta meia-vida do tier warm para 21d'},
  {sha: '9e1b4d06f1ab2c3d4e5f60718293a4b5c6d7e8f9', author: 'claude-code', at: '2026-12-12T23:00:00+00:00', message: 'consolida notas\nde 3 sessões'}
];

const GRAFO = {
  nodes: [
    {id: '0x7a3f19', title: 'Decaimento de força', path: 'lea-core/memoria/decaimento-de-forca.md', tier: 'warm', depth: 0},
    {id: '0x7a3f20', title: 'Tiers e promoção', path: 'lea-core/memoria/tiers-e-promocao.md', tier: 'hot', depth: 1},
    {id: '0xadr07', title: 'ADR-07 decaimento', path: 'lea-core/decisoes/adr-07-decaimento.md', tier: 'cold', depth: 1},
    {id: '0xnota1', title: 'Notas', path: 'lea-core/memoria/notas.md', tier: 'cold', depth: 2}
  ],
  edges: [
    {from: '0x7a3f19', to: '0x7a3f20'},
    {from: '0x7a3f19', to: '0xadr07'},
    {from: '0xadr07', to: '0xnota1'},
    // Link para página que o grafo não trouxe: acontece no limite da
    // profundidade e quando a página de destino foi apagada.
    {from: '0x7a3f20', to: '0xfantasma'},
    {from: '0x7a3f20', to: '0xadr07'},
    // A mesma aresta ao contrário: a rota junta por nível e repete.
    {from: '0xadr07', to: '0x7a3f20'}
  ],
  profundidade: 2
};

const ESTADO = {
  paginas: f('pronto', {arvore: ARVORE, total: 6, por_tier: {hot: 2, warm: 1, cold: 3}}),
  projetos: f('pronto', [{id: 1, slug: 'lea-core', name: 'lea-core'}]),
  pagina: f('pronto', PAGINA),
  versoes: f('pronto', VERSOES),
  grafo: f('pronto', GRAFO)
};
const OPCOES = {agora: AGORA, selecionado: '0x7a3f19', aba: 'pagina'};
const cheia = (extra) => P.memoria(ESTADO, U, Object.assign({}, OPCOES, extra || {}));

// --- a invariante, nos quatro estados de fatia ------------------------------

teste('estado vazio não inventa número nenhum', () => {
  const v = P.memoria({}, U, {agora: AGORA});
  assert.deepEqual(v.tree, []);
  assert.deepEqual(v.versions, []);
  assert.deepEqual(v.meta, []);
  assert.equal(v.page, null);
  assert.equal(v.treeTotal, '—');
  assert.equal(v.versionsTotal, '—');
  assert.equal(v.forca.valor, '—');
  assert.equal(v.forca.bar, '', 'barra de força vazia não pode virar barra em zero');
  assert.equal(v.graphResumo, '—');
  assert.equal(v.links.entradaTotal, '—');
  assert.equal(v.links.saidaTotal, '—');
  assert.match(v.treeAviso.texto, /carregando/);
});

teste('fatia com erro mostra o erro, não um zero', () => {
  const v = P.memoria({
    paginas: f('erro', null, '401 sem token'),
    versoes: f('erro', null, '404 página sumiu')
  }, U, {agora: AGORA, selecionado: '0x7a3f19'});
  assert.match(v.treeAviso.texto, /erro ao ler páginas: 401 sem token/);
  assert.equal(v.treeTotal, '—', 'erro não pode virar contagem zero');
  assert.match(v.versionsAviso.texto, /erro ao ler versões: 404 página sumiu/);
  assert.equal(v.versionsTotal, '—', 'erro não pode virar "0 versões"');
  assert.ok(!/\d/.test(v.treeTotal + v.versionsTotal), 'nenhum dígito pode sair de fatia com erro');
});

teste('árvore vazia é distinguível de árvore carregando', () => {
  const vazio = {arvore: [], total: 0, por_tier: {}};
  const carregando = P.memoria({paginas: f('carregando', null)}, U, {agora: AGORA});
  const pronta = P.memoria({paginas: f('pronto', vazio)}, U, {agora: AGORA});
  const marcada = P.memoria({paginas: f('vazio', null)}, U, {agora: AGORA});
  assert.match(carregando.treeAviso.texto, /carregando páginas/);
  assert.match(pronta.treeAviso.texto, /nenhuma página na wiki/);
  assert.match(marcada.treeAviso.texto, /sem páginas/);
  assert.equal(new Set([carregando.treeAviso.texto, pronta.treeAviso.texto, marcada.treeAviso.texto]).size, 3,
    'os três estados têm que dizer coisas diferentes');
  // A árvore pronta e vazia sabe que a wiki tem zero página; a que não chegou
  // não sabe nada e não pode dizer zero.
  assert.equal(pronta.treeTotal, '0');
  assert.equal(carregando.treeTotal, '—');
});

teste('os quatro estados da fatia de versões dizem coisas diferentes', () => {
  const o = {agora: AGORA, selecionado: '0x7a3f19', aba: 'pagina'};
  const textos = ['carregando', 'pronto', 'vazio', 'erro'].map((e) => {
    const v = P.memoria({versoes: f(e, e === 'pronto' ? [] : null, 'sem git')}, U, o);
    return v.versionsAviso.texto;
  });
  assert.equal(new Set(textos).size, 4, 'os quatro estados viraram ' + JSON.stringify(textos));
  textos.forEach((t) => assert.ok(t, 'nenhum estado pode ficar sem explicação'));
});

// --- árvore -----------------------------------------------------------------

teste('contagem da pasta conta as páginas dela, e só', () => {
  const v = cheia();
  const por = {};
  v.tree.forEach((t) => { if (t.tipo !== 'pagina') por[t.caminho] = t.count; });
  assert.deepEqual(por, {
    'handoffs': '1',
    'lea-core': '4',
    'lea-core/decisoes': '1',
    'lea-core/memoria': '3',
    'pessoal': '1'
  });
  assert.equal(v.treeTotal, '6');
});

teste('pasta de projeto conhecido é marcada como projeto', () => {
  const v = cheia();
  const tipo = (c) => v.tree.find((t) => t.caminho === c).tipo;
  assert.equal(tipo('lea-core'), 'projeto');
  assert.equal(tipo('handoffs'), 'pasta', 'pasta que não é projeto não vira projeto');
  assert.equal(tipo('pessoal'), 'pasta', 'projeto é o que veio na fatia projetos, não todo nível 0');
  assert.equal(tipo('lea-core/memoria'), 'pasta');
});

teste('só a página selecionada ganha realce, e é a certa', () => {
  const v = cheia();
  const realçadas = v.tree.filter((t) => t.selecionado);
  assert.equal(realçadas.length, 1);
  assert.equal(realçadas[0].alvo, '0x7a3f19');
  assert.equal(realçadas[0].bc, U.C.mag);
  const outra = v.tree.find((t) => t.alvo === '0x7a3f20');
  assert.equal(outra.bc, 'transparent', 'página não selecionada não pode ter a borda de seleção');
});

teste('recuo e alvo saem do nível e do tipo do nó', () => {
  const v = cheia();
  const pagina = v.tree.find((t) => t.alvo === '0x7a3f19');
  assert.equal(pagina.pad, '36px', 'nível 2 recua 8 + 2*14');
  assert.equal(pagina.icon, '·');
  assert.equal(v.tree.find((t) => t.caminho === 'handoffs').pad, '8px');
  // O alvo de uma pasta é o caminho; o de uma página é o id. É com isso que o
  // index.html anexa `pick`.
  assert.equal(v.tree.find((t) => t.caminho === 'handoffs').alvo, 'handoffs');
});

teste('pasta fechada esconde o que está dentro, inclusive subpasta', () => {
  const v = cheia({abertas: {'handoffs': true, 'pessoal': true}});
  const caminhos = v.tree.map((t) => t.caminho);
  assert.ok(caminhos.indexOf('lea-core') >= 0, 'a pasta fechada continua na lista');
  assert.equal(v.tree.find((t) => t.caminho === 'lea-core').icon, '▸');
  assert.equal(caminhos.indexOf('lea-core/memoria'), -1, 'subpasta de pasta fechada não aparece');
  assert.equal(caminhos.indexOf('lea-core/memoria/decaimento-de-forca.md'), -1);
  assert.ok(caminhos.indexOf('handoffs/hf-0x1bb0.md') >= 0, 'pasta aberta continua mostrando as páginas');
  assert.equal(v.tree.find((t) => t.caminho === 'handoffs').icon, '▾');
});

teste('rótulo da árvore não traz título de várias linhas', () => {
  const v = cheia();
  v.tree.forEach((t) => {
    assert.ok(t.label.indexOf('\n') === -1, 'rótulo com quebra de linha quebra a lista: ' + t.label);
  });
  assert.equal(v.tree.find((t) => t.alvo === '0xd09cbe').label, 'hf-0x1bb0.md');
});

// --- página corrente ---------------------------------------------------------

teste('detalhe de outra página não passa por selecionada', () => {
  const outra = Object.assign({}, PAGINA, {id: '0xoutra', path: 'pessoal/notas.md'});
  const v = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', outra)}), U, OPCOES);
  assert.equal(v.page, null, 'o corpo de outra página não pode aparecer com a seleção atual');
  assert.match(v.pageAviso.texto, /carregando página/);
  assert.deepEqual(v.meta, []);
  assert.equal(v.forca.valor, '—', 'força de outra página é pior que força nenhuma');
});

teste('nada selecionado pede seleção em vez de dizer que está carregando', () => {
  const v = P.memoria(ESTADO, U, {agora: AGORA});
  assert.equal(v.page, null);
  assert.match(v.pageAviso.texto, /selecione uma página/);
  assert.match(v.linksAviso.texto, /selecione uma página/);
  assert.match(v.graphAviso.texto, /selecione uma página/);
});

teste('corpo da página vira blocos, sem HTML montado aqui', () => {
  const v = cheia();
  assert.deepEqual(v.page.blocks.map((b) => b.tipo),
    ['titulo', 'paragrafo', 'codigo', 'tabela', 'lista', 'paragrafo']);
  const titulo = v.page.blocks[0];
  assert.equal(titulo.nivel, 2);
  assert.equal(titulo.texto, 'Fórmula');
  const codigo = v.page.blocks[2];
  assert.equal(codigo.lingua, 'python');
  assert.equal(codigo.texto, 'forca = base * exp(-dt / meia_vida)');
  assert.ok(codigo.texto.indexOf('```') === -1, 'a cerca não pode entrar no código');
  const tabela = v.page.blocks[3];
  assert.deepEqual(tabela.cabecalho, ['TIER', 'MEIA-VIDA']);
  assert.deepEqual(tabela.linhas, [['HOT', '3 dias'], ['WARM', '21 dias']]);
  const itens = v.page.blocks[4].itens;
  assert.equal(itens.length, 2);
  // Item de lista quebrado em duas linhas é um item só -- é assim que os
  // corpos reais (`select body from pages`) escrevem, com a continuação
  // indentada.
  assert.equal(itens[0].partes.map((x) => x.texto).join(''),
    'Força abaixo de 0.25 rebaixa o tier na consolidação das 23h.');
  // Linhas soltas de um mesmo parágrafo entram juntas, não uma por bloco.
  assert.ok(v.page.blocks[1].partes[0].texto.indexOf('com o tempo e sobe') > 0,
    'as duas linhas do parágrafo têm que virar um parágrafo só');
});

teste('wikilink para página existente ganha alvo; para inexistente, não', () => {
  const v = cheia();
  const partes = [];
  v.page.blocks.forEach((b) => {
    (b.partes || []).forEach((x) => partes.push(x));
    (b.itens || []).forEach((i) => i.partes.forEach((x) => partes.push(x)));
  });
  const achar = (slug) => partes.find((x) => x.slug === slug);
  assert.equal(achar('tiers-e-promocao').alvo, '0x7a3f20', 'o nome do arquivo resolve pela árvore');
  assert.equal(achar('pagina-que-nao-existe').alvo, null, 'link para página inexistente não pode ganhar destino');
  // `notas.md` existe em duas pastas: resolver pelo nome apontaria para uma
  // das duas na sorte.
  assert.equal(achar('notas').alvo, null, 'nome repetido em duas pastas não pode resolver');
  const codigo = partes.find((x) => x.codigo);
  assert.equal(codigo.texto, 'strength', 'código inline não pode virar texto comum');
});

teste('wikilink com caminho inteiro resolve mesmo com nome repetido', () => {
  const corpo = 'Ver [[lea-core/memoria/notas]] e [[Decaimento-De-Força]].';
  const v = P.memoria(
    Object.assign({}, ESTADO, {pagina: f('pronto', Object.assign({}, PAGINA, {body: corpo}))}),
    U, OPCOES);
  const partes = v.page.blocks[0].partes.filter((x) => x.slug);
  assert.equal(partes[0].alvo, '0xnota1', 'o caminho inteiro desempata o nome repetido');
  // `normalize_slug` do Python tira acento e caixa; sem a mesma normalização
  // aqui, todo link escrito à mão pareceria quebrado.
  assert.equal(partes[1].alvo, '0x7a3f19');
});

teste('página sem corpo é distinguível de página que não chegou', () => {
  const vazia = Object.assign({}, PAGINA, {body: ''});
  const v = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', vazia)}), U, OPCOES);
  assert.deepEqual(v.page.blocks, []);
  assert.match(v.blocksAviso.texto, /página sem corpo/);
  const semFatia = P.memoria(Object.assign({}, ESTADO, {pagina: f('carregando', null)}), U, OPCOES);
  assert.match(semFatia.blocksAviso.texto, /carregando página/);
  assert.notEqual(v.blocksAviso.texto, semFatia.blocksAviso.texto);
});

teste('fatia pronta sem página diz que não achou, em vez de carregar para sempre', () => {
  const v = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', null)}), U, OPCOES);
  assert.equal(v.page, null);
  assert.match(v.pageAviso.texto, /página não encontrada/);
  assert.equal(v.pageAviso.cor, U.C.yel, 'não achar a página selecionada é aviso, não repouso');
  assert.doesNotMatch(v.pageAviso.texto, /carregando/);
});

teste('metadados que o daemon não dá ficam em traço', () => {
  const v = cheia();
  const por = {};
  v.meta.forEach((m) => { por[m.label] = m.value; });
  // Nenhum dos três sai de GET /api/pages/{id}: last_access_at e
  // access_count_7d estão na tabela mas não na resposta, e tamanho em tokens
  // só existe no /api/memory-suggestions.
  assert.equal(por['último acesso'], '—');
  assert.equal(por['acessos 7d'], '—');
  assert.equal(por.tokens, '—');
  assert.ok(!/\d/.test(por['último acesso'] + por['acessos 7d'] + por.tokens),
    'campo que o daemon não mede não pode sair com número');
  // E o que ele dá, sai.
  assert.equal(por.tier, 'WARM');
  assert.equal(por.id, '0x7a3f19');
  assert.equal(por.autor, 'claude-code');
});

teste('tier e tags vêm da resposta, não de palpite', () => {
  const v = cheia();
  assert.equal(v.page.tier, 'WARM');
  assert.equal(v.page.tierColor, U.C.cyan);
  assert.deepEqual(v.page.tags.map((t) => t.label), ['#memoria', '#arquitetura']);
  const semTier = P.memoria(
    Object.assign({}, ESTADO, {pagina: f('pronto', Object.assign({}, PAGINA, {tier: null, tags: []}))}),
    U, OPCOES);
  assert.equal(semTier.page.tier, '—');
  assert.deepEqual(semTier.page.tags, []);
});

// --- força --------------------------------------------------------------------

teste('força é a projetada pelo daemon, não a armazenada nem conta local', () => {
  const v = cheia();
  assert.equal(v.forca.valor, '0.18', 'a tela mostra a força de agora (projection.now)');
  assert.equal(v.forca.origem, 'projeção');
  assert.deepEqual(v.forca.pontos.map((p) => p.rotulo), ['agora', '7d', '30d']);
  assert.deepEqual(v.forca.pontos.map((p) => p.valor), ['0.18', '0.09', '0.07']);
  assert.equal(v.forca.bar, U.bar(0.181, 10));
  // Três medidas, três pontos: o protótipo desenhava quinze passos de curva.
  assert.equal(v.forca.pontos.length, 3);
});

teste('sem projeção a força não é inventada, e a origem é dita', () => {
  const semProj = Object.assign({}, PAGINA);
  delete semProj.projection;
  const v = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', semProj)}), U, OPCOES);
  assert.equal(v.forca.valor, '0.71', 'a força armazenada ainda é medida do daemon');
  assert.equal(v.forca.origem, 'força armazenada');
  assert.deepEqual(v.forca.pontos, [], 'sem projeção não há curva');
  assert.match(v.forcaAviso.texto, /sem projeção de força/);

  const semNada = Object.assign({}, semProj);
  delete semNada.strength;
  const w = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', semNada)}), U, OPCOES);
  assert.equal(w.forca.valor, '—');
  assert.equal(w.forca.bar, '');
  assert.equal(w.forca.origem, null);
});

// --- versões --------------------------------------------------------------------

teste('versão mostra sha curto, autor e quando, sem inventar nada', () => {
  const v = cheia();
  assert.equal(v.versions.length, 2);
  assert.equal(v.versions[0].sha, '79e8eca');
  assert.equal(v.versions[0].shaCompleto, VERSOES[0].sha);
  assert.equal(v.versions[0].when, 'há 2h');
  assert.equal(v.versions[0].agent, 'lea');
  assert.equal(v.versions[0].hColor, U.harness('lea').hColorSolid);
  assert.equal(v.versions[1].hColor, U.harness('claude-code').hColorSolid);
  assert.notEqual(v.versions[0].hColor, v.versions[1].hColor, 'cada autor com a cor do seu harness');
  assert.ok(v.versions[1].msg.indexOf('\n') === -1, 'mensagem de commit entra em uma linha');
  assert.equal(v.versionsTotal, '2');
  assert.equal(v.caminho.sha, '79e8eca', 'o sha do cabeçalho é o da versão mais recente');
  assert.equal(v.caminho.texto, 'lea-core/memoria/decaimento-de-forca.md');
  assert.equal(v.caminho.pasta, 'lea-core/memoria/');
  assert.equal(v.caminho.arquivo, 'decaimento-de-forca.md');
});

teste('página sem versões no git diz isso, e não some', () => {
  const v = P.memoria(Object.assign({}, ESTADO, {versoes: f('pronto', [])}), U, OPCOES);
  assert.deepEqual(v.versions, []);
  assert.match(v.versionsAviso.texto, /sem versão no git/);
  assert.equal(v.versionsTotal, '0', 'fatia pronta e vazia sabe que são zero versões');
  assert.equal(v.caminho.sha, '—', 'sem versão não há sha para o cabeçalho');
  // E o resto da tela continua de pé.
  assert.equal(v.page.id, '0x7a3f19');
});

teste('versões em outro formato de fatia continuam sendo lidas', () => {
  // A rota devolve {versions: [...]}; a loja pode guardar a lista direta.
  const v = P.memoria(Object.assign({}, ESTADO, {versoes: f('pronto', {versions: VERSOES})}), U, OPCOES);
  assert.equal(v.versions.length, 2);
  assert.equal(v.versions[0].sha, '79e8eca');
});

// --- ligações --------------------------------------------------------------------

teste('ligações de entrada e saída saem separadas e contadas', () => {
  const v = cheia();
  assert.deepEqual(v.links.entrada.map((l) => l.label), ['lea-core/decisoes/adr-07-decaimento']);
  assert.equal(v.links.entrada[0].alvo, '0xadr07');
  assert.deepEqual(v.links.saida.map((l) => l.label), ['tiers-e-promocao', 'pagina-que-nao-existe', 'notas']);
  assert.equal(v.links.entradaTotal, '1');
  assert.equal(v.links.saidaTotal, '3');
  assert.notEqual(v.links.entrada[0].cor, v.links.saida[0].cor, 'entrada e saída não podem ter a mesma cor');
});

teste('ligação de saída sem página correspondente não ganha destino', () => {
  const v = cheia();
  const porRotulo = {};
  v.links.saida.forEach((l) => { porRotulo[l.label] = l; });
  assert.equal(porRotulo['tiers-e-promocao'].alvo, '0x7a3f20');
  assert.equal(porRotulo['tiers-e-promocao'].pendente, false);
  assert.equal(porRotulo['pagina-que-nao-existe'].alvo, null);
  assert.equal(porRotulo['pagina-que-nao-existe'].pendente, true);
  assert.equal(porRotulo['notas'].pendente, true, 'destino ambíguo é destino pendente');
});

teste('página sem ligação nenhuma diz isso em vez de ficar muda', () => {
  const sozinha = Object.assign({}, PAGINA, {links: [], backlinks: []});
  const v = P.memoria(Object.assign({}, ESTADO, {pagina: f('pronto', sozinha)}), U, OPCOES);
  assert.deepEqual(v.links.entrada, []);
  assert.deepEqual(v.links.saida, []);
  assert.match(v.linksAviso.texto, /sem ligações/);
  assert.equal(v.links.entradaTotal, '0', 'a página chegou: zero ligação é contagem, não ausência de dado');
  const semPagina = P.memoria(Object.assign({}, ESTADO, {pagina: f('erro', null, '404')}), U, OPCOES);
  assert.equal(semPagina.links.entradaTotal, '—', 'página que não chegou não conta zero ligação');
  assert.match(semPagina.linksAviso.texto, /erro ao ler página: 404/);
});

// --- grafo --------------------------------------------------------------------

teste('grafo sai como descrição de dados, não como SVG', () => {
  const v = cheia();
  assert.doesNotThrow(() => JSON.stringify(v.graph), 'o grafo tem que ser dado puro');
  assert.equal(v.graph.viewBox, '0 0 800 600');
  assert.equal(typeof v.graph.nos[0].x, 'number');
  assert.equal(typeof v.graph.nos[0].y, 'number');
  assert.equal(v.graph.nos.length, 4);
  assert.equal(v.graph.arestas.length, 4, 'a mesma aresta ao contrário é uma aresta só');
  assert.equal(v.graphResumo, '4 nós · 4 arestas · profundidade 2');
  // O rótulo é o caminho sem extensão: é o que o leitor reconhece no desenho.
  assert.deepEqual(v.graph.nos.map((n) => n.rotulo).sort(), [
    'lea-core/decisoes/adr-07-decaimento',
    'lea-core/memoria/decaimento-de-forca',
    'lea-core/memoria/notas',
    'lea-core/memoria/tiers-e-promocao'
  ]);
});

teste('o anel afasta os nós em vez de empilhar todos no centro', () => {
  const v = cheia();
  const dist = (n) => Math.round(Math.hypot(n.x - 400, n.y - 300));
  const por = {};
  v.graph.nos.forEach((n) => { por[n.papel] = (por[n.papel] || []).concat(dist(n)); });
  assert.deepEqual(por.atual, [0], 'a página do grafo fica no centro');
  por.direto.forEach((d) => assert.ok(d > 0, 'nó direto empilhado no centro não é desenho, é borrão'));
  // Cada grau mais longe que o anterior: é o que faz o desenho ser lido como
  // vizinhança em vez de nuvem.
  assert.ok(Math.min.apply(null, por.segundo) > Math.max.apply(null, por.direto),
    'segundo grau tem que cair fora do anel dos diretos: ' + JSON.stringify(por));
  const posicoes = v.graph.nos.map((n) => n.x + ',' + n.y);
  assert.equal(new Set(posicoes).size, posicoes.length, 'dois nós na mesma posição viram um só: ' + posicoes);
  v.graph.nos.forEach((n) => {
    assert.ok(n.x >= 0 && n.x <= 800 && n.y >= 0 && n.y <= 600, 'nó fora do viewBox não aparece: ' + n.x + ',' + n.y);
  });
});

teste('aresta cuja ponta não veio na resposta não vira linha', () => {
  const v = cheia();
  assert.equal(v.graph.descartadas, 1, 'a aresta para 0xfantasma tem que ser descartada');
  const ids = v.graph.nos.map((n) => n.id);
  v.graph.arestas.forEach((a) => {
    assert.ok(ids.indexOf(a.deId) >= 0 && ids.indexOf(a.paraId) >= 0,
      'aresta apontando para nó que não existe: ' + a.deId + ' -> ' + a.paraId);
    assert.equal(typeof a.x1, 'number');
    assert.ok(!isNaN(a.x2) && !isNaN(a.y2), 'ponta sem posição viraria linha para o canto da tela');
    assert.equal(v.graph.nos[a.de].id, a.deId, 'o par de índices tem que bater com a lista de nós');
    assert.equal(v.graph.nos[a.para].id, a.paraId);
  });
});

teste('nó atual, direto e de segundo grau são distinguíveis', () => {
  const v = cheia();
  const por = {};
  v.graph.nos.forEach((n) => { por[n.id] = n; });
  assert.equal(por['0x7a3f19'].papel, 'atual');
  assert.equal(por['0x7a3f20'].papel, 'direto');
  assert.equal(por['0xnota1'].papel, 'segundo');
  assert.equal(new Set(Object.keys(por).map((k) => por[k].cor)).size, 3, 'três papéis, três cores');
  assert.equal(por['0x7a3f19'].cor, U.C.mag);
  assert.equal(por['0x7a3f20'].cor, U.C.cyan);
  assert.ok(por['0x7a3f19'].r > por['0xnota1'].r, 'o nó atual é maior que o de segundo grau');
  // A aresta que sai da página atual é a destacada.
  const daAtual = v.graph.arestas.filter((a) => a.doAtual);
  assert.equal(daAtual.length, 2);
  daAtual.forEach((a) => assert.equal(a.cor, U.C.mag));
  v.graph.arestas.filter((a) => !a.doAtual).forEach((a) => assert.equal(a.cor, U.C.cyan));
});

teste('posição do nó não depende da ordem em que a resposta veio', () => {
  const v = cheia();
  const embaralhado = {
    nodes: [GRAFO.nodes[2], GRAFO.nodes[3], GRAFO.nodes[0], GRAFO.nodes[1]],
    edges: GRAFO.edges.slice().reverse(),
    profundidade: 2
  };
  const w = P.memoria(Object.assign({}, ESTADO, {grafo: f('pronto', embaralhado)}), U, OPCOES);
  const pos = (saida) => saida.graph.nos.map((n) => n.id + '@' + n.x + ',' + n.y).sort();
  assert.deepEqual(pos(w), pos(v), 'o grafo não pode embaralhar a cada refetch');
  // E a posição é a do anel, não a da ordem de chegada: o nó atual no centro.
  const atual = v.graph.nos.find((n) => n.papel === 'atual');
  assert.equal(atual.x, 400);
  assert.equal(atual.y, 300);
  const diretos = v.graph.nos.filter((n) => n.papel === 'direto').map((n) => n.id);
  assert.deepEqual(diretos, ['0xadr07', '0x7a3f20'], 'o anel é ordenado por caminho');
});

teste('grafo de outra página não é desenhado como se fosse o desta', () => {
  const deOutra = {
    nodes: [{id: '0xnota2', title: 'Notas pessoais', path: 'pessoal/notas.md', tier: 'cold', depth: 0}],
    edges: [], profundidade: 2
  };
  const v = P.memoria(Object.assign({}, ESTADO, {grafo: f('pronto', deOutra)}), U, OPCOES);
  assert.deepEqual(v.graph.nos, [], 'a vizinhança de outra página não é a desta');
  assert.deepEqual(v.graph.arestas, []);
  assert.equal(v.graphResumo, '—');
  assert.match(v.graphAviso.texto, /carregando grafo/);
});

teste('resumo do grafo não inventa profundidade nem contagem', () => {
  const semProfundidade = {nodes: GRAFO.nodes, edges: GRAFO.edges};
  const v = P.memoria(Object.assign({}, ESTADO, {grafo: f('pronto', semProfundidade)}), U, OPCOES);
  assert.equal(v.graphResumo, '4 nós · 4 arestas');
  assert.ok(!/profundidade/.test(v.graphResumo), 'profundidade não vem na resposta da rota');
  const erro = P.memoria(Object.assign({}, ESTADO, {grafo: f('erro', null, '500')}), U, OPCOES);
  assert.equal(erro.graphResumo, '—');
  assert.match(erro.graphAviso.texto, /erro ao ler grafo: 500/);
});

teste('página sem ligação nenhuma tem grafo de um nó só, e avisa', () => {
  const so = {nodes: [GRAFO.nodes[0]], edges: [], profundidade: 2};
  const v = P.memoria(Object.assign({}, ESTADO, {grafo: f('pronto', so)}), U, OPCOES);
  assert.equal(v.graph.nos.length, 1, 'a página continua desenhada');
  assert.deepEqual(v.graph.arestas, []);
  assert.match(v.graphAviso.texto, /sem ligações/);
  assert.equal(v.graphResumo, '1 nós · 0 arestas · profundidade 2');
});

// --- abas --------------------------------------------------------------------

teste('a aba ativa troca o painel e o realce', () => {
  const pagina = cheia();
  const grafo = cheia({aba: 'grafo'});
  assert.equal(pagina.memPage, true);
  assert.equal(pagina.memGraph, false);
  assert.equal(grafo.memPage, false);
  assert.equal(grafo.memGraph, true);
  assert.equal(pagina.memTabs[0].color, U.C.cyan);
  assert.equal(pagina.memTabs[1].color, U.C.mut);
  assert.equal(grafo.memTabs[1].color, U.C.cyan);
  assert.deepEqual(grafo.memTabs.map((t) => t.aba), ['pagina', 'grafo']);
  // 'page'/'graph' são os nomes que o estado da tela usava no protótipo.
  assert.equal(cheia({aba: 'graph'}).memGraph, true);
  assert.equal(cheia({aba: 'page'}).memPage, true);
  // Aba desconhecida cai na página, e não some com os dois painéis.
  const torta = cheia({aba: 'banana'});
  assert.equal(torta.memPage, true);
  assert.equal(torta.memGraph, false);
});

console.log('\n' + feitos + ' testes da Memória');
