// Mapeador da tela 04 MEMÓRIA: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio (o `agora` entra
// por parâmetro) e sem React.createElement. O protótipo montava o SVG do grafo
// aqui dentro; aqui sai a *descrição* dele -- nós com posição e papel, arestas
// como par de índices -- e quem desenha é o index.html. Posição é apresentação
// derivada; quem está ligado a quem é dado.
//
// A regra que manda: nenhum valor é inventado. Força, último acesso, acessos
// em 7d, contagem de tokens e número de versões só aparecem se vierem do
// daemon. O protótipo que esta tela substitui mostrava "0.71", "acessos 7d 14"
// e "17 nós · 24 arestas · profundidade 2" com o daemon desligado.
//
// Fatias lidas de `LeaDados.estado`:
//
//   paginas   {arvore[], total, por_tier}             GET /api/tree      (já na loja)
//   projetos  [{id, slug, name, ...}]                 GET /api/projects  (já na loja)
//   pagina    corpo de GET /api/pages/{id}            fatia a criar
//   versoes   corpo de GET /api/pages/{id}/versions   fatia a criar
//   grafo     corpo de GET /api/pages/{id}/graph      fatia a criar
//
// As três últimas não existem em lea-dados.js: são por página, e a loja hoje
// só carrega fatias globais. A forma que este arquivo lê é a que a rota
// devolve, sem renomear campo (`body`, `links`, `backlinks`, `projection`,
// `nodes`, `edges`, `from`, `to`) -- menos `grafo.profundidade`, que a rota não
// devolve e a loja tem que guardar do pedido. Enquanto as fatias não
// existirem, a tela mostra o estado delas em vez de corpo, versão ou grafo
// plausíveis.
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var TRACO = '—';

  // Geometria do grafo: raio do anel e tamanho do nó por profundidade.
  var TELA = {largura: 800, altura: 600, cx: 400, cy: 300};
  var ANEIS = [0, 150, 260, 340];
  var RAIOS = [11, 7, 4, 4];

  // --- texto --------------------------------------------------------------

  // Título e mensagem de commit chegam com quebra de linha dentro: o título de
  // uma página de handoff é a tarefa inteira, com parágrafos (conferido em
  // `select title from pages` do ~/.lea/lea.db). Quem corta é
  // assets/lea-eventos.js, que o Overview e o Console já usam -- uma segunda
  // cópia divergiria do primeiro ajuste em diante.
  function ev() { return window.LeaEventos; }

  function umaLinha(valor) {
    return ev().primeiraLinha(valor);
  }

  function semExtensao(caminho) {
    return String(caminho === null || caminho === undefined ? '' : caminho).replace(/\.md$/i, '');
  }

  // Mesma normalização que o `normalize_slug` do Python faz no destino de um
  // wikilink: minúsculas e sem acento. Sem isto `[[Decaimento]]` nunca acharia
  // a página `memoria/decaimento`, e toda ligação pareceria quebrada.
  function chaveDeSlug(valor) {
    return semExtensao(valor).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function corDoTier(tier, u) {
    var mapa = {hot: u.C.mag, warm: u.C.cyan, cold: u.C.mut};
    return mapa[String(tier || '').toLowerCase()] || u.C.off;
  }

  // Força é 0..1 com duas casas, e lea-ui.js não tem formatador para isso
  // (`pct` arredonda para inteiro, `num` encurta milhar).
  function doisDecimais(valor) {
    if (valor === null || valor === undefined || valor === '' || isNaN(Number(valor))) return TRACO;
    return Number(valor).toFixed(2);
  }

  // --- corpo da página em blocos -----------------------------------------
  // O template renderiza título, parágrafo, código, lista e tabela. Markdown
  // vira descrição de blocos aqui, e não HTML: montar marcação no mapeador
  // devolveria o problema que a camada 3 existe para separar.

  var INLINE = /\[\[([^\]\n]+)\]\]|`([^`\n]+)`/g;

  // Wikilink vira parte com `alvo` (id da página, quando `resolver` acha ela
  // na árvore); código inline vira parte com `codigo`. Negrito e itálico ficam
  // de fora: o template não tem estilo para eles.
  function partesDoTexto(texto, resolver) {
    var fonte = String(texto === null || texto === undefined ? '' : texto);
    var partes = [];
    var pos = 0;
    var achado;
    INLINE.lastIndex = 0;
    while ((achado = INLINE.exec(fonte)) !== null) {
      if (achado.index > pos) partes.push(parteSimples(fonte.slice(pos, achado.index)));
      if (achado[1] !== undefined) {
        var slug = achado[1].trim();
        partes.push({
          texto: slug, codigo: false, slug: slug,
          alvo: (resolver && resolver(slug)) || null
        });
      } else {
        partes.push({texto: achado[2], codigo: true, slug: null, alvo: null});
      }
      pos = achado.index + achado[0].length;
    }
    if (pos < fonte.length) partes.push(parteSimples(fonte.slice(pos)));
    return partes;
  }

  function parteSimples(texto) {
    return {texto: texto, codigo: false, slug: null, alvo: null};
  }

  function celulas(linha) {
    return String(linha).trim().replace(/^\|/, '').replace(/\|$/, '')
      .split('|').map(function (c) { return c.trim(); });
  }

  function blocosDoCorpo(corpo, resolver) {
    var linhas = String(corpo === null || corpo === undefined ? '' : corpo).split(/\r?\n/);
    var blocos = [];
    var paragrafo = [];
    var lista = null;
    var i = 0;

    function fecharParagrafo() {
      if (!paragrafo.length) return;
      blocos.push({tipo: 'paragrafo', partes: partesDoTexto(paragrafo.join(' '), resolver)});
      paragrafo = [];
    }

    function fecharLista() {
      if (!lista) return;
      blocos.push({
        tipo: 'lista', ordenada: lista.ordenada,
        itens: lista.crus.map(function (cru) {
          return {partes: partesDoTexto(cru, resolver)};
        })
      });
      lista = null;
    }

    function fecharTudo() { fecharParagrafo(); fecharLista(); }

    while (i < linhas.length) {
      var linha = linhas[i];

      var cerca = /^\s*```+\s*(\S*)\s*$/.exec(linha);
      if (cerca) {
        fecharTudo();
        var codigo = [];
        i += 1;
        while (i < linhas.length && !/^\s*```+\s*$/.test(linhas[i])) {
          codigo.push(linhas[i]);
          i += 1;
        }
        i += 1; // a cerca de fechamento, ou o fim do arquivo
        blocos.push({tipo: 'codigo', lingua: cerca[1] || null, texto: codigo.join('\n')});
        continue;
      }

      var titulo = /^(#{1,6})\s+(.*)$/.exec(linha);
      if (titulo) {
        fecharTudo();
        blocos.push({
          tipo: 'titulo', nivel: titulo[1].length,
          texto: umaLinha(titulo[2]), partes: partesDoTexto(titulo[2], resolver)
        });
        i += 1;
        continue;
      }

      var item = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(linha);
      if (item) {
        fecharParagrafo();
        var ordenada = /^\s*\d/.test(linha);
        if (!lista || lista.ordenada !== ordenada) {
          fecharLista();
          lista = {ordenada: ordenada, crus: []};
        }
        lista.crus.push(item[1]);
        i += 1;
        continue;
      }

      if (/^\s*$/.test(linha)) {
        fecharTudo();
        i += 1;
        continue;
      }

      // Item de lista que passou de uma linha: a continuação vem indentada e
      // pertence ao mesmo marcador. Sem isto, metade de cada item do corpo real
      // de um handoff vira um parágrafo solto no meio da lista.
      if (lista && lista.crus.length && /^\s+\S/.test(linha)) {
        lista.crus[lista.crus.length - 1] += ' ' + linha.trim();
        i += 1;
        continue;
      }

      if (/^\s*\|/.test(linha) && i + 1 < linhas.length && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(linhas[i + 1])) {
        fecharTudo();
        var cabecalho = celulas(linha);
        var corpoTabela = [];
        i += 2;
        while (i < linhas.length && /^\s*\|/.test(linhas[i])) {
          corpoTabela.push(celulas(linhas[i]));
          i += 1;
        }
        blocos.push({tipo: 'tabela', cabecalho: cabecalho, linhas: corpoTabela});
        continue;
      }

      fecharLista();
      paragrafo.push(linha.trim());
      i += 1;
    }

    fecharTudo();
    return blocos;
  }

  // Destino de wikilink e de ligação de saída -> id da página, pela árvore.
  // Dois índices e não um: o caminho inteiro (`[[lea-core/memoria/tiers]]`) e o
  // nome do arquivo (`[[tiers]]`, que é como se escreve dentro do projeto).
  // Nome de arquivo repetido em duas pastas fica ambíguo e não resolve --
  // apontar para a página errada é pior que não apontar para nenhuma.
  function montarResolvedor(arvore) {
    var porCaminho = {};
    var porNome = {};
    var ambiguos = {};
    arvore.forEach(function (no) {
      if (no.tipo !== 'pagina' || !no.id) return;
      porCaminho[chaveDeSlug(no.caminho)] = no.id;
      var nome = chaveDeSlug(String(no.caminho || '').split('/').pop());
      if (!nome) return;
      if (porNome[nome] !== undefined && porNome[nome] !== no.id) ambiguos[nome] = true;
      porNome[nome] = no.id;
    });
    Object.keys(ambiguos).forEach(function (nome) { delete porNome[nome]; });
    return function (destino) {
      var chave = chaveDeSlug(destino);
      if (!chave) return null;
      if (porCaminho[chave] !== undefined) return porCaminho[chave];
      return porNome[chave] !== undefined ? porNome[chave] : null;
    };
  }

  // --- árvore de páginas --------------------------------------------------

  // Quantas páginas há dentro de cada pasta. Zero aqui é contagem, não
  // default: a árvore inteira chega numa resposta só e foi percorrida.
  function contarPaginas(arvore) {
    var por = {};
    arvore.forEach(function (no) {
      if (no.tipo !== 'pagina') return;
      var partes = String(no.caminho || '').split('/');
      partes.pop();
      var prefixo = '';
      partes.forEach(function (nome) {
        prefixo = prefixo ? prefixo + '/' + nome : nome;
        por[prefixo] = (por[prefixo] || 0) + 1;
      });
    });
    return por;
  }

  function dentroDe(caminho, pasta) {
    return String(caminho || '').indexOf(pasta + '/') === 0;
  }

  function montarArvore(arvore, u, cfg) {
    var contagem = contarPaginas(arvore);
    var abertas = cfg.abertas || null; // sem estado de expansão, tudo visível
    var escondendo = null;
    var itens = [];

    arvore.forEach(function (no) {
      if (escondendo !== null) {
        if (dentroDe(no.caminho, escondendo)) return;
        escondendo = null;
      }
      var pasta = no.tipo !== 'pagina';
      var fechada = pasta && !!abertas && !abertas[no.caminho];
      if (fechada) escondendo = no.caminho;

      var selecionada = !!cfg.selecionado &&
        (no.id === cfg.selecionado || no.caminho === cfg.selecionado);
      var projeto = pasta && no.nivel === 0 && !!cfg.projetos[no.nome];

      itens.push({
        label: no.nome || umaLinha(no.title) || String(no.id || TRACO),
        icon: pasta ? (fechada ? '▸' : '▾') : '·',
        count: pasta ? String(contagem[no.caminho] || 0) : '',
        pad: (8 + (Number(no.nivel) || 0) * 14) + 'px',
        color: selecionada || no.nivel === 0 ? u.C.wht : u.C.mut,
        bg: selecionada ? 'rgba(255,43,214,.08)' : 'transparent',
        bc: selecionada ? u.C.mag : 'transparent',
        iconColor: selecionada ? u.C.mag : (pasta ? u.C.cyan : u.C.off),
        // O index.html anexa `pick` depois; `alvo` é o que ele precisa saber.
        alvo: pasta ? no.caminho : no.id,
        tipo: pasta ? (projeto ? 'projeto' : 'pasta') : 'pagina',
        caminho: no.caminho || null,
        tier: no.tier || null,
        selecionado: selecionada
      });
    });

    return itens;
  }

  // --- grafo --------------------------------------------------------------

  function descreverGrafo(grafo, u) {
    var brutos = (grafo && Array.isArray(grafo.nodes)) ? grafo.nodes : [];
    var porNivel = {};
    brutos.forEach(function (no) {
      if (!no || !no.id) return;
      var nivel = Math.max(0, Math.round(Number(no.depth) || 0));
      porNivel[nivel] = porNivel[nivel] || [];
      porNivel[nivel].push(no);
    });

    var nos = [];
    var indice = {};
    Object.keys(porNivel).map(Number).sort(function (a, b) { return a - b; })
      .forEach(function (nivel) {
        // Ordem estável por caminho: a posição de um nó não pode depender da
        // ordem em que o SQL devolveu as linhas, senão o grafo embaralha a
        // cada refetch e ninguém reconhece a vizinhança.
        var anel = porNivel[nivel].slice().sort(function (a, b) {
          return String(a.path || a.id) < String(b.path || b.id) ? -1 : 1;
        });
        var faixa = Math.min(nivel, ANEIS.length - 1);
        anel.forEach(function (no, i) {
          var raio = ANEIS[faixa];
          if (!raio && anel.length > 1) raio = 48; // dois no centro se sobreporiam
          var angulo = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, anel.length);
          var papel = nivel === 0 ? 'atual' : (nivel === 1 ? 'direto' : 'segundo');
          indice[no.id] = nos.length;
          nos.push({
            id: no.id,
            rotulo: semExtensao(no.path) || umaLinha(no.title) || String(no.id),
            caminho: no.path || null,
            tier: no.tier || null,
            profundidade: nivel,
            papel: papel,
            x: Math.round(TELA.cx + raio * Math.cos(angulo)),
            y: Math.round(TELA.cy + raio * Math.sin(angulo)),
            r: RAIOS[faixa],
            cor: papel === 'atual' ? u.C.mag : (papel === 'direto' ? u.C.cyan : u.C.off),
            corTexto: papel === 'segundo' ? u.C.mut : u.C.wht,
            preenchido: papel === 'atual',
            destaque: papel !== 'segundo'
          });
        });
      });

    var arestas = [];
    var vistas = {};
    var descartadas = 0;
    ((grafo && Array.isArray(grafo.edges)) ? grafo.edges : []).forEach(function (aresta) {
      var de = indice[aresta && aresta.from];
      var para = indice[aresta && aresta.to];
      // Ponta que não veio na resposta não vira linha. Desenhar até uma
      // posição qualquer inventaria uma ligação que ninguém mediu -- e é o que
      // acontece no limite da profundidade e com link para página apagada.
      if (de === undefined || para === undefined || de === para) {
        descartadas += 1;
        return;
      }
      var chave = Math.min(de, para) + ':' + Math.max(de, para);
      if (vistas[chave]) return;
      vistas[chave] = true;
      var a = nos[de];
      var b = nos[para];
      var doAtual = a.papel === 'atual' || b.papel === 'atual';
      arestas.push({
        de: de, para: para, deId: a.id, paraId: b.id,
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        doAtual: doAtual,
        cor: doAtual ? u.C.mag : u.C.cyan,
        opacidade: doAtual ? 0.6 : 0.22,
        largura: doAtual ? 1.2 : 1,
        tracejado: doAtual ? 'none' : '3 4'
      });
    });

    return {
      largura: TELA.largura, altura: TELA.altura,
      viewBox: '0 0 ' + TELA.largura + ' ' + TELA.altura,
      nos: nos, arestas: arestas, descartadas: descartadas
    };
  }

  // --- fatias por página --------------------------------------------------

  function listaDeVersoes(fatia, u) {
    var dados = u.dados(fatia, null);
    if (Array.isArray(dados)) return dados;
    if (dados && Array.isArray(dados.versions)) return dados.versions;
    return [];
  }

  function mesmaPagina(alvo, selecionado) {
    if (!alvo || !selecionado) return false;
    return alvo.id === selecionado ||
      alvo.path === selecionado ||
      chaveDeSlug(alvo.path) === chaveDeSlug(selecionado);
  }

  function normalizarAba(valor) {
    var nome = String(valor || '').toLowerCase();
    // 'page'/'graph' são os nomes que o protótipo usava no estado da tela.
    if (nome === 'grafo' || nome === 'graph') return 'grafo';
    return 'pagina';
  }

  function memoria(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();
    var selecionado = opcoes.selecionado || null;
    var aba = normalizarAba(opcoes.aba);

    var escolha = {vazio: true, texto: 'selecione uma página na árvore', cor: u.C.off};
    var ok = {vazio: false, texto: '', cor: u.C.mut};

    // --- árvore (painel esquerdo) ------------------------------------------
    var paginas = u.dados(estado.paginas, null);
    var arvore = (paginas && Array.isArray(paginas.arvore)) ? paginas.arvore : [];
    var projetos = u.dados(estado.projetos, []) || [];

    var slugDeProjeto = {};
    projetos.forEach(function (p) { if (p && p.slug) slugDeProjeto[p.slug] = true; });

    var resolver = montarResolvedor(arvore);

    var tree = montarArvore(arvore, u, {
      selecionado: selecionado, abertas: opcoes.abertas, projetos: slugDeProjeto
    });
    // Árvore vazia e árvore que não chegou dizem coisas diferentes: a fatia
    // pronta com zero página é uma wiki sem página, o resto é estado da fatia.
    var treeAviso = tree.length ? ok
      : (u.pronta(estado.paginas)
        ? {vazio: true, texto: 'nenhuma página na wiki', cor: u.C.off}
        : u.aviso(estado.paginas, 'páginas'));

    // --- página corrente ----------------------------------------------------
    var detalhe = u.dados(estado.pagina, null);
    // Detalhe de outra página não serve pela selecionada: é assim que a tela
    // mostraria o corpo de uma página com o nome de outra durante a troca.
    var confere = mesmaPagina(detalhe, selecionado);
    var pagina = confere ? detalhe : null;

    var pageAviso;
    if (!selecionado) {
      pageAviso = escolha;
    } else if (!pagina) {
      // Fatia de outra página conta como ainda não respondida para esta.
      var av = u.aviso(detalhe && !confere ? null : estado.pagina, 'página');
      pageAviso = av.vazio ? av : {vazio: true, texto: 'página não encontrada', cor: u.C.yel};
    } else {
      pageAviso = ok;
    }

    var corpo = pagina ? String(pagina.body || '') : '';
    var page = pagina ? {
      id: pagina.id || TRACO,
      slug: pagina.slug || semExtensao(pagina.path) || TRACO,
      caminho: pagina.path || TRACO,
      title: umaLinha(pagina.title) || semExtensao(pagina.path) || TRACO,
      tier: pagina.tier ? String(pagina.tier).toUpperCase() : TRACO,
      tierColor: corDoTier(pagina.tier, u),
      tags: (Array.isArray(pagina.tags) ? pagina.tags : []).map(function (t) {
        return {label: '#' + String(t)};
      }),
      autor: pagina.updated_by || pagina.created_by || TRACO,
      blocks: blocosDoCorpo(corpo, resolver)
    } : null;
    var blocksAviso = !page ? pageAviso
      : (page.blocks.length ? ok : {vazio: true, texto: 'página sem corpo', cor: u.C.off});

    // --- metadados ----------------------------------------------------------
    // Três linhas que o protótipo preenchia e o daemon não dá: `last_access_at`
    // e `access_count_7d` existem na tabela `pages` mas não saem em
    // GET /api/pages/{id}, e tamanho em tokens só existe para as páginas que o
    // launcher seleciona (GET /api/memory-suggestions). Traço até a rota dar.
    var meta = page ? [
      {label: 'tier', value: page.tier, color: page.tierColor},
      {label: 'último acesso', value: TRACO, color: u.C.off},
      {label: 'acessos 7d', value: TRACO, color: u.C.off},
      {label: 'tokens', value: TRACO, color: u.C.off},
      {label: 'autor', value: page.autor, color: u.C.wht},
      {label: 'id', value: page.id, color: u.C.mag}
    ] : [];

    var projecao = pagina ? pagina.projection : null;
    var valorForca = projecao && projecao.now !== null && projecao.now !== undefined
      ? projecao.now
      : (pagina && pagina.strength !== null && pagina.strength !== undefined ? pagina.strength : null);
    var forca = {
      valor: doisDecimais(valorForca),
      // `bar` vazia quando não há medida: barra em zero se lê como força zero.
      bar: valorForca === null ? '' : u.bar(valorForca, 10),
      origem: projecao && projecao.now !== null && projecao.now !== undefined ? 'projeção'
        : (valorForca === null ? null : 'força armazenada'),
      // Só os pontos que o daemon projeta. O protótipo desenhava quinze passos
      // de curva a partir de nada; interpolar entre três medidas seria modelo,
      // não medida.
      pontos: projecao ? [
        {rotulo: 'agora', valor: doisDecimais(projecao.now)},
        {rotulo: '7d', valor: doisDecimais(projecao.in_7d)},
        {rotulo: '30d', valor: doisDecimais(projecao.in_30d)}
      ] : []
    };
    var forcaAviso = !page ? pageAviso
      : (forca.pontos.length ? ok : {vazio: true, texto: 'sem projeção de força', cor: u.C.off});

    // --- versões ------------------------------------------------------------
    var cruas = listaDeVersoes(estado.versoes, u);
    var versions = cruas.map(function (v) {
      var estilo = u.harness(v.author);
      return {
        sha: v.sha ? String(v.sha).slice(0, 7) : TRACO,
        when: u.rel(v.at, agora),
        msg: umaLinha(v.message) || TRACO,
        agent: v.author || TRACO,
        hColor: estilo.hColorSolid,
        shaCompleto: v.sha ? String(v.sha) : null
      };
    });
    var versionsAviso = versions.length ? ok
      : (!selecionado ? escolha
        : (u.pronta(estado.versoes)
          ? {vazio: true, texto: 'sem versão no git', cor: u.C.off}
          : u.aviso(estado.versoes, 'versões')));
    // Contagem do que chegou: a rota aceita `limit`, então isto é "versões
    // recebidas", não "versões que a página teve".
    var versionsTotal = u.pronta(estado.versoes) ? String(versions.length) : TRACO;

    // --- ligações -----------------------------------------------------------
    var entrada = (pagina && Array.isArray(pagina.backlinks) ? pagina.backlinks : [])
      .map(function (b) {
        return {
          label: semExtensao(b.path) || umaLinha(b.title) || String(b.id || TRACO),
          alvo: b.id || null, cor: u.C.mag, pendente: !b.id
        };
      });
    var saida = (pagina && Array.isArray(pagina.links) ? pagina.links : [])
      .map(function (slug) {
        var alvo = resolver(slug);
        return {
          label: String(slug), alvo: alvo,
          cor: alvo ? u.C.cyan : u.C.mut,
          // Ligação para página que não existe na árvore não ganha destino
          // falso: o clique não iria a lugar nenhum.
          pendente: !alvo
        };
      });
    var links = {
      entrada: entrada, saida: saida,
      entradaTotal: pagina ? String(entrada.length) : TRACO,
      saidaTotal: pagina ? String(saida.length) : TRACO
    };
    var linksAviso = !page ? pageAviso
      : (entrada.length || saida.length ? ok
        : {vazio: true, texto: 'sem ligações', cor: u.C.off});

    // --- grafo --------------------------------------------------------------
    var grafoCru = u.dados(estado.grafo, null);
    var graph = descreverGrafo(grafoCru, u);
    var atual = graph.nos.filter(function (n) { return n.papel === 'atual'; })[0] || null;
    // O nó de profundidade 0 é a página do grafo. Se não for a selecionada, o
    // grafo é de outra página -- mostrar seria trocar a vizinhança de lugar.
    var grafoConfere = mesmaPagina(atual ? {id: atual.id, path: atual.caminho} : null, selecionado);
    if (!grafoConfere) graph = descreverGrafo(null, u);

    var graphAviso;
    if (!selecionado) {
      graphAviso = escolha;
    } else if (!grafoConfere) {
      graphAviso = u.aviso(grafoCru ? null : estado.grafo, 'grafo');
    } else if (!graph.arestas.length) {
      graphAviso = {vazio: true, texto: 'sem ligações', cor: u.C.off};
    } else {
      graphAviso = ok;
    }
    var graphResumo = graph.nos.length
      ? graph.nos.length + ' nós · ' + graph.arestas.length + ' arestas' +
        (grafoCru && grafoCru.profundidade ? ' · profundidade ' + grafoCru.profundidade : '')
      : TRACO;

    // --- cabeçalho ----------------------------------------------------------
    var pedacos = page ? String(page.caminho).split('/') : [];
    var arquivo = pedacos.length ? pedacos[pedacos.length - 1] : TRACO;
    var caminho = {
      texto: page ? page.caminho : TRACO,
      pasta: pedacos.length > 1 ? pedacos.slice(0, -1).join('/') + '/' : '',
      arquivo: arquivo,
      sha: versions.length ? versions[0].sha : TRACO
    };

    var memTabs = [{chave: 'pagina', label: 'PÁGINA'}, {chave: 'grafo', label: 'GRAFO'}]
      .map(function (t) {
        var ativa = aba === t.chave;
        return {
          label: t.label, aba: t.chave,
          bg: ativa ? 'rgba(0,240,255,.06)' : 'transparent',
          color: ativa ? u.C.cyan : u.C.mut,
          bc: ativa ? u.C.cyan : 'transparent'
        };
      });

    return {
      tree: tree,
      // Cada lista leva o aviso da própria fatia: seção vazia sem explicação é
      // indistinguível de seção quebrada.
      treeAviso: treeAviso,
      // Sem agrupamento de milhar: lea-ui.js não tem formatador para isso
      // (`num` encurta para "1k", que não é a contagem de páginas).
      treeTotal: paginas && paginas.total !== null && paginas.total !== undefined
        ? String(paginas.total) : TRACO,
      treeTiers: (paginas && paginas.por_tier) || null,

      memTabs: memTabs,
      aba: aba,
      memPage: aba === 'pagina',
      memGraph: aba === 'grafo',
      caminho: caminho,

      page: page,
      pageAviso: pageAviso,
      blocksAviso: blocksAviso,
      meta: meta,
      metaAviso: page ? ok : pageAviso,
      forca: forca,
      forcaAviso: forcaAviso,

      versions: versions,
      versionsAviso: versionsAviso,
      versionsTotal: versionsTotal,

      links: links,
      linksAviso: linksAviso,

      graph: graph,
      graphAviso: graphAviso,
      graphResumo: graphResumo
    };
  }

  window.LeaPaineis.memoria = memoria;
  window.LeaPaineis._memoriaInterno = {
    blocosDoCorpo: blocosDoCorpo,
    partesDoTexto: partesDoTexto,
    descreverGrafo: descreverGrafo,
    chaveDeSlug: chaveDeSlug,
    montarResolvedor: montarResolvedor
  };
})();
