// A loja de dados do painel: busca no daemon, normaliza e mantém estado legível.
//
// É o ÚNICO arquivo da interface que conhece rota de HTTP. Os mapeadores de
// tela (assets/paineis/*.js) leem `LeaDados.estado` e não sabem de onde o dado
// veio — se uma rota muda de forma, muda a normalização aqui e nenhuma tela
// quebra.
//
// A invariante que manda em tudo
// ------------------------------
// O painel não inventa dado. Cada fatia é
// `{estado: 'carregando'|'pronto'|'vazio'|'erro', em, erro, dados}`, e fatia
// sem resposta mostra o estado dela — nunca um valor plausível. Por isso nada
// aqui cai para `0`, `[]` ou default silencioso quando a resposta falha:
// `dados` fica `null` e o estado diz o que aconteceu. Um `0` no lugar de
// `R$ 8,91` mente igual ao `v0.8.2` que o protótipo mostrava.
//
// Campo que a rota não traz vira `null`, e não zero: `contadores.pages` nulo é
// "o daemon não disse"; `0` seria "não há página nenhuma". São coisas
// diferentes e a tela mostra traço na primeira.
//
// O que o /ws faz
// ---------------
// O WebSocket não substitui a carga: ele INVALIDA. Evento chegando acrescenta
// em `eventos` e marca para refetch a fatia que aquele tipo suja. As
// invalidações são juntadas numa janela curta, senão uma sessão que dispara
// trinta eventos em dois segundos viraria trinta recargas de /api/sessions.
(function (escopo) {
  'use strict';

  if (escopo.LeaDados) return;

  // ── fontes: a tabela de rotas, e o único lugar onde elas aparecem ───────

  var FONTES = {
    saude: {rota: '/api/health'},
    visao: {rota: '/api/overview'},
    custos: {rota: '/api/costs'},
    projetos: {rota: '/api/projects'},
    sessoes: {rota: '/api/sessions'},
    eventos: {rota: '/api/events'},
    handoffs: {rota: '/api/handoffs'},
    aprovacoes: {rota: '/api/agent/approvals'},
    arvore: {rota: '/api/tree'},
    skills: {rota: '/api/skills'},
    automacoes: {rota: '/api/automations'},
    canais: {rota: '/api/channels'},
    harnesses: {rota: '/api/harnesses'},
    frota: {rota: '/api/fleet'}
  };

  // ── ajudantes de normalização ──────────────────────────────────────────
  // Todos devolvem `null` para ausente. Nenhum devolve zero nem string vazia:
  // é a diferença entre "o daemon não disse" e "o daemon disse que é zero".

  function texto(valor) {
    if (valor === null || valor === undefined) return null;
    if (typeof valor === 'string') return valor;
    return String(valor);
  }

  function numero(valor) {
    if (typeof valor === 'number') return isFinite(valor) ? valor : null;
    if (valor === null || valor === undefined || valor === '') return null;
    var n = Number(valor);
    return isFinite(n) ? n : null;
  }

  function booleano(valor) {
    if (typeof valor === 'boolean') return valor;
    if (valor === null || valor === undefined) return null;
    return !!valor;
  }

  function primeiro() {
    for (var i = 0; i < arguments.length; i += 1) {
      if (arguments[i] !== null && arguments[i] !== undefined) return arguments[i];
    }
    return null;
  }

  function objeto(valor) {
    return valor && typeof valor === 'object' && !Array.isArray(valor) ? valor : null;
  }

  // Lista de dentro do envelope da rota (`{projects: [...]}`). Resposta com
  // forma inesperada LEVANTA: a fatia vira `erro` com a mensagem, e não um
  // array vazio que a tela leria como "não há nada".
  function exigirLista(corpo, chave) {
    if (Array.isArray(corpo)) return corpo;
    var dentro = corpo && typeof corpo === 'object' ? corpo[chave] : null;
    if (Array.isArray(dentro)) return dentro;
    throw new Error('resposta sem a lista "' + chave + '"');
  }

  function exigirObjeto(corpo, chave) {
    var dentro = objeto(corpo) ? objeto(corpo[chave]) : null;
    if (dentro) return dentro;
    throw new Error('resposta sem o objeto "' + chave + '"');
  }

  // ── fatias: nome, fontes e a forma normalizada ──────────────────────────
  // O nome da fatia é o contrato (docs/painel.md). A ordem das chaves segue a
  // tabela do documento, para conferir uma contra a outra ser trivial.

  var FATIAS = {
    conexao: {
      fontes: ['saude'],
      normalizar: function (corpos) {
        var saude = objeto(corpos.saude) || {};
        return {
          ligado: soquete.aberto,
          versao: texto(saude.version),
          // Observado aqui, não informado pelo daemon: é o instante em que o
          // /ws abriu. O "uptime 12d 04h" do protótipo era escrito à mão; isto
          // é medida local de uma coisa local.
          desde: soquete.desde,
          tentativas: soquete.tentativas
        };
      },
      // O /api/health respondendo não basta para a conexão estar 'pronta':
      // enquanto o /ws está caído, a página tem que avisar em vez de mostrar
      // dado velho como se fosse de agora.
      ajustar: function (fatia) {
        if (fatia.estado === 'erro') return fatia;
        if (soquete.erro) return montar('erro', null, soquete.erro, fatia);
        if (!soquete.aberto) return montar('carregando', null, null, fatia);
        return fatia;
      }
    },

    sistema: {
      fontes: ['visao'],
      normalizar: function (corpos) {
        var s = exigirObjeto(corpos.visao, 'system');
        return {
          cpu_percent: numero(s.cpu_percent),
          memory_percent: numero(s.memory_percent),
          memory_used_gb: numero(s.memory_used_gb),
          memory_total_gb: numero(s.memory_total_gb)
        };
      }
    },

    contadores: {
      fontes: ['visao'],
      normalizar: function (corpos) {
        var c = exigirObjeto(corpos.visao, 'counters');
        return {
          sessions_active: numero(c.sessions_active),
          sessions_paused: numero(c.sessions_paused),
          pages: numero(c.pages),
          pages_hot: numero(c.pages_hot),
          pages_warm: numero(c.pages_warm),
          handoffs_pending: numero(c.handoffs_pending),
          projects: numero(c.projects),
          skills: numero(c.skills),
          cron_active: numero(c.cron_active)
        };
      }
    },

    custo: {
      // Duas rotas: o de hoje e o orçamento vêm do /api/overview, o histórico
      // e o câmbio do /api/costs. Se uma das duas falhar a fatia inteira vira
      // `erro` — meia resposta de custo é o pior lugar para um número pela
      // metade parecer completo.
      fontes: ['visao', 'custos'],
      normalizar: function (corpos) {
        var custo = exigirObjeto(corpos.visao, 'cost');
        var relatorio = objeto(corpos.custos);
        if (!relatorio) throw new Error('resposta de custos inesperada');
        var entradas = Array.isArray(relatorio.entries) ? relatorio.entries : [];
        return {
          hoje_brl: numero(custo.today_brl),
          orcamento_brl: numero(custo.daily_budget_brl),
          usd_brl: numero(relatorio.usd_brl),
          total_brl: numero(relatorio.total_brl),
          entradas: entradas.map(function (linha) {
            return {
              day: texto(linha.day),
              harness: texto(linha.harness),
              model: texto(linha.model),
              tokens_in: numero(linha.tokens_in),
              tokens_out: numero(linha.tokens_out),
              cost_usd: numero(linha.cost_usd),
              cost_brl: numero(linha.cost_brl),
              calls: numero(linha.calls)
            };
          })
        };
      }
    },

    servidor: {
      fontes: ['visao'],
      normalizar: function (corpos) {
        var s = exigirObjeto(corpos.visao, 'server');
        return {host: texto(s.host), port: numero(s.port), exposed: booleano(s.exposed)};
      }
    },

    projetos: {
      fontes: ['projetos'],
      normalizar: function (corpos) {
        return exigirLista(corpos.projetos, 'projects').map(function (p) {
          return {
            id: numero(p.id),
            slug: texto(p.slug),
            name: texto(p.name),
            path: texto(p.path),
            remote: texto(p.remote),
            branch: texto(p.default_branch),
            autonomy: booleano(p.allow_autonomous),
            // Repasse do que a rota já traz e a tela de projetos mostra. Não
            // é invenção: é campo real com o nome da rota.
            language: texto(p.language),
            active_sessions: numero(p.active_sessions),
            budget_brl_per_session: numero(p.budget_brl_per_session),
            max_duration_min: numero(p.max_duration_min),
            require_approval_for: Array.isArray(p.require_approval_for) ? p.require_approval_for : []
          };
        });
      }
    },

    sessoes: {
      fontes: ['sessoes'],
      normalizar: function (corpos) {
        return exigirLista(corpos.sessoes, 'sessions').map(function (s) {
          var projeto = objeto(s.project);
          return {
            id: texto(s.id),
            project_id: projeto ? numero(projeto.id) : null,
            harness: texto(s.harness),
            status: texto(s.status),
            mode: texto(s.mode),
            branch: texto(s.branch),
            started_at: texto(s.started_at),
            task: texto(s.task),
            agent_label: texto(s.agent_label),
            ended_at: texto(s.ended_at),
            tokens_in: numero(s.tokens_in),
            tokens_out: numero(s.tokens_out),
            cost_brl: numero(s.cost_brl),
            tool_calls: numero(s.tool_calls),
            pid: numero(s.pid),
            worktree_path: texto(s.worktree_path),
            project_slug: projeto ? texto(projeto.slug) : null,
            project_name: projeto ? texto(projeto.name) : null
          };
        });
      }
    },

    eventos: {
      fontes: ['eventos'],
      // O histórico vem do /api/events; o que chega pelo /ws entra na frente,
      // sem esperar refetch — é o que faz o feed ser ao vivo de verdade.
      normalizar: function (corpos) {
        var historico = exigirLista(corpos.eventos, 'events').map(evento);
        return juntarEventos(aoVivo, maisNovoPrimeiro(historico));
      }
    },

    handoffs: {
      fontes: ['handoffs'],
      normalizar: function (corpos) {
        return exigirLista(corpos.handoffs, 'handoffs').map(function (h) {
          return {
            id: texto(h.id),
            status: texto(h.status),
            title: texto(h.title),
            session_id: texto(primeiro(h.from_session_id, h.session_id)),
            project_id: numero(h.project_id),
            created_at: texto(h.created_at),
            stopped_at: texto(h.stopped_at),
            failed: texto(h.failed),
            open_items: Array.isArray(h.open_items) ? h.open_items : [],
            cited_pages: Array.isArray(h.cited_pages) ? h.cited_pages : [],
            suggested_harness: texto(h.suggested_harness),
            claimed_by_session_id: texto(h.claimed_by_session_id),
            claimed_at: texto(h.claimed_at)
          };
        });
      }
    },

    aprovacoes: {
      fontes: ['aprovacoes'],
      normalizar: function (corpos) {
        return exigirLista(corpos.aprovacoes, 'approvals').map(function (a) {
          return {
            id: texto(a.id),
            session_id: texto(a.session_id),
            // A rota manda `input` cru; o comando é o que a fila de aprovação
            // mostra. As chaves são as mesmas que o portão lê no Python
            // (lea/gate.py: command_of), para a tela e a decisão falarem do
            // mesmo texto.
            command: comandoDe(a.input),
            status: texto(a.status),
            created_at: texto(a.requested_at),
            tool_name: texto(a.tool_name),
            reason: texto(a.reason),
            backend: texto(a.backend),
            project_id: numero(a.project_id),
            project_slug: texto(a.project_slug),
            decided_at: texto(a.decided_at),
            decision_by: texto(a.decision_by)
          };
        });
      }
    },

    paginas: {
      fontes: ['arvore'],
      normalizar: function (corpos) {
        return achatarArvore(corpos.arvore);
      },
      vazia: function (dados) {
        return !dados || dados.total === 0;
      }
    },

    skills: {
      fontes: ['skills'],
      normalizar: function (corpos) {
        return exigirLista(corpos.skills, 'skills').map(function (s) {
          return {
            name: texto(s.name),
            // `kind`, `execucoes` e `ultima` não existem em /api/skills: a
            // tabela `skills` não guarda contagem de execução, e `updated_at`
            // é quando a skill mudou, não quando rodou. Ficam `null` — a tela
            // mostra traço. Preencher com `0` e com a data de atualização
            // seria exatamente a mentira que esta camada existe para evitar.
            kind: texto(primeiro(s.kind, s.tipo)),
            origem: texto(s.origin),
            execucoes: numero(primeiro(s.runs, s.execucoes)),
            ultima: texto(primeiro(s.last_run_at, s.ultima)),
            // Mesma história de `execucoes`/`ultima`: a tela de Skills mostra
            // taxa de sucesso e histórico de versão, e /api/skills não carrega
            // nenhum dos três. `skill_runs.success` e o histórico de versões
            // existem no banco, mas só nas rotas por skill
            // (/api/skills/{name}/runs e /history). Nulo é o estado honesto:
            // `sucessos: 0` leria como "toda execução falhou" e `versoes: 1`
            // como "nunca evoluiu", que são afirmações que ninguém mediu.
            sucessos: numero(primeiro(s.sucessos, s.successes)),
            versoes: numero(primeiro(s.versoes, s.versions)),
            evoluiu_em: texto(primeiro(s.evoluiu_em, s.evolved_at)),
            description: texto(s.description),
            version: texto(s.version),
            triggers: Array.isArray(s.triggers) ? s.triggers : [],
            path: texto(s.path),
            atualizada: texto(s.updated_at)
          };
        });
      }
    },

    automacoes: {
      fontes: ['automacoes'],
      normalizar: function (corpos) {
        return exigirLista(corpos.automacoes, 'automations').map(function (a) {
          return {
            id: numero(a.id),
            // `cron_jobs` não tem coluna `name`. Quando a automação roda uma
            // skill, o nome dela é o rótulo honesto; senão fica `null` e a
            // tela usa `instruction_nl`, que é o texto que o usuário escreveu.
            name: texto(primeiro(a.name, a.skill_name)),
            schedule: texto(a.cron_expr),
            status: texto(a.status),
            next_run: texto(a.next_run_at),
            channel: texto(a.channel),
            instruction_nl: texto(a.instruction_nl),
            timezone: texto(a.timezone),
            project_id: numero(a.project_id),
            project_slug: texto(a.project_slug),
            skill_id: numero(a.skill_id),
            backend: texto(a.backend),
            created_at: texto(a.created_at)
          };
        });
      }
    },

    canais: {
      fontes: ['canais'],
      normalizar: function (corpos) {
        return exigirLista(corpos.canais, 'channels').map(function (c) {
          var status = texto(c.status);
          return {
            kind: texto(c.platform),
            // A tabela `channels` guarda status (configured|connecting|
            // connected|disconnected|error), não um booleano de ligado. Só
            // `connected` é ligado: 'configured' é canal que o usuário
            // cadastrou e o daemon não está rodando, 'connecting' ainda não
            // chegou lá, e 'disconnected' acabou de cair. Qualquer um dos três
            // saindo como `true` é canal morto aparecendo como vivo na tela.
            // `status` e `last_error` seguem ao lado para a tela dizer qual é.
            enabled: status === null ? null : status === 'connected',
            rotas: (Array.isArray(c.routes) ? c.routes : []).map(function (r) {
              return {
                remote_id: texto(r.remote_id),
                project_id: numero(r.project_id),
                allowed_user_ids: Array.isArray(r.allowed_user_ids) ? r.allowed_user_ids : [],
                backend: texto(r.backend)
              };
            }),
            display: texto(c.display),
            status: status,
            last_error: texto(c.last_error),
            connected_at: texto(c.connected_at)
          };
        });
      }
    },

    harnesses: {
      fontes: ['harnesses'],
      normalizar: function (corpos) {
        return exigirLista(corpos.harnesses, 'harnesses').map(function (h) {
          return {
            id: texto(h.id),
            name: texto(h.name),
            instalado: booleano(h.installed),
            hooks: texto(h.hooks),
            versao: texto(h.version),
            code: texto(h.code),
            mcp: texto(h.mcp),
            notes: Array.isArray(h.notes) ? h.notes : []
          };
        });
      }
    },

    frota: {
      fontes: ['frota'],
      normalizar: function (corpos) {
        var corpo = corpos.frota;
        var lista = Array.isArray(corpo)
          ? corpo
          : primeiro(
              objeto(corpo) ? corpo.members : null,
              objeto(corpo) ? corpo.papeis : null,
              objeto(corpo) ? corpo.roles : null,
              objeto(corpo) ? corpo.fleet : null
            );
        if (!Array.isArray(lista)) throw new Error('resposta sem a lista de papéis da frota');
        return {
          // Sem campo de "frota ativa" na resposta, fica `null`. Deduzir de
          // `papeis.length > 0` diria "ativa" para uma frota cujas sessões
          // todas encerraram.
          ativa: booleano(
            primeiro(
              objeto(corpo) ? corpo.active : null,
              objeto(corpo) ? corpo.ativa : null,
              objeto(corpo) ? corpo.running : null
            )
          ),
          papeis: lista.map(function (m) {
            return {
              papel: texto(primeiro(m.role, m.papel)),
              session_id: texto(m.session_id),
              harness: texto(m.harness),
              status: texto(m.status),
              worktree: texto(m.worktree),
              problems: Array.isArray(m.problems) ? m.problems : []
            };
          })
        };
      },
      vazia: function (dados) {
        return !dados || !dados.papeis || dados.papeis.length === 0;
      }
    }
  };

  // fatia → fontes, e o inverso, para uma resposta saber quem ela atualiza.
  var FATIAS_DA_FONTE = {};
  Object.keys(FATIAS).forEach(function (chave) {
    FATIAS[chave].fontes.forEach(function (fonte) {
      (FATIAS_DA_FONTE[fonte] = FATIAS_DA_FONTE[fonte] || []).push(chave);
    });
  });

  // ── o que cada tipo de evento do /ws suja ──────────────────────────────

  var INVALIDA = {
    session_start: ['sessoes', 'contadores'],
    session_end: ['sessoes', 'contadores'],
    alert: ['aprovacoes'],
    memory: ['paginas']
  };

  // ── estado ─────────────────────────────────────────────────────────────

  function montar(estado, dados, erro, anteriores) {
    return {
      estado: estado,
      em: estado === 'pronto' || estado === 'vazio' || estado === 'erro' ? agora() : null,
      erro: erro || null,
      // 'carregando' e 'erro' não carregam dado: é o ponto da invariante.
      dados: estado === 'pronto' || estado === 'vazio' ? dados : null,
      atualizando: !!(anteriores && anteriores.atualizando)
    };
  }

  function estadoInicial() {
    var inicial = {};
    Object.keys(FATIAS).forEach(function (chave) {
      inicial[chave] = {estado: 'carregando', em: null, erro: null, dados: null, atualizando: false};
    });
    return inicial;
  }

  // `estado` existe antes de `iniciar()` e antes da primeira resposta: a tela
  // que renderizar nesse instante lê 'carregando' em tudo, nunca `undefined`.
  var estado = estadoInicial();

  var fontes = {};
  Object.keys(FONTES).forEach(function (nome) {
    fontes[nome] = {estado: 'carregando', corpo: null, erro: null, em: null};
  });

  var assinantes = [];
  var aoVivo = [];
  var soquete = {objeto: null, aberto: false, desde: null, tentativas: 0, erro: null, encerrado: false};
  var pendentes = {};
  var temporizadorInvalidacao = null;
  var temporizadorSistema = null;
  var temporizadorReconexao = null;
  var iniciado = false;
  var promessaInicial = null;

  var cfg = {
    base: '',
    token: '',
    fetch: null,
    WebSocket: null,
    setTimeout: null,
    clearTimeout: null,
    janelaInvalidacao: 250,
    intervaloSistema: 5000,
    esperaInicial: 1000,
    esperaMaxima: 30000,
    tempoLimite: 15000,
    maxEventos: 300
  };

  function agora() {
    return new Date().toISOString();
  }

  function marcar(nome, ligado) {
    (FATIAS_DA_FONTE[nome] || []).forEach(function (chave) {
      var fatia = estado[chave];
      if (!!fatia.atualizando === !!ligado) return;
      estado[chave] = {
        estado: fatia.estado,
        em: fatia.em,
        erro: fatia.erro,
        dados: fatia.dados,
        atualizando: !!ligado
      };
    });
  }

  // Recalcula uma fatia a partir do estado das fontes dela.
  function recalcular(chave) {
    var def = FATIAS[chave];
    var anterior = estado[chave];
    var corpos = {};
    var falha = null;
    var carregando = false;

    def.fontes.forEach(function (nome) {
      var fonte = fontes[nome];
      corpos[nome] = fonte.corpo;
      if (fonte.estado === 'erro' && !falha) falha = fonte.erro;
      if (fonte.estado === 'carregando') carregando = true;
    });

    var nova;
    if (falha) {
      nova = montar('erro', null, falha, anterior);
    } else if (carregando) {
      nova = montar('carregando', null, null, anterior);
    } else {
      try {
        var dados = def.normalizar(corpos);
        var vazia = def.vazia
          ? def.vazia(dados)
          : dados === null || dados === undefined || (Array.isArray(dados) && dados.length === 0);
        nova = montar(vazia ? 'vazio' : 'pronto', dados, null, anterior);
      } catch (erro) {
        // Resposta com forma que a loja não entende é erro, não lista vazia.
        nova = montar('erro', null, 'resposta inesperada: ' + mensagem(erro), anterior);
      }
    }

    if (def.ajustar) nova = def.ajustar(nova);
    nova.atualizando = !!(anterior && anterior.atualizando);
    estado[chave] = nova;
  }

  function aplicar(chaves) {
    chaves.forEach(recalcular);
    avisar();
  }

  function avisar() {
    assinantes.slice().forEach(function (fn) {
      try {
        fn(estado);
      } catch (erro) {
        // Uma tela quebrada não derruba as outras nem a loja.
        if (escopo.console && escopo.console.error) {
          escopo.console.error('assinante de LeaDados falhou', erro);
        }
      }
    });
  }

  // ── HTTP ───────────────────────────────────────────────────────────────

  function mensagem(erro) {
    if (!erro) return 'desconhecido';
    if (typeof erro === 'string') return erro;
    return erro.message || String(erro);
  }

  // Função de host arrancada do `window` e chamada solta estoura
  // `TypeError: Illegal invocation` no Chrome — `setTimeout`, `clearTimeout` e
  // `fetch` são métodos do `window`, não funções comuns. No node elas SÃO
  // funções comuns e a chamada solta funciona, então o erro só aparecia na
  // página: `iniciar()` estourava na primeira requisição e o painel inteiro
  // ficava em "carregando" para sempre, com o daemon no ar e respondendo.
  //
  // Resolver e amarrar ao dono na mesma hora é o que conserta sem desfazer a
  // injeção — que é o que torna esta camada testável fora do navegador.
  function amarrar(fn, dono) {
    if (typeof fn !== 'function') return null;
    return dono ? fn.bind(dono) : fn;
  }

  function doGlobal(nome) {
    if (typeof globalThis === 'undefined') return null;
    return amarrar(globalThis[nome], globalThis);
  }

  function buscador() {
    var f = amarrar(cfg.fetch, escopo) || amarrar(escopo.fetch, escopo) || doGlobal('fetch');
    if (!f) throw new Error('sem fetch neste ambiente');
    return f;
  }

  function temporizar() {
    return {
      ligar: amarrar(cfg.setTimeout, escopo) || amarrar(escopo.setTimeout, escopo) || doGlobal('setTimeout'),
      desligar:
        amarrar(cfg.clearTimeout, escopo) || amarrar(escopo.clearTimeout, escopo) || doGlobal('clearTimeout')
    };
  }

  function depois(ms, fn) {
    var t = temporizar();
    return t.ligar ? t.ligar(fn, ms) : null;
  }

  function cancelar(id) {
    var t = temporizar();
    if (id !== null && id !== undefined && t.desligar) t.desligar(id);
  }

  function url(rota) {
    return (cfg.base || '') + rota;
  }

  // Uma requisição ao daemon. Erro de rede, status fora de 2xx e corpo que não
  // é JSON caem todos no mesmo lugar: exceção com mensagem que serve de texto
  // na tela.
  function requisitar(rota, opcoes) {
    opcoes = opcoes || {};
    var f = buscador();
    var cabecalhos = {'X-Lea-Token': cfg.token || ''};
    var corpo;
    if (opcoes.corpo !== undefined && opcoes.corpo !== null) {
      cabecalhos['content-type'] = 'application/json';
      corpo = JSON.stringify(opcoes.corpo);
    }

    var requisicao = {method: opcoes.metodo || 'GET', headers: cabecalhos};
    if (corpo !== undefined) requisicao.body = corpo;

    var abortador = null;
    var relogio = null;
    if (cfg.tempoLimite > 0 && typeof AbortController === 'function') {
      abortador = new AbortController();
      requisicao.signal = abortador.signal;
      relogio = depois(cfg.tempoLimite, function () {
        try {
          abortador.abort();
        } catch (erro) {
          /* nada a fazer: a requisição já terminou */
        }
      });
    }

    return Promise.resolve()
      .then(function () {
        return f(url(rota), requisicao);
      })
      .catch(function (erro) {
        // `fetch` rejeitando é daemon fora do ar, porta errada ou conexão
        // recusada -- e a mensagem crua do runtime ("fetch failed", "Failed to
        // fetch") não diz isso a ninguém. Esta é a frase que a tela mostra
        // quando o daemon está desligado, que é um dos casos que o contrato
        // manda verificar.
        if (erro && erro.name === 'AbortError') {
          throw new Error('o daemon não respondeu em ' + cfg.tempoLimite + 'ms (' + rota + ')');
        }
        throw new Error('daemon inalcançável em ' + (cfg.base || '/') + ': ' + mensagem(erro));
      })
      .then(function (resposta) {
        return Promise.resolve()
          .then(function () {
            return resposta.text ? resposta.text() : '';
          })
          .catch(function () {
            return '';
          })
          .then(function (bruto) {
            var dados = null;
            if (bruto) {
              try {
                dados = JSON.parse(bruto);
              } catch (erro) {
                dados = null;
              }
            }
            if (!resposta.ok) {
              throw new Error(
                resposta.status +
                  ' ' +
                  descricaoDoStatus(resposta.status, dados) +
                  ' (' +
                  (opcoes.metodo || 'GET') +
                  ' ' +
                  rota +
                  ')'
              );
            }
            if (dados === null && bruto) throw new Error('resposta não é JSON (' + rota + ')');
            return {status: resposta.status, dados: dados};
          });
      })
      .then(
        function (ok) {
          cancelar(relogio);
          return ok;
        },
        function (erro) {
          cancelar(relogio);
          throw erro;
        }
      );
  }

  function descricaoDoStatus(status, dados) {
    var detalhe = objeto(dados) && dados.detail ? String(dados.detail) : '';
    if (status === 401) return detalhe || 'token inválido ou ausente';
    if (status === 404) return detalhe ? detalhe : 'rota ausente no daemon';
    return detalhe || 'resposta recusada';
  }

  function buscarFonte(nome) {
    marcar(nome, true);
    return requisitar(FONTES[nome].rota).then(
      function (ok) {
        fontes[nome] = {estado: 'pronto', corpo: ok.dados, erro: null, em: agora()};
        marcar(nome, false);
        aplicar(FATIAS_DA_FONTE[nome] || []);
      },
      function (erro) {
        // Falha numa revalidação apaga o dado anterior de propósito: mostrar o
        // último valor conhecido como se fosse de agora é a mentira do
        // protótipo com outro rosto.
        fontes[nome] = {estado: 'erro', corpo: null, erro: mensagem(erro), em: agora()};
        marcar(nome, false);
        aplicar(FATIAS_DA_FONTE[nome] || []);
      }
    );
  }

  function buscarFontes(nomes) {
    var unicos = {};
    nomes.forEach(function (nome) {
      if (FONTES[nome]) unicos[nome] = true;
    });
    return Promise.all(Object.keys(unicos).map(buscarFonte));
  }

  function fontesDasFatias(chaves) {
    var nomes = [];
    chaves.forEach(function (chave) {
      var def = FATIAS[chave];
      if (!def) {
        if (escopo.console && escopo.console.warn) {
          escopo.console.warn('LeaDados: fatia desconhecida: ' + chave);
        }
        return;
      }
      def.fontes.forEach(function (nome) {
        if (nomes.indexOf(nome) === -1) nomes.push(nome);
      });
    });
    return nomes;
  }

  // ── eventos ────────────────────────────────────────────────────────────

  function evento(e) {
    e = objeto(e) || {};
    return {
      // O /ws não manda `id` nem `project_id` (lea/events.py: Event.as_dict),
      // e o histórico manda. Fica `null` em vez de um id inventado.
      id: numero(e.id),
      at: texto(e.at),
      type: texto(e.type),
      session_id: texto(e.session_id),
      project_id: numero(e.project_id),
      // O /api/events junta o harness da sessão; o /ws não manda. É o crachá
      // de duas letras do feed, então entra quando vem e fica nulo quando não.
      harness: texto(e.harness),
      payload: objeto(e.payload) || {}
    };
  }

  function chaveDoEvento(e) {
    return [e.at, e.type, e.session_id, JSON.stringify(e.payload)].join('|');
  }

  // A loja mantém `eventos` do mais novo para o mais antigo, qualquer que seja
  // a ordem que a rota use: assim o mapeador não precisa ordenar nem adivinhar.
  // A comparação de texto é válida porque os dois extremos vêm da MESMA rota,
  // e portanto no mesmo formato de data.
  function maisNovoPrimeiro(lista) {
    if (lista.length < 2) return lista;
    var inicio = lista[0].at || '';
    var fim = lista[lista.length - 1].at || '';
    return inicio < fim ? lista.slice().reverse() : lista;
  }

  function juntarEventos(vivos, historico) {
    var vistos = {};
    var juntos = [];
    vivos.concat(historico).forEach(function (e) {
      var chave = chaveDoEvento(e);
      if (vistos[chave]) return;
      vistos[chave] = true;
      juntos.push(e);
    });
    return juntos.slice(0, cfg.maxEventos);
  }

  function comandoDe(entrada) {
    if (typeof entrada === 'string') return entrada;
    var alvo = objeto(entrada);
    if (!alvo) return null;
    var chaves = ['command', 'cmd', 'argv', 'script', 'code'];
    for (var i = 0; i < chaves.length; i += 1) {
      var valor = alvo[chaves[i]];
      if (typeof valor === 'string' && valor.trim()) return valor;
      if (Array.isArray(valor) && valor.every(function (item) { return typeof item === 'string'; })) {
        return valor.join(' ');
      }
    }
    return null;
  }

  function achatarArvore(raiz) {
    var no = objeto(raiz);
    if (!no) throw new Error('árvore de páginas inesperada');
    var arvore = [];
    // Zeros aqui são contagem, não default: a árvore inteira foi percorrida.
    var porTier = {hot: 0, warm: 0, cold: 0};
    var total = 0;

    (function andar(atual, nivel, prefixo) {
      var pastas = objeto(atual.folders) || {};
      Object.keys(pastas)
        .sort()
        .forEach(function (nome) {
          var caminho = prefixo ? prefixo + '/' + nome : nome;
          arvore.push({
            tipo: 'pasta',
            nome: nome,
            caminho: caminho,
            nivel: nivel,
            id: null,
            title: nome,
            tier: null,
            strength: null
          });
          andar(objeto(pastas[nome]) || {}, nivel + 1, caminho);
        });

      (Array.isArray(atual.pages) ? atual.pages : []).forEach(function (p) {
        var caminho = texto(p.path);
        var tier = texto(p.tier);
        total += 1;
        if (tier) porTier[tier] = (porTier[tier] || 0) + 1;
        arvore.push({
          tipo: 'pagina',
          nome: caminho ? caminho.split('/').pop() : texto(p.id),
          caminho: caminho,
          nivel: nivel,
          id: texto(p.id),
          title: texto(p.title),
          tier: tier,
          strength: numero(p.strength)
        });
      });
    })(no, 0, '');

    return {arvore: arvore, total: total, por_tier: porTier};
  }

  // ── invalidação com janela ─────────────────────────────────────────────

  function invalidar(chaves) {
    if (!chaves || !chaves.length) return;
    chaves.forEach(function (chave) {
      pendentes[chave] = true;
    });
    if (temporizadorInvalidacao !== null) return; // janela já aberta
    temporizadorInvalidacao = depois(cfg.janelaInvalidacao, function () {
      temporizadorInvalidacao = null;
      var alvos = Object.keys(pendentes);
      pendentes = {};
      if (alvos.length) buscarFontes(fontesDasFatias(alvos));
    });
  }

  function receber(bruto) {
    var e;
    try {
      e = evento(typeof bruto === 'string' ? JSON.parse(bruto) : bruto);
    } catch (erro) {
      return; // mensagem que não é JSON não derruba o feed
    }
    if (!e.type) return;

    aoVivo = juntarEventos([e], aoVivo);
    recalcular('eventos');
    avisar();

    var sujas = INVALIDA[e.type];
    if (sujas) invalidar(sujas);
  }

  // ── WebSocket ──────────────────────────────────────────────────────────

  function enderecoWs() {
    var base = cfg.base || '';
    if (!base && escopo.location && escopo.location.origin) base = escopo.location.origin;
    var ws = base.replace(/^http/, 'ws');
    // O token vai na query porque a API de WebSocket do navegador não deixa
    // definir cabeçalho no handshake — a mesma decisão que o daemon tomou.
    return ws + '/ws?token=' + encodeURIComponent(cfg.token || '');
  }

  function construtorWs() {
    return cfg.WebSocket || escopo.WebSocket || (typeof globalThis !== 'undefined' ? globalThis.WebSocket : null);
  }

  function conectar() {
    var WS = construtorWs();
    if (!WS) {
      soquete.erro = 'sem WebSocket neste ambiente';
      aplicar(['conexao']);
      return;
    }

    var alvo;
    try {
      alvo = new WS(enderecoWs());
    } catch (erro) {
      soquete.erro = 'não abriu o /ws: ' + mensagem(erro);
      aplicar(['conexao']);
      agendarReconexao();
      return;
    }
    soquete.objeto = alvo;

    alvo.onopen = function () {
      var reabriu = soquete.tentativas > 0;
      soquete.aberto = true;
      soquete.erro = null;
      soquete.tentativas = 0;
      soquete.desde = agora();
      aplicar(['conexao']);
      // Enquanto esteve caído, evento nenhum chegou. Tudo o que vive de
      // evento está potencialmente velho e precisa ser relido.
      if (reabriu) invalidar(['sessoes', 'contadores', 'eventos', 'aprovacoes', 'paginas']);
    };

    alvo.onmessage = function (msg) {
      receber(msg && msg.data !== undefined ? msg.data : msg);
    };

    alvo.onerror = function () {
      // O navegador não conta o que houve; o `onclose` vem em seguida e é lá
      // que a reconexão é agendada.
      soquete.erro = soquete.erro || 'erro no /ws';
    };

    alvo.onclose = function (ev) {
      var codigo = ev && ev.code !== undefined ? ev.code : null;
      soquete.aberto = false;
      soquete.desde = null;
      soquete.objeto = null;
      if (codigo === 1008) {
        // O daemon recusa o handshake com 1008 quando o token não serve.
        // Reconectar em laço só gastaria handshake: o token desta página não
        // vai melhorar sozinho.
        soquete.erro = 'token inválido: o /ws recusou o handshake';
        soquete.encerrado = true;
        aplicar(['conexao']);
        return;
      }
      soquete.erro = 'websocket caiu' + (codigo !== null ? ' (código ' + codigo + ')' : '');
      aplicar(['conexao']);
      agendarReconexao();
    };
  }

  function agendarReconexao() {
    if (soquete.encerrado) return;
    if (temporizadorReconexao !== null) return;
    // Espera crescente com teto: 1s, 2s, 4s... até `esperaMaxima`.
    var espera = Math.min(cfg.esperaMaxima, cfg.esperaInicial * Math.pow(2, soquete.tentativas));
    soquete.tentativas += 1;
    temporizadorReconexao = depois(espera, function () {
      temporizadorReconexao = null;
      if (!soquete.encerrado) conectar();
    });
  }

  // ── métrica de máquina ─────────────────────────────────────────────────
  // O único polling da loja, e com intervalo próprio: cpu e memória mudam sem
  // evento nenhum. O resto vem do /ws.

  function agendarSistema() {
    if (!cfg.intervaloSistema || cfg.intervaloSistema <= 0) return;
    temporizadorSistema = depois(cfg.intervaloSistema, function () {
      temporizadorSistema = null;
      buscarFonte('visao').then(agendarSistema, agendarSistema);
    });
  }

  // ── token e base ───────────────────────────────────────────────────────

  function doArmazenamento(chave) {
    try {
      var loja = escopo.localStorage;
      return loja ? loja.getItem(chave) : null;
    } catch (erro) {
      // Em janela privada o próprio acessador LANÇA. Sem try/catch aqui a
      // loja não inicia e a página inteira fica muda.
      return null;
    }
  }

  function guardar(chave, valor) {
    try {
      if (escopo.localStorage) escopo.localStorage.setItem(chave, valor);
    } catch (erro) {
      /* janela privada: segue com o token em memória */
    }
  }

  function daQuery(nome) {
    try {
      var busca = escopo.location && escopo.location.search;
      if (!busca || typeof URLSearchParams !== 'function') return null;
      return new URLSearchParams(busca).get(nome);
    } catch (erro) {
      return null;
    }
  }

  // Ordem: o que `iniciar` recebeu, o que a página configurou, a query string,
  // e por fim o localStorage. O `lea.api` entra no fim porque é onde o
  // `lea-presence.js` guarda o token ANTES de apagar `?token=` da URL — sem
  // essa leitura, a loja ficaria sem token quando o presence rodasse primeiro.
  function resolverToken(opcoes) {
    if (opcoes.token) return opcoes.token;
    var dado = escopo.LEA_API && escopo.LEA_API.token;
    if (dado) return dado;

    var daUrl = daQuery('token');
    if (daUrl) {
      // O usuário recarrega a página sem a query; a sessão não pode morrer por
      // isso.
      guardar('lea_token', daUrl);
      return daUrl;
    }

    var guardado = doArmazenamento('lea_token');
    if (guardado) return guardado;

    var bruto = doArmazenamento('lea.api');
    if (bruto) {
      try {
        var salvo = JSON.parse(bruto);
        if (salvo && salvo.token) return salvo.token;
      } catch (erro) {
        /* valor estragado: trata como ausente */
      }
    }
    return '';
  }

  function resolverBase(opcoes) {
    var base = opcoes.base;
    if (!base && escopo.LEA_API && escopo.LEA_API.base) base = escopo.LEA_API.base;
    if (!base && escopo.location && escopo.location.origin) base = escopo.location.origin;
    return String(base || '').replace(/\/+$/, '');
  }

  // ── escritas ───────────────────────────────────────────────────────────

  function id(valor) {
    return encodeURIComponent(String(valor));
  }

  var ACOES = {
    aprovar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/agent/approvals/' + id(d.id) + '/decision'; },
      corpo: function () { return {decision: 'approve'}; },
      suja: ['aprovacoes']
    },
    recusar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/agent/approvals/' + id(d.id) + '/decision'; },
      corpo: function () { return {decision: 'deny'}; },
      suja: ['aprovacoes']
    },
    lancar: {
      exige: ['harness'],
      metodo: 'POST',
      rota: function () { return '/api/sessions'; },
      corpo: function (d) {
        return {
          harness: d.harness,
          project_id: d.project_id,
          task: d.task || '',
          mode: d.mode || 'interactive',
          branch: d.branch,
          use_worktree: !!d.use_worktree
        };
      },
      suja: ['sessoes', 'contadores']
    },
    pausar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/sessions/' + id(d.id) + '/pause'; },
      suja: ['sessoes', 'contadores']
    },
    retomar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/sessions/' + id(d.id) + '/resume'; },
      suja: ['sessoes', 'contadores']
    },
    parar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/sessions/' + id(d.id) + '/stop'; },
      suja: ['sessoes', 'contadores']
    },
    enviar: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/sessions/' + id(d.id) + '/input'; },
      corpo: function (d) { return {text: primeiro(d.texto, d.text, '')}; },
      suja: []
    },
    rodar: {
      exige: ['project_id'],
      metodo: 'POST',
      rota: function () { return '/api/agent/runs'; },
      corpo: function (d) {
        return {
          project_id: d.project_id,
          task: d.task || '',
          skill_id: primeiro(d.skill_id),
          backend: primeiro(d.backend)
        };
      },
      suja: ['sessoes', 'contadores']
    },
    parar_tarefa: {
      exige: ['id'],
      metodo: 'POST',
      rota: function (d) { return '/api/agent/runs/' + id(d.id) + '/stop'; },
      suja: ['sessoes', 'contadores']
    },
    // Abrir projeto: o daemon inspeciona o repositório e decide remoto,
    // branch padrão e linguagem. A tela não adivinha nada disso.
    criar_projeto: {
      exige: ['path'],
      metodo: 'POST',
      rota: function () { return '/api/projects'; },
      corpo: function (d) {
        var corpo = {path: d.path};
        if (d.name) corpo.name = d.name;
        if (d.index_docs !== undefined) corpo.index_docs = !!d.index_docs;
        if (d.allow_autonomous !== undefined) corpo.allow_autonomous = !!d.allow_autonomous;
        return corpo;
      },
      suja: ['projetos', 'contadores']
    },
    reivindicar: {
      // A rota recusa sem harness (`422 campo obrigatório: harness`): quem
      // assume um handoff é um agente, e o daemon não escolhe por ninguém.
      // Sem este `corpo` a ação mandava `{}` e não podia funcionar nunca.
      exige: ['id', 'harness'],
      metodo: 'POST',
      rota: function (d) { return '/api/handoffs/' + id(d.id) + '/claim'; },
      corpo: function (d) {
        return {
          harness: d.harness,
          task: d.task || '',
          branch: d.branch,
          use_worktree: !!d.use_worktree
        };
      },
      // Projeto e modo não vão: quem os define é o handoff assumido.
      suja: ['handoffs', 'sessoes', 'contadores']
    }
  };

  function agir(acao, dados) {
    var def = ACOES[acao];
    if (!def) {
      return Promise.resolve({ok: false, status: null, dados: null, erro: 'ação desconhecida: ' + acao});
    }
    dados = dados || {};
    var faltando = (def.exige || []).filter(function (campo) {
      return dados[campo] === null || dados[campo] === undefined || dados[campo] === '';
    });
    if (faltando.length) {
      // Melhor recusar aqui que mandar `/approvals/undefined/decision` e
      // chamar o 404 de resposta do daemon.
      return Promise.resolve({
        ok: false,
        status: null,
        dados: null,
        erro: acao + ' exige ' + faltando.join(', ')
      });
    }

    return requisitar(def.rota(dados), {
      metodo: def.metodo,
      corpo: def.corpo ? def.corpo(dados) : {}
    }).then(
      function (ok) {
        if (def.suja && def.suja.length) invalidar(def.suja);
        return {ok: true, status: ok.status, dados: ok.dados, erro: null};
      },
      function (erro) {
        return {ok: false, status: null, dados: null, erro: mensagem(erro)};
      }
    );
  }

  // ── API pública ────────────────────────────────────────────────────────

  function iniciar(opcoes) {
    if (iniciado) return promessaInicial; // idempotente: chamar de novo não refaz carga
    iniciado = true;
    opcoes = opcoes || {};

    Object.keys(cfg).forEach(function (chave) {
      if (opcoes[chave] !== undefined && chave !== 'base' && chave !== 'token') cfg[chave] = opcoes[chave];
    });
    cfg.base = resolverBase(opcoes);
    cfg.token = resolverToken(opcoes);

    soquete.encerrado = false;
    // O /ws abre junto com a carga, não depois: evento que chega no meio da
    // carga entra no feed e é deduplicado contra o histórico quando ele vem.
    conectar();
    promessaInicial = buscarFontes(Object.keys(FONTES)).then(function () {
      agendarSistema();
      return estado;
    });
    return promessaInicial;
  }

  function assinar(fn) {
    if (typeof fn !== 'function') return function () {};
    assinantes.push(fn);
    try {
      fn(estado); // estado é legível já na assinatura, mesmo antes da 1ª resposta
    } catch (erro) {
      if (escopo.console && escopo.console.error) escopo.console.error('assinante de LeaDados falhou', erro);
    }
    return function cancelarAssinatura() {
      var i = assinantes.indexOf(fn);
      if (i !== -1) assinantes.splice(i, 1);
    };
  }

  function recarregar(chave) {
    var chaves = chave === undefined || chave === null
      ? Object.keys(FATIAS)
      : Array.isArray(chave) ? chave : [chave];
    return buscarFontes(fontesDasFatias(chaves)).then(function () {
      return estado;
    });
  }

  // Fecha o /ws e desliga os temporizadores. Serve à página que se desmonta e
  // ao teste, que não pode deixar temporizador vivo atrás de si.
  function parar() {
    soquete.encerrado = true;
    cancelar(temporizadorInvalidacao);
    cancelar(temporizadorSistema);
    cancelar(temporizadorReconexao);
    temporizadorInvalidacao = null;
    temporizadorSistema = null;
    temporizadorReconexao = null;
    pendentes = {};
    if (soquete.objeto && soquete.objeto.close) {
      try {
        soquete.objeto.close();
      } catch (erro) {
        /* já estava fechado */
      }
    }
    soquete.objeto = null;
    soquete.aberto = false;
    iniciado = false;
    promessaInicial = null;
  }

  escopo.LeaDados = {
    iniciar: iniciar,
    estado: estado,
    assinar: assinar,
    recarregar: recarregar,
    agir: agir,
    parar: parar,
    // Nomes das fatias e das ações, para a tela não repetir a lista.
    FATIAS: Object.keys(FATIAS),
    ACOES: Object.keys(ACOES),
    INVALIDA: INVALIDA
  };
})(typeof window !== 'undefined' ? window : typeof globalThis !== 'undefined' ? globalThis : this);
