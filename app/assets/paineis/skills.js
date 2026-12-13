// Mapeador da tela 05 SKILLS: estado normalizado -> variáveis do template.
//
// Função pura: sem fetch, sem setState, sem relógio próprio. O filtro atual e
// o `agora` entram por `opcoes`; as funções de clique o index.html anexa depois.
//
// O que a fatia `skills` tem de verdade hoje (GET /api/skills): nome, versão,
// origem (auto|manual), descrição, gatilhos e updated_at. O protótipo mostrava
// também usos, taxa de sucesso, sparkline de 30 dias, "evoluiu há X" e o
// histórico de versões -- nada disso chega ao painel. As tabelas skill_runs e
// skill_versions existem no banco, mas a rota não as expõe. Cada um desses
// campos só aparece se a fatia trouxer o dado; senão vira traço. Um percentual
// de sucesso inventado numa tela de qualidade é pior que um traço.
//
// Campos opcionais que o mapeador aceita quando a loja passar a trazê-los:
//   execucoes  (número)            total de execuções
//   sucessos   (número)            execuções com success = 1
//   versoes    ([{version, reason, created_at}], mais nova primeiro)
//   evoluiu_em (data ISO)          quando a versão atual foi criada
(function () {
  'use strict';
  window.LeaPaineis = window.LeaPaineis || {};

  var FILTROS = ['Todas', 'Automáticas', 'Manuais', 'Evoluídas'];
  var CINZA = '#8a99ab';
  var BORDA = '#475c70';

  function numero(v) {
    return v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v);
  }

  function origemDe(s) {
    var o = String(s.origem || s.origin || '').toLowerCase();
    return o === 'auto' || o === 'manual' ? o : null;
  }

  // Evoluiu: só sabemos se a fatia trouxe o histórico ou a data. `null` é
  // "não sei", que é diferente de `false` ("sei que não evoluiu").
  function evoluiu(s) {
    if (Array.isArray(s.versoes)) return s.versoes.length > 1;
    if (s.evoluiu_em) return true;
    return null;
  }

  function passa(filtro, s) {
    if (filtro === 'Automáticas') return origemDe(s) === 'auto';
    if (filtro === 'Manuais') return origemDe(s) === 'manual';
    if (filtro === 'Evoluídas') return evoluiu(s) === true;
    return true;
  }

  function usos(s) {
    var n = numero(s.execucoes);
    return n === null ? '—' : n.toLocaleString('pt-BR') + '×';
  }

  // Sem execução não há taxa: 0/0 não é 0% nem 100%.
  function sucesso(s, u) {
    var n = numero(s.execucoes);
    var ok = numero(s.sucessos);
    if (n === null || ok === null || n <= 0) return '—';
    return u.pct(ok / n * 100);
  }

  function skills(estado, u, opcoes) {
    estado = estado || {};
    opcoes = opcoes || {};
    var agora = opcoes.agora || new Date();
    var filtro = FILTROS.indexOf(opcoes.filtro) >= 0 ? opcoes.filtro : 'Todas';

    var todas = u.dados(estado.skills, []) || [];
    var aviso = u.aviso(estado.skills, 'skills');

    var lista = todas.filter(function (s) { return passa(filtro, s); }).map(function (s) {
      var evol = evoluiu(s) === true;
      var historico = Array.isArray(s.versoes) ? s.versoes : [];
      var origem = origemDe(s);
      return {
        name: s.name || '—',
        version: s.version || '—',
        origin: origem === 'auto' ? '◆ CRIADA PELO AGENTE' : origem === 'manual' ? '✎ MANUAL' : '? ORIGEM DESCONHECIDA',
        originColor: origem === 'auto' ? u.C.cyan : CINZA,
        evolved: evol,
        evolvedWhen: evol && s.evoluiu_em ? u.rel(s.evoluiu_em, agora).toUpperCase() : '',
        desc: s.description || '',
        uses: usos(s),
        success: sucesso(s, u),
        // Série de 30 dias não existe em lugar nenhum do daemon.
        spark: '—',
        border: evol ? u.C.mag : BORDA,
        shadow: evol ? 'inset 0 0 40px rgba(255,43,214,.09)' : 'none',
        history: historico.map(function (x, i) {
          return {
            v: x.version, msg: x.reason || '', when: x.created_at ? u.rel(x.created_at, agora) : '—',
            color: i === 0 && evol ? u.C.mag : '#7e8c9b'
          };
        })
      };
    });

    // Aviso da lista. Fatia que não chegou fala por si; fatia pronta mas sem
    // nenhum cartão explica o porquê (sem skills, ou filtro que não pegou nada).
    var avisoLista = aviso;
    if (!aviso.vazio && !lista.length) {
      var saberEvolucao = todas.some(function (s) { return evoluiu(s) !== null; });
      if (!todas.length) avisoLista = {vazio: true, texto: 'nenhuma skill cadastrada', cor: u.C.off};
      else if (filtro === 'Evoluídas' && !saberEvolucao) {
        avisoLista = {vazio: true, texto: 'histórico de versões não disponível no daemon', cor: u.C.off};
      } else avisoLista = {vazio: true, texto: 'nenhuma skill neste filtro', cor: u.C.off};
    }

    // Cabeçalho: contagens sobre a lista inteira, nunca sobre o filtro. Fatia
    // que não chegou dá traço, não zero.
    var tem = !aviso.vazio;
    var saber = tem && todas.some(function (s) { return evoluiu(s) !== null; });
    var resumo = {
      total: tem ? String(todas.length) : '—',
      auto: tem ? String(todas.filter(function (s) { return origemDe(s) === 'auto'; }).length) : '—',
      manual: tem ? String(todas.filter(function (s) { return origemDe(s) === 'manual'; }).length) : '—',
      evoluidas: saber ? String(todas.filter(function (s) { return evoluiu(s) === true; }).length) : '—'
    };

    return {
      skills: lista,
      skillsAviso: avisoLista,
      resumo: resumo,
      // `filtro` é o valor que o index.html passa de volta ao clicar.
      skillFilters: FILTROS.map(function (k) {
        var a = k === filtro;
        return {
          label: k.toUpperCase(), filtro: k,
          bg: a ? u.C.cyan : 'transparent', color: a ? '#0a0a0f' : u.C.cyan, bc: a ? u.C.cyan : '#325f6f'
        };
      })
    };
  }

  window.LeaPaineis.skills = skills;
})();
