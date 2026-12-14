"""Quantas ferramentas uma sessão executou, em `GET /api/sessions`.

Numa sessão de CLI a linha de meta da tela de Sessões ficava inteira em traço:
`tokens_in`/`tokens_out` só são preenchidos por sessão do lea-agent, porque os
CLIs não expõem uso de token. Ferramentas concluídas é o único número que o
daemon tem sobre uma sessão de CLI -- e ele já estava no banco, sem rota.

O cuidado todo deste arquivo é num detalhe que parece bobo e não é: os **dois**
hooks de ferramenta caem no mesmo `type`. `PreToolUse` e `PostToolUse` viram
ambos `tool_call`, então contar o tipo dá mais que o dobro. Medido no banco
real antes de escrever a consulta: 42 eventos para 20 ferramentas numa sessão.
"""

from __future__ import annotations

import json
from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest_asyncio
from httpx import ASGITransport


@pytest_asyncio.fixture
async def api(lea_home: Path) -> AsyncIterator[dict]:
    from lea.server.app import app

    async with app.router.lifespan_context(app):
        transport = ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://lea") as client:
            yield {
                "client": client,
                "conn": app.state.db,
                "headers": {"X-Lea-Token": app.state.ui_token},
            }


async def _evento(conn, session_id: str, hook: str, at: str, tool_use_id: str | None) -> None:
    corpo: dict = {"hook": hook, "tool_name": "Bash"}
    if tool_use_id is not None:
        corpo["tool_use_id"] = tool_use_id
    await conn.execute(
        "INSERT INTO events (session_id, at, type, payload_json) VALUES (?, ?, ?, ?)",
        (session_id, at, "tool_call", json.dumps(corpo)),
    )


async def _cenario(conn) -> None:
    """Três sessões, cada uma cobrindo um jeito de a contagem errar.

    - `s-claude`: Pre e Post, com `tool_use_id`. O caso comum.
    - `s-portao`: o mesmo `tool_use_id` com dois `Pre`, que é o que acontece
      quando a ferramenta passa pelo portão de aprovação e é repetida.
    - `s-codex`: Post **sem** `tool_use_id`, como chega de harness que não
      manda esse campo.
    """
    for sid, harness in (
        ("s-claude", "claude-code"),
        ("s-portao", "claude-code"),
        ("s-codex", "codex"),
        ("s-quieta", "agy"),
    ):
        await conn.execute(
            "INSERT INTO sessions (id, harness, status, started_at) VALUES (?, ?, ?, ?)",
            (sid, harness, "ended", "2026-12-01T10:00:00+00:00"),
        )

    for n in range(3):
        await _evento(conn, "s-claude", "PreToolUse", f"2026-12-01T10:0{n}:00+00:00", f"t{n}")
        await _evento(conn, "s-claude", "PostToolUse", f"2026-12-01T10:0{n}:30+00:00", f"t{n}")

    # Uma ferramenta só, barrada e repetida: dois Pre, um Post.
    await _evento(conn, "s-portao", "PreToolUse", "2026-12-01T10:00:00+00:00", "p1")
    await _evento(conn, "s-portao", "PreToolUse", "2026-12-01T10:00:10+00:00", "p1")
    await _evento(conn, "s-portao", "PostToolUse", "2026-12-01T10:00:20+00:00", "p1")

    for n in range(2):
        await _evento(conn, "s-codex", "PostToolUse", f"2026-12-01T10:1{n}:00+00:00", None)

    await conn.commit()


async def _por_id(api: dict) -> dict[str, int]:
    resposta = await api["client"].get("/api/sessions", headers=api["headers"])
    assert resposta.status_code == 200
    return {s["id"]: s["tool_calls"] for s in resposta.json()["sessions"]}


async def test_conta_ferramentas_concluidas(api: dict) -> None:
    await _cenario(api["conn"])
    assert (await _por_id(api))["s-claude"] == 3


async def test_nao_conta_o_pre_junto_com_o_post(api: dict) -> None:
    """A armadilha central: os dois hooks têm o mesmo `type`.

    Contar `type = 'tool_call'` daria 6 nesta sessão em vez de 3 -- e daria
    sempre um número plausível, que é o pior jeito de errar.
    """
    await _cenario(api["conn"])
    contagens = await _por_id(api)
    assert contagens["s-claude"] == 3
    total_de_eventos = (
        await (await api["conn"].execute(
            "SELECT COUNT(*) FROM events WHERE session_id = 's-claude'"
        )).fetchone()
    )[0]
    assert total_de_eventos == 6, "o cenário precisa ter Pre e Post para o teste valer"


async def test_ferramenta_repetida_pelo_portao_conta_uma_vez(api: dict) -> None:
    """Dois `Pre` e um `Post` é uma ferramenta, não duas.

    É o que acontece com a aprovação humana: a chamada é barrada, decidida e
    repetida. O `Post` é o que de fato aconteceu.
    """
    await _cenario(api["conn"])
    assert (await _por_id(api))["s-portao"] == 1


async def test_conta_harness_que_nao_manda_tool_use_id(api: dict) -> None:
    """Contar por `tool_use_id` distinto foi o outro caminho, e cai aqui.

    Esse campo só existe no payload do Claude Code. Um harness que não o manda
    daria `COUNT(DISTINCT NULL)` = 0: zero em silêncio, pior que número nenhum.
    """
    await _cenario(api["conn"])
    assert (await _por_id(api))["s-codex"] == 2


async def test_sessao_sem_ferramenta_e_zero_e_nao_nulo(api: dict) -> None:
    """A tela decide entre mostrar e omitir com `Number(s.tool_calls || 0)`.

    `null` chegaria como 0 do mesmo jeito, mas o contrato da fatia promete
    número, e uma rota que às vezes manda `null` obriga todo consumidor a
    lembrar disso.
    """
    await _cenario(api["conn"])
    assert (await _por_id(api))["s-quieta"] == 0
