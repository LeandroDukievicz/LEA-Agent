"""O feed de atividade do Overview: `GET /api/events`.

Existia só `GET /api/sessions/{id}/events`, por sessão. O feed do Overview não é
de uma sessão -- é da máquina -- e sem esta rota a página abria vazia até o
primeiro evento novo chegar pelo `/ws`: todo o histórico invisível, e nada na
tela dizendo que ele existia.

Os testes vão pela borda HTTP, com token, porque é lá que estão as decisões que
a função do banco não toma: o teto do `limit`, a recusa de tipo inválido, o
corte temporal normalizado e a autenticação.
"""

from __future__ import annotations

import json
import re
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest
import pytest_asyncio
from httpx import ASGITransport

from lea import events
from lea.db import schema


@pytest_asyncio.fixture
async def api(lea_home: Path) -> AsyncIterator[dict]:
    """O app de verdade, com o ciclo de vida real e o token que ele gerou.

    Sem o `lifespan` não há `app.state.db` nem token: as rotas de leitura
    dependem dos dois, e um app montado pela metade passaria a testar o
    `TestClient` em vez do daemon.
    """
    from lea.server.app import app

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://lea") as client:
            yield {
                "app": app,
                "client": client,
                "conn": app.state.db,
                "headers": {"X-Lea-Token": app.state.ui_token},
            }


async def _cenario(conn) -> None:
    """Dois projetos, três sessões e sete eventos com instantes distintos."""
    for pid, slug in ((1, "acme"), (2, "beta")):
        await conn.execute(
            "INSERT INTO projects (id, slug, name, path, created_at) VALUES (?, ?, ?, ?, ?)",
            (pid, slug, slug, f"/tmp/{slug}", "2026-11-01T00:00:00+00:00"),
        )
    for sid, pid, harness in (
        ("s-acme", 1, "claude-code"),
        ("s-beta", 2, "codex"),
        ("s-solta", None, "agy"),
    ):
        await conn.execute(
            "INSERT INTO sessions (id, project_id, harness, status, started_at) "
            "VALUES (?, ?, ?, 'active', ?)",
            (sid, pid, harness, "2026-11-02T00:00:00+00:00"),
        )
    linhas = (
        (1, "s-acme", "2026-11-02T10:00:00+00:00", "session_start", {"n": 1}),
        (2, "s-acme", "2026-11-02T10:00:01+00:00", "tool_call", {"n": 2}),
        (3, "s-beta", "2026-11-02T10:00:02+00:00", "tool_call", {"n": 3}),
        (4, "s-beta", "2026-11-02T10:00:03+00:00", "alert", {"n": 4}),
        (5, "s-solta", "2026-11-02T10:00:04+00:00", "memory", {"n": 5}),
        (6, "s-acme", "2026-11-02T10:00:05+00:00", "cron", {"n": 6}),
        (7, "s-acme", "2026-11-02T10:00:06+00:00", "message", {"n": 7}),
    )
    for eid, sid, at, kind, payload in linhas:
        await conn.execute(
            "INSERT INTO events (id, session_id, at, type, payload_json) VALUES (?, ?, ?, ?, ?)",
            (eid, sid, at, kind, json.dumps(payload)),
        )
    await conn.commit()


async def test_o_feed_vem_do_mais_recente_para_o_mais_antigo(api: dict) -> None:
    """A ordem é o que a tela desenha: o mais novo em cima.

    Cronológico aqui -- como `events_of` devolve, de propósito, para o console
    de uma sessão -- faria o feed abrir nos sete eventos mais velhos do banco e
    nunca mostrar o que acabou de acontecer.
    """
    await _cenario(api["conn"])

    r = await api["client"].get("/api/events", headers=api["headers"])
    assert r.status_code == 200, r.text
    ids = [e["id"] for e in r.json()["events"]]
    assert ids == [7, 6, 5, 4, 3, 2, 1]


async def test_o_limite_corta_pelos_mais_recentes_e_tem_teto(api: dict) -> None:
    """Cortar pelos mais antigos devolveria 14 linhas que ninguém quer ver."""
    await _cenario(api["conn"])
    client, headers = api["client"], api["headers"]

    r = await client.get("/api/events?limit=3", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [7, 6, 5]

    # Sem teto, uma aba aberta puxaria a tabela inteira a cada recarga.
    assert (await client.get("/api/events?limit=501", headers=headers)).status_code == 422
    assert (await client.get("/api/events?limit=0", headers=headers)).status_code == 422

    # E o padrão não pode ser "tudo": o feed desenha ~14 linhas.
    padrao = await client.get("/api/events", headers=headers)
    assert padrao.status_code == 200
    import inspect

    from lea.server.app import event_feed

    assert inspect.signature(event_feed).parameters["limit"].default <= 200


async def test_projeto_e_harness_saem_da_juncao_com_sessions(api: dict) -> None:
    """`events` só tem `session_id`; o crachá do feed depende da junção.

    A sessão que gerou o evento pode já ter encerrado e não estar mais na fatia
    de sessões que a interface carrega -- então quem liga evento a projeto e a
    harness tem de ser a rota.
    """
    await _cenario(api["conn"])

    r = await api["client"].get("/api/events", headers=api["headers"])
    por_id = {e["id"]: e for e in r.json()["events"]}
    assert (por_id[7]["project_id"], por_id[7]["harness"]) == (1, "claude-code")
    assert (por_id[4]["project_id"], por_id[4]["harness"]) == (2, "codex")
    # Sessão sem projeto: harness continua vindo, projeto vem nulo.
    assert (por_id[5]["project_id"], por_id[5]["harness"]) == (None, "agy")


async def test_evento_de_sessao_apagada_continua_no_feed(api: dict) -> None:
    """A junção é LEFT: o histórico não pode sumir quando a sessão é apagada.

    Com INNER, apagar uma sessão calaria todos os eventos dela de uma vez -- e
    o feed mostraria um passado mais curto do que o banco guarda.
    """
    conn = api["conn"]
    await _cenario(conn)
    await conn.execute(
        "INSERT INTO events (id, session_id, at, type, payload_json) "
        "VALUES (99, NULL, '2026-11-02T10:00:09+00:00', 'cron', '{\"orfao\": true}')"
    )
    await conn.commit()

    r = await api["client"].get("/api/events", headers=api["headers"])
    orfao = next(e for e in r.json()["events"] if e["id"] == 99)
    assert orfao["session_id"] is None
    assert orfao["project_id"] is None and orfao["harness"] is None
    assert orfao["payload"] == {"orfao": True}


async def test_filtro_por_projeto_sessao_e_tipo(api: dict) -> None:
    await _cenario(api["conn"])
    client, headers = api["client"], api["headers"]

    r = await client.get("/api/events?project_id=2", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [4, 3]

    r = await client.get("/api/events?session_id=s-beta", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [4, 3]

    r = await client.get("/api/events?type=tool_call", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [3, 2]

    # Mais de um tipo: é como o feed pede "o que importa" numa consulta só.
    r = await client.get("/api/events?type=alert&type=cron", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [6, 4]

    # Combinados, estreitam juntos em vez de o último vencer.
    r = await client.get("/api/events?project_id=1&type=tool_call", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [2]


async def test_tipo_desconhecido_e_recusado_em_vez_de_devolver_vazio(api: dict) -> None:
    """200 com lista vazia se lê na tela como "não aconteceu nada".

    É o erro mais caro que esta rota pode cometer, porque é indistinguível de
    máquina parada -- e um `?type=tool_use` em vez de `tool_call` basta.
    """
    await _cenario(api["conn"])
    client, headers = api["client"], api["headers"]

    r = await client.get("/api/events?type=tool_use", headers=headers)
    assert r.status_code == 422
    assert "tool_use" in r.text

    # Um tipo válido junto de um inválido também não passa calado.
    r = await client.get("/api/events?type=alert&type=nao_existe", headers=headers)
    assert r.status_code == 422


async def test_o_corte_temporal_e_inclusivo_e_entende_fuso(api: dict) -> None:
    """`at` é gravado em UTC com `+00:00`; o corte chega como o painel escrever.

    Comparar o texto cru deixaria `...Z` e horário com outro fuso errarem o
    corte -- comparação de string contra um formato que não é o dela.
    """
    await _cenario(api["conn"])
    client, headers = api["client"], api["headers"]

    r = await client.get("/api/events?since=2026-11-02T10:00:04%2B00:00", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [7, 6, 5]

    # Mesmo instante, escrito com Z: tem de cortar igual.
    r = await client.get("/api/events?since=2026-11-02T10:00:04Z", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [7, 6, 5]

    # E escrito noutro fuso: 07:00:04 em São Paulo é o mesmo instante.
    r = await client.get("/api/events?since=2026-11-02T07:00:04-03:00", headers=headers)
    assert [e["id"] for e in r.json()["events"]] == [7, 6, 5]

    # Só a data: meia-noite UTC daquele dia.
    r = await client.get("/api/events?since=2026-11-03", headers=headers)
    assert r.json()["events"] == []

    # Data que não existe não vira feed vazio silencioso.
    assert (await client.get("/api/events?since=ontem", headers=headers)).status_code == 422


async def test_payload_vem_decodificado_como_na_rota_por_sessao(api: dict) -> None:
    """O mesmo campo não pode ser objeto numa rota e texto na outra.

    Quem lê é o mesmo painel; divergir aqui obrigaria a loja a adivinhar quem
    respondeu antes de saber o que fazer com `payload`.
    """
    conn = api["conn"]
    await _cenario(conn)
    client, headers = api["client"], api["headers"]

    global_ = (await client.get("/api/events?session_id=s-acme", headers=headers)).json()
    por_sessao = (await client.get("/api/sessions/s-acme/events", headers=headers)).json()

    assert global_["events"][0]["payload"] == {"n": 7}
    assert isinstance(por_sessao["events"][0]["payload"], dict)

    # JSON corrompido não derruba o feed nem vaza texto cru.
    await conn.execute(
        "INSERT INTO events (id, session_id, at, type, payload_json) "
        "VALUES (50, 's-acme', '2026-11-02T10:00:07+00:00', 'message', 'isto não é json')"
    )
    await conn.commit()
    r = await client.get("/api/events?limit=1", headers=headers)
    assert r.json()["events"][0]["payload"] == {}


async def test_sem_token_o_feed_nao_sai(api: dict) -> None:
    """Escutar em 127.0.0.1 não autentica: qualquer página aberta alcança a porta.

    O feed carrega prompt, comando e caminho de arquivo de todas as sessões --
    é a rota de leitura com mais conteúdo do usuário em menos bytes.
    """
    await _cenario(api["conn"])
    client = api["client"]

    assert (await client.get("/api/events")).status_code == 401
    assert (await client.get("/api/events", headers={"X-Lea-Token": "errado"})).status_code == 401


async def test_o_vocabulario_de_tipos_nao_pode_divergir_do_check(api: dict) -> None:
    """A validação da rota usa `events.TYPES`; a verdade é o CHECK da coluna.

    Se divergirem, um tipo novo no esquema vira 422 na interface, ou um tipo
    aceito pela rota vira erro de constraint na gravação -- e nenhum dos dois
    aparece até alguém tentar.
    """
    criacao = next(stmt for stmt in schema.MIGRATIONS[0] if "CREATE TABLE events" in stmt)
    check = re.search(r"type\s+IN\s*\(([^)]*)\)", criacao, re.S)
    assert check, "não achei o CHECK de events.type"
    do_esquema = set(re.findall(r"'([a-z_]+)'", check.group(1)))

    assert set(events.TYPES) == do_esquema

    # E cada um deles é de fato aceito pela coluna: a lista não é decorativa.
    for kind in events.TYPES:
        await api["conn"].execute(
            "INSERT INTO events (session_id, at, type) VALUES (NULL, ?, ?)",
            ("2026-11-02T11:00:00+00:00", kind),
        )
    await api["conn"].commit()


async def test_a_consulta_do_feed_nao_varre_a_tabela_de_eventos(api: dict) -> None:
    """Filtro por tipo sem índice saía como `SCAN events` + ordenação de tudo.

    Conferido com EXPLAIN QUERY PLAN num banco de 400 mil eventos: para devolver
    catorze linhas, o SQLite lia e ordenava a tabela inteira. A migração 6 criou
    `idx_events_type_at`; este teste é o que impede alguém removê-la por achá-la
    redundante com `idx_events_at`.
    """
    conn = api["conn"]
    await _cenario(conn)
    # Sem estatística o planejador escolhe por heurística; `ANALYZE` é o pior
    # caso para esta consulta, e é o que um banco real acaba tendo.
    await conn.execute("ANALYZE")

    async with conn.execute(
        "EXPLAIN QUERY PLAN "
        "SELECT e.id, e.at, e.type, e.session_id, s.project_id, s.harness, e.payload_json "
        "FROM events e LEFT JOIN sessions s ON s.id = e.session_id "
        "WHERE e.type IN ('tool_call') ORDER BY e.at DESC, e.id DESC LIMIT 14"
    ) as cursor:
        plano = " ".join(row["detail"] for row in await cursor.fetchall())

    assert "idx_events_type_at" in plano, plano
    assert "SCAN e" not in plano, plano


@pytest.mark.parametrize("coluna", ["type", "at"])
def test_o_indice_do_feed_entrou_como_migracao_nova(coluna: str) -> None:
    """Migração publicada é imutável: corrigir é acrescentar, nunca editar.

    Mexer na migração 1 deixaria quem já tem banco sem o índice para sempre --
    o `user_version` dele não volta atrás.
    """
    assert len(schema.MIGRATIONS) == schema.LATEST_VERSION
    assert "idx_events_type_at" not in " ".join(schema.MIGRATIONS[0])
    assert coluna in " ".join(schema.MIGRATIONS[-1])
