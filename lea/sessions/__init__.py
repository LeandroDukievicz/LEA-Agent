"""Sessões: iniciar, controlar e acompanhar os agentes de código."""

from __future__ import annotations

import json
import logging
from collections.abc import Sequence
from datetime import datetime, timezone
from typing import Any

import aiosqlite

from lea.sessions import pty, worktree
from lea.sessions.launcher import LaunchError, Launcher, Running, new_session_id

logger = logging.getLogger(__name__)

__all__ = [
    "LaunchError",
    "Launcher",
    "Running",
    "control",
    "events_of",
    "listing",
    "new_session_id",
    "pty",
    "recent_events",
    "worktree",
]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


async def control(
    launcher: Launcher, session_id: str, action: str, text: str | None = None
) -> dict[str, Any]:
    """Pausa, retoma, para ou manda entrada para uma sessão.

    Erro de "não está rodando" é tratado como pedido inválido e não como
    falha interna: a interface pode ter o botão de uma sessão que acabou de
    terminar, e isso não é um defeito.
    """
    running = launcher.running.get(session_id)
    if running is None:
        raise LaunchError(f"sessão {session_id} não está rodando")

    if action == "pause":
        pty.pause(running.spawned)
        await _set_status(launcher.conn, session_id, "paused")
        await _emit(launcher, session_id, "session_start", {"action": "pausada"})
        return {"id": session_id, "status": "paused"}

    if action == "resume":
        pty.resume(running.spawned)
        await _set_status(launcher.conn, session_id, "active")
        await _emit(launcher, session_id, "session_start", {"action": "retomada"})
        return {"id": session_id, "status": "active"}

    if action == "stop":
        code = await pty.stop(running.spawned)
        # O _pump percebe o fim do fluxo e fecha a sessão; aqui só relatamos.
        return {"id": session_id, "status": "ended", "exit_code": code}

    if action == "input":
        if text is None:
            raise LaunchError("input exige o texto a enviar")
        pty.write(running.spawned, text)
        return {"id": session_id, "sent": len(text)}

    raise LaunchError(f"ação desconhecida: {action}")


async def listing(
    conn: aiosqlite.Connection,
    *,
    status: str | None = None,
    project_id: int | None = None,
    harness: str | None = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Sessões, mais recentes primeiro."""
    # `tool_calls` conta **PostToolUse**, não `type = 'tool_call'`.
    #
    # Os dois hooks de ferramenta caem no mesmo `type`: `PreToolUse` e
    # `PostToolUse` viram ambos `tool_call`. Contar o tipo daria mais que o
    # dobro -- medido no banco real: 42 eventos para 20 ferramentas numa sessão.
    # E o `Pre` dispara mais de uma vez na mesma ferramenta quando ela passa
    # pelo portão de aprovação, além de contar também a que foi recusada.
    #
    # `Post` é o que aconteceu: no banco ele bate 1:1 com os `tool_use_id`
    # distintos. Onde não bate, a diferença é informação, não erro -- numa
    # sessão deu post=19 para 20 ids, que é uma ferramenta começada e nunca
    # concluída.
    #
    # Contar por `tool_use_id` distinto seria o outro caminho, e foi descartado:
    # ele só existe no payload do Claude Code, e um harness que não o manda
    # daria zero em silêncio, que é pior que número nenhum.
    sql = """
        SELECT s.*, p.slug AS project_slug, p.name AS project_name,
               (SELECT COUNT(*) FROM events e
                 WHERE e.session_id = s.id
                   -- Redundante para o resultado (`hook = PostToolUse` só
                   -- existe em `tool_call`) e mantido de propósito: ele evita
                   -- o `json_extract` nas linhas de session_start e message,
                   -- que é a parte cara. Mutação confirmou que tirá-lo não
                   -- muda resposta nenhuma -- não é guarda de correção.
                   AND e.type = 'tool_call'
                   AND json_extract(e.payload_json, '$.hook') = 'PostToolUse'
               ) AS tool_calls
        FROM sessions s LEFT JOIN projects p ON p.id = s.project_id
        WHERE 1 = 1
    """
    params: list[Any] = []
    if status:
        sql += " AND s.status = ?"
        params.append(status)
    if project_id is not None:
        sql += " AND s.project_id = ?"
        params.append(project_id)
    if harness:
        sql += " AND s.harness = ?"
        params.append(harness)
    sql += " ORDER BY s.started_at DESC LIMIT ?"
    params.append(limit)

    async with conn.execute(sql, params) as cursor:
        rows = await cursor.fetchall()

    return [
        {
            "id": row["id"],
            "harness": row["harness"],
            "agent_label": row["agent_label"],
            "status": row["status"],
            "mode": row["mode"],
            "task": row["task"],
            "branch": row["branch"],
            "worktree_path": row["worktree_path"],
            "started_at": row["started_at"],
            "ended_at": row["ended_at"],
            "tokens_in": row["tokens_in"],
            "tokens_out": row["tokens_out"],
            "cost_brl": row["cost_brl"],
            "tool_calls": row["tool_calls"],
            "pid": row["pid"],
            "project": (
                {"id": row["project_id"], "slug": row["project_slug"], "name": row["project_name"]}
                if row["project_id"]
                else None
            ),
        }
        for row in rows
    ]


async def events_of(
    conn: aiosqlite.Connection, session_id: str, limit: int = 200
) -> list[dict[str, Any]]:
    """Eventos da sessão, do mais antigo para o mais novo.

    A ordem é cronológica porque é como o console desenha: a consulta pega
    os ``limit`` mais recentes e depois inverte, para o usuário ver o fim da
    conversa, não o começo dela.
    """
    async with conn.execute(
        "SELECT id, at, type, payload_json FROM events WHERE session_id = ? "
        "ORDER BY at DESC, id DESC LIMIT ?",
        (session_id, limit),
    ) as cursor:
        rows = await cursor.fetchall()

    return [
        {
            "id": row["id"],
            "at": row["at"],
            "type": row["type"],
            "payload": _loads(row["payload_json"]),
        }
        for row in reversed(rows)
    ]


async def recent_events(
    conn: aiosqlite.Connection,
    *,
    limit: int = 50,
    project_id: int | None = None,
    session_id: str | None = None,
    types: Sequence[str] | None = None,
    since: str | None = None,
) -> list[dict[str, Any]]:
    """Eventos da máquina inteira, do mais novo para o mais antigo.

    Decrescente de propósito, e ao contrário de :func:`events_of`: quem lê aqui
    é o feed de atividade do Overview, que desenha o mais recente em cima; quem
    lê lá é o console de uma sessão, que desenha a conversa de cima para baixo.

    ``payload`` sai **decodificado**, objeto e não texto de JSON -- a mesma
    escolha de :func:`events_of`, pelo mesmo motivo: a coluna guarda JSON, e
    devolver a string obrigaria todo consumidor a decodificar de novo e a
    decidir sozinho o que fazer com linha corrompida. Aqui isso já está
    decidido num lugar só, em ``_loads``: payload ilegível vira ``{}``.

    ``project_id`` e ``harness`` **não existem em** ``events`` -- saem da junção
    com ``sessions`` e podem vir nulos. A junção é LEFT porque evento de sessão
    apagada não pode desaparecer do feed; já filtrar por ``project_id`` exclui
    esses eventos, naturalmente: sem sessão não há projeto a que pertencer.

    ``since`` é um corte inclusivo (``at >= since``) comparado como texto, o
    que vale porque todo ``at`` é gravado em UTC no mesmo formato ISO-8601.
    Quem chama normaliza antes; a rota faz isso.
    """
    sql = """
        SELECT e.id, e.at, e.type, e.session_id,
               s.project_id AS project_id, s.harness AS harness, e.payload_json
        FROM events e LEFT JOIN sessions s ON s.id = e.session_id
        WHERE 1 = 1
    """
    params: list[Any] = []
    if project_id is not None:
        sql += " AND s.project_id = ?"
        params.append(project_id)
    if session_id:
        sql += " AND e.session_id = ?"
        params.append(session_id)
    if types:
        sql += f" AND e.type IN ({', '.join('?' for _ in types)})"
        params.extend(types)
    if since:
        sql += " AND e.at >= ?"
        params.append(since)
    # `id DESC` desempata o segundo: `at` tem precisão de segundo, e uma rajada
    # de tool calls cai toda no mesmo instante. Sem o desempate a ordem dentro
    # do segundo é a que o índice entregar, e duas chamadas da mesma consulta
    # podem devolver o feed embaralhado.
    sql += " ORDER BY e.at DESC, e.id DESC LIMIT ?"
    params.append(limit)

    async with conn.execute(sql, params) as cursor:
        rows = await cursor.fetchall()

    return [
        {
            "id": row["id"],
            "at": row["at"],
            "type": row["type"],
            "session_id": row["session_id"],
            "project_id": row["project_id"],
            "harness": row["harness"],
            "payload": _loads(row["payload_json"]),
        }
        for row in rows
    ]


async def _set_status(conn: aiosqlite.Connection, session_id: str, status: str) -> None:
    await conn.execute("UPDATE sessions SET status = ? WHERE id = ?", (status, session_id))
    await conn.commit()


async def _emit(launcher: Launcher, session_id: str, type: str, payload: dict) -> None:
    await launcher._event(session_id, type, payload)


def _loads(raw: str) -> dict[str, Any]:
    try:
        value = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return value if isinstance(value, dict) else {"value": value}


async def reap_orphans(conn: aiosqlite.Connection) -> int:
    """Encerra sessões que ficaram ``active`` de um processo anterior.

    Os PTY pertencem ao processo que os abriu. Se o daemon caiu -- queda,
    ``kill``, duas instâncias disputando a porta --, as linhas continuam
    ``active`` e ninguém mais está do outro lado. Varrer na subida é correto
    por construção: nenhuma sessão viva pode ter sobrevivido ao dono dela.

    Sem isso o estado mente, e mentir sobre o que está rodando é pior que não
    saber: ``lea fleet status`` listava três agentes de pé que já não existiam.
    """
    async with conn.execute("SELECT id FROM sessions WHERE status = 'active'") as cursor:
        orphans = [row["id"] for row in await cursor.fetchall()]
    if orphans:
        await conn.execute(
            "UPDATE sessions SET status = 'ended', ended_at = ? WHERE status = 'active'",
            (_now(),),
        )
        await conn.commit()

    # A varredura da fila roda mesmo sem órfã: a pendência que sobra é de sessão
    # que já estava encerrada no banco -- encerrada direito, por `fleet down` ou
    # pelo `SessionEnd`. Ter saído pela porta da frente é justamente o caso em
    # que não há órfã para achar, e era o caso em que a limpeza não acontecia.
    from lea.agent import expire_stale_approvals

    expiradas = await expire_stale_approvals(conn)
    if expiradas:
        logger.info("%d aprovação(ões) expirada(s) com a sessão que as pediu", expiradas)
    return len(orphans)
