"""O daemon: API local, WebSocket de eventos e receptor de hooks.

Por que existe um servidor num programa desktop
-----------------------------------------------
A interface **não** é o dono do estado -- ela é um cliente. Isso vem de uma
observação sobre o Hermes Agent, que organiza o produto assim e por isso
consegue ter janela, TUI e painel web sobre o mesmo núcleo, além de rodar sem
janela nenhuma num servidor.

Para o LEA isso resolve três coisas de uma vez:

1. ``lea daemon`` roda headless no homelab, sem interface.
2. Os hooks dos harnesses são processos de terceiros (Claude Code, Codex) que
   precisam alcançar o LEA de fora -- eles não têm como chamar função Python
   nossa, mas sabem fazer um POST.
3. Trocar a camada de interface depois não mexe no produto.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
from collections.abc import AsyncIterator
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Any

import aiosqlite
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect

from lea import __version__, events, paths, status
from lea import channels
from lea.config import Config, load
from lea.db import session as db
from lea.memory import Memory
from lea import handoffs
from lea import skills
from lea import fleet, gate, sessions
from lea.agent import AgentService
from lea.cron import CronScheduler
from fastapi.staticfiles import StaticFiles

from lea.memory.inject import render as render_context
from lea.security import tokens
from lea.server import agent_routes, handoff_routes, memory_routes, session_routes
from lea.sessions.launcher import Launcher

logger = logging.getLogger(__name__)

#: Cabeçalho que carrega o token da interface.
UI_TOKEN_HEADER = "X-Lea-Token"

#: Cabeçalho que carrega o token dos hooks. Separado do da UI de propósito.
HOOK_TOKEN_HEADER = "X-Lea-Hook-Token"

#: Eventos de ciclo de vida que um harness relata -> tipo gravado em `events`.
#: O vocabulário da coluna é fechado por CHECK, então o mapa é o que impede um
#: nome de hook novo virar erro de constraint em tempo de execução.
_HOOK_EVENT_TYPES = {
    "SessionStart": "session_start",
    # PreToolUse é o único que roda ANTES da ação, e por isso o único que pode
    # recusá-la. É o que permite aprovação humana nos backends de CLI.
    "PreToolUse": "tool_call",
    "PostToolUse": "tool_call",
    "PreCompact": "memory",
    # `Stop` é FIM DE TURNO, não fim de sessão: nos dois CLIs ele dispara quando
    # o agente termina de responder, e o processo segue de pé esperando a
    # próxima mensagem. Mapeado como `session_end`, ele marcava a sessão como
    # encerrada depois da primeira resposta -- verificado na frota: o
    # implementador trabalhou, respondeu, e virou 'handoff' no banco enquanto o
    # processo continuava vivo. Daí a tela mentir, o handoff sair no meio do
    # trabalho e a fila de aprovação ficar indecidível.
    "Stop": "message",
    "SessionEnd": "session_end",
}

HOOK_EVENTS = frozenset(_HOOK_EVENT_TYPES)


async def _project_of_hook(
    conn: aiosqlite.Connection, payload: dict[str, Any]
) -> int | None:
    """Id do projeto de um hook, aceitando as duas formas que chegam.

    O `lea hook` manda ``project`` -- o SLUG, que é o que o launcher exporta em
    `LEA_PROJECT` --, e isto lia ``project_id``. Nenhum dos dois lados estava
    errado isolado, e o resultado era `project_id=None` em toda sessão de CLI:
    só páginas globais entravam na seleção, e nenhuma memória do projeto chegava
    a um Codex ou Claude Code. O bug sobreviveu ao conserto da forma de entrega
    porque não produz erro -- produz um bloco de contexto mais pobre, que
    ninguém compara com o que deveria ser.
    """
    bruto = payload.get("project_id")
    if isinstance(bruto, int):
        return bruto
    if isinstance(bruto, str) and bruto.isdigit():
        return int(bruto)

    slug = payload.get("project")
    if isinstance(slug, int):
        return slug
    if not isinstance(slug, str) or not slug.strip():
        return None
    if slug.isdigit():
        return int(slug)
    async with conn.execute(
        "SELECT id FROM projects WHERE slug = ?", (slug.strip(),)
    ) as cursor:
        row = await cursor.fetchone()
    return int(row["id"]) if row is not None else None


async def _session_exists(conn: aiosqlite.Connection, session_id: str) -> bool:
    async with conn.execute("SELECT 1 FROM sessions WHERE id = ?", (session_id,)) as cursor:
        return await cursor.fetchone() is not None


async def _handoff_on_session_end(request: Request, session_id: str) -> dict[str, Any] | None:
    """Gera o handoff quando uma sessão encerra.

    Falhar aqui nunca propaga: quem está do outro lado é o agente de código
    terminando, e um erro nosso não pode virar erro de hook na sessão dele.
    """
    try:
        handoff = await handoffs.generate(
            request.app.state.db,
            request.app.state.memory,
            session_id,
            model=request.app.state.config.agent.default_model,
            reason="sessão encerrada pelo agente",
        )
    except Exception:
        logger.exception("não consegui gerar o handoff de %s", session_id)
        return None

    request.app.state.bus.emit(
        "session_end",
        {"handoff": handoff.id, "title": handoff.title},
        session_id=session_id,
    )
    return handoff.as_dict()


@contextlib.asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Prepara o que vive enquanto o daemon roda."""
    paths.ensure_layout()
    config = load()

    app.state.config = config
    app.state.bus = events.bus
    app.state.db = await db.connect()
    app.state.ui_token = tokens.ui_token()
    app.state.hook_token = tokens.hook_token()

    memory = Memory(
        app.state.db,
        config.memory.wiki_path,
        half_lives=config.memory.half_life_days.model_dump(),
    )
    await memory.setup()
    app.state.memory = memory
    # Sessões que sobraram ``active`` de um processo anterior: os PTY morreram
    # junto com o dono, então a linha é mentira até ser varrida.
    orphans = await sessions.reap_orphans(app.state.db)
    if orphans:
        logger.info("%d sessão(ões) órfã(s) de execução anterior marcadas como encerradas", orphans)

    skill_sync = await skills.sync_from_disk(app.state.db)
    if skill_sync["problems"]:
        logger.warning("%d skill(s) não puderam ser indexadas", len(skill_sync["problems"]))
    app.state.launcher = Launcher(app.state.db, memory, events.bus)
    app.state.agent = AgentService(app.state.db, memory, config, events.bus)
    app.state.cron = CronScheduler(app.state.db, app.state.agent, events.bus)
    app.state.channels = channels.ChannelManager(app.state.db, app.state.agent, events.bus)
    await app.state.cron.start()
    await app.state.channels.start()

    status.prime()

    if config.server.is_exposed:
        logger.warning(
            "server.host=%s aceita conexão de fora desta máquina, e as ferramentas "
            "do agente executam comandos aqui",
            config.server.host,
        )

    events.bus.emit("session_start", {"scope": "daemon", "version": __version__})
    try:
        yield
    finally:
        await app.state.channels.shutdown()
        await app.state.cron.shutdown()
        await app.state.agent.shutdown()
        # Ordem importa: as sessões param (e suas tasks de PTY morrem) antes
        # de o banco fechar. Ao contrário, cada sessão viva registra um
        # "no active connection" na saída.
        await app.state.launcher.shutdown()
        events.bus.emit("session_end", {"scope": "daemon"})
        await app.state.db.close()


app = FastAPI(
    title="LEA",
    version=__version__,
    lifespan=lifespan,
    # O daemon é local; não há navegador de terceiro para documentar API.
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


# ── autenticação ─────────────────────────────────────────────────────────


def require_ui_token(
    request: Request,
    x_lea_token: Annotated[str | None, Header(alias=UI_TOKEN_HEADER)] = None,
) -> None:
    """Exige o token da interface.

    Escutar em 127.0.0.1 não autentica: qualquer processo da máquina alcança a
    porta, inclusive uma página aberta no navegador.
    """
    if not tokens.matches(request.app.state.ui_token, x_lea_token):
        raise HTTPException(status_code=401, detail="token inválido")


def require_hook_token(
    request: Request,
    x_lea_hook_token: Annotated[str | None, Header(alias=HOOK_TOKEN_HEADER)] = None,
) -> None:
    if not tokens.matches(request.app.state.hook_token, x_lea_hook_token):
        raise HTTPException(status_code=401, detail="token de hook inválido")


def get_db(request: Request) -> aiosqlite.Connection:
    return request.app.state.db


def get_config(request: Request) -> Config:
    return request.app.state.config


# ── rotas ────────────────────────────────────────────────────────────────


def _instant(raw: str) -> str:
    """Corte temporal no formato em que ``events.at`` está gravado.

    Normalizar em vez de comparar o texto cru: `at` é sempre
    ``isoformat(timespec="seconds")`` em UTC, e um ``...Z`` ou um horário com
    outro fuso compararia como string contra um formato que não é o dele.
    """
    try:
        moment = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise HTTPException(
            status_code=422, detail=f"since não é uma data ISO-8601: {raw}"
        ) from exc
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    return moment.astimezone(timezone.utc).isoformat(timespec="seconds")


@app.get("/api/health")
async def health() -> dict[str, Any]:
    """Sem autenticação: serve para a interface descobrir se o daemon subiu.

    Só diz que está vivo e em que versão -- nada do conteúdo do usuário.
    """
    return {"status": "ok", "version": __version__}


@app.get("/api/overview", dependencies=[Depends(require_ui_token)])
async def overview(
    conn: Annotated[aiosqlite.Connection, Depends(get_db)],
    config: Annotated[Config, Depends(get_config)],
) -> dict[str, Any]:
    """Dados da tela Overview e da barra de status."""
    return {
        "version": __version__,
        "system": status.system_stats().as_dict(),
        "counters": await status.counters(conn),
        "cost": {
            "today_brl": await status.cost_today_brl(conn),
            "daily_budget_brl": config.costs.daily_budget_brl,
        },
        "server": {
            "host": config.server.host,
            "port": config.server.port,
            "exposed": config.server.is_exposed,
        },
        "ui": config.ui.model_dump(),
    }


@app.get("/api/costs", dependencies=[Depends(require_ui_token)])
async def cost_report(
    conn: Annotated[aiosqlite.Connection, Depends(get_db)],
    config: Annotated[Config, Depends(get_config)],
    days: Annotated[int, Query(ge=1, le=365)] = 30,
) -> dict[str, Any]:
    async with conn.execute(
        "SELECT date(at, 'localtime') AS day, harness, model, "
        "SUM(tokens_in) AS tokens_in, SUM(tokens_out) AS tokens_out, "
        "SUM(cost_usd) AS cost_usd, SUM(cost_brl) AS cost_brl, COUNT(*) AS calls "
        "FROM costs WHERE date(at, 'localtime') >= date('now', 'localtime', ?) "
        "GROUP BY day, harness, model ORDER BY day DESC, harness, model",
        (f"-{days - 1} days",),
    ) as cursor:
        rows = await cursor.fetchall()
    items = [dict(row) for row in rows]
    return {
        "days": days,
        "daily_budget_brl": config.costs.daily_budget_brl,
        "usd_brl": config.costs.usd_brl,
        "total_usd": sum(float(row["cost_usd"] or 0) for row in items),
        "total_brl": sum(float(row["cost_brl"] or 0) for row in items),
        "entries": items,
    }


@app.get("/api/events", dependencies=[Depends(require_ui_token)])
async def event_feed(
    conn: Annotated[aiosqlite.Connection, Depends(get_db)],
    limit: Annotated[int, Query(ge=1, le=500)] = 50,
    project_id: Annotated[int | None, Query()] = None,
    session_id: Annotated[str | None, Query()] = None,
    types: Annotated[list[str] | None, Query(alias="type")] = None,
    since: Annotated[str | None, Query()] = None,
) -> dict[str, Any]:
    """Feed de atividade da máquina inteira, do mais recente para o mais antigo.

    Existia só ``GET /api/sessions/{id}/events``, de uma sessão. O feed do
    Overview não é de uma sessão: é da máquina. Sem esta rota a página abria com
    feed vazio até o primeiro evento novo chegar pelo ``/ws`` -- todo o
    histórico invisível, e nenhuma forma de notar que ele existia.

    ``payload`` vem **decodificado**, objeto e não texto de JSON, igual ao que
    ``GET /api/sessions/{id}/events`` já devolve. Ser diferente aqui obrigaria o
    painel a tratar o mesmo campo de dois jeitos dependendo de quem respondeu.

    Filtros, todos opcionais e combináveis:

    * ``limit`` -- teto de 500, padrão 50. O feed desenha ~14 linhas; devolver a
      tabela inteira seria trabalho jogado fora a cada carga de página.
    * ``project_id`` -- junção com ``sessions``; evento sem sessão fica de fora,
      porque sem sessão não há projeto a que pertencer.
    * ``session_id`` -- o mesmo recorte da rota por sessão, em ordem de feed.
    * ``type`` -- repetível (``?type=alert&type=cron``). Tipo fora do vocabulário
      da coluna é **recusado** com 422: respondendo 200 com lista vazia, um erro
      de digitação no painel se leria na tela como "não aconteceu nada".
    * ``since`` -- corte inclusivo, ISO-8601 (``2026-11-09``,
      ``2026-11-09T20:00:00Z``). Sem fuso, assume-se UTC, que é como todo ``at``
      é gravado.
    """
    if types is not None:
        unknown = [kind for kind in types if kind not in events.TYPES]
        if unknown:
            raise HTTPException(
                status_code=422,
                detail=f"tipo de evento desconhecido: {', '.join(unknown)}",
            )
    return {
        "events": await sessions.recent_events(
            conn,
            limit=limit,
            project_id=project_id,
            session_id=session_id,
            types=types,
            since=_instant(since) if since else None,
        )
    }


@app.get("/api/fleet", dependencies=[Depends(require_ui_token)])
async def fleet_state(
    conn: Annotated[aiosqlite.Connection, Depends(get_db)],
    active: Annotated[bool, Query()] = True,
) -> dict[str, Any]:
    """Estado da frota: o mesmo conteúdo que ``lea fleet status`` imprime.

    Quem decide o que é "a frota" é ``lea.fleet``, e não esta rota: a marca no
    prompt de abertura, o papel que o título declara e o filtro de sessão viva
    moram em ``fleet.members``, que a CLI também chama. O comando já existia e a
    interface não tinha como perguntar -- e reescrever a leitura aqui faria o
    painel e o terminal responderem coisas diferentes na primeira mudança.

    ``active=false`` traz também as encerradas, que é o histórico da frota.
    """
    # Sem estreitar por status no SQL de propósito, embora daria: "o que conta
    # como viva" é regra da frota, e repeti-la aqui seria a segunda cópia que
    # esta rota existe para não ter. A verificação por mutação mostrou o custo
    # exato disso -- com o `WHERE status = 'active'` no lugar, quebrar o filtro
    # dentro de `fleet.members` não mudava a resposta desta rota.
    rows = await sessions.listing(conn, limit=500)
    return fleet.status_of(rows, only_active=active)


@app.websocket("/ws")
async def websocket_events(websocket: WebSocket) -> None:
    """Fluxo de eventos globais: feed de atividade, status, alertas.

    O token vem por query string porque a API de WebSocket do navegador não
    deixa definir cabeçalho no handshake. Isso é aceitável aqui -- a URL não
    sai desta máquina e não há servidor de terceiro para registrá-la em log.
    """
    expected = websocket.app.state.ui_token
    if not tokens.matches(expected, websocket.query_params.get("token")):
        await websocket.close(code=1008, reason="token inválido")
        return

    await websocket.accept()
    subscription = websocket.app.state.bus.subscribe()

    async def bombear() -> None:
        async for event in subscription:
            await websocket.send_json(event.as_dict())

    async def escutar() -> None:
        """Lê do socket, ainda que o cliente nunca mande nada.

        Esta metade não existia, e a falta dela prendia o daemon inteiro. Quem
        só escreve descobre que o cliente foi embora no próximo `send_json` --
        e, num painel parado, o próximo evento pode levar horas. Pior: o
        desligamento do uvicorn chega até aqui como um quadro de fechamento,
        ou seja, **pela leitura**. Sem ninguém lendo, o uvicorn fechava a porta
        de escuta na hora e depois esperava para sempre esta conexão terminar.

        O sintoma era exatamente o que estava escrito em docs/painel.md como
        "o daemon não sai com SIGTERM": porta fecha na hora, processo fica.
        Medido: com uma aba do painel aberta, nunca saía; sem nenhuma, saía em
        2s. O defeito não era do desligamento -- era deste `async for` sozinho.
        """
        while True:
            mensagem = await websocket.receive()
            if mensagem.get("type") == "websocket.disconnect":
                return

    tarefas = [asyncio.create_task(bombear()), asyncio.create_task(escutar())]
    try:
        encerradas, pendentes = await asyncio.wait(
            tarefas, return_when=asyncio.FIRST_COMPLETED
        )
        for tarefa in pendentes:
            tarefa.cancel()
        await asyncio.gather(*pendentes, return_exceptions=True)
        for tarefa in encerradas:
            erro = tarefa.exception()
            if erro is not None:
                raise erro
    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("websocket caiu com erro")
    finally:
        if subscription.dropped:
            logger.warning("assinante perdeu %d eventos por fila cheia", subscription.dropped)
        subscription.close()


@app.post("/hooks/{event_name}", dependencies=[Depends(require_hook_token)])
async def receive_hook(event_name: str, request: Request) -> dict[str, Any]:
    """Recebe um evento de ciclo de vida de um harness.

    Quem chama é o comando ``lea hook``, rodando dentro do processo do agente
    de código. Todo evento é publicado no barramento; o ``SessionStart``
    também devolve o bloco de memória a injetar. O ``SessionEnd`` gera o handoff
    da Fase 4 -- e é ele, não o ``Stop``, que encerra a sessão: ``Stop`` é fim
    de turno e volta a acontecer na resposta seguinte.
    """
    if event_name not in HOOK_EVENTS:
        raise HTTPException(status_code=404, detail=f"evento desconhecido: {event_name}")

    try:
        payload = await request.json()
    except Exception:
        payload = {}
    if not isinstance(payload, dict):
        payload = {"raw": payload}

    session_id = payload.get("session_id")
    session_id = session_id if isinstance(session_id, str) else None

    event_type = _HOOK_EVENT_TYPES[event_name]
    body = {"hook": event_name, **payload}
    response_handoff: dict[str, Any] | None = None

    # Persistimos só o que pertence a uma sessão conhecida nossa. Um hook de
    # uma sessão que o usuário abriu no terminal, fora do LEA, continua
    # aparecendo no feed ao vivo, mas não vira linha órfã no banco -- a
    # foreign key recusaria, e o evento não tem a quem pertencer.
    if session_id and await _session_exists(request.app.state.db, session_id):
        await request.app.state.db.execute(
            "INSERT INTO events (session_id, at, type, payload_json) VALUES (?, ?, ?, ?)",
            (
                session_id,
                datetime.now(timezone.utc).isoformat(timespec="seconds"),
                event_type,
                json.dumps(body, ensure_ascii=False),
            ),
        )
        if event_name == "SessionEnd":
            await request.app.state.db.execute(
                "UPDATE sessions SET status = 'ended', ended_at = ? WHERE id = ? "
                "AND status NOT IN ('ended', 'handoff')",
                (datetime.now(timezone.utc).isoformat(timespec="seconds"), session_id),
            )
        await request.app.state.db.commit()

        if event_name == "SessionEnd":
            from lea.agent import expire_stale_approvals

            await expire_stale_approvals(request.app.state.db)
            handoff = await _handoff_on_session_end(request, session_id)
            if handoff:
                response_handoff = handoff

    request.app.state.bus.emit(event_type, body, session_id=session_id)

    response: dict[str, Any] = {"ok": True, "event": event_name}
    if response_handoff is not None:
        response["handoff"] = response_handoff

    if event_name == "PreToolUse":
        # A ação ainda não aconteceu. Decidir aqui é a única chance de barrar.
        config: Config = request.app.state.config
        verdict = await gate.decide(
            request.app.state.db,
            session_id=session_id,
            tool_name=str(payload.get("tool_name") or ""),
            tool_input=payload.get("tool_input"),
            patterns=config.agent.require_approval_for,
            harness=str(payload.get("harness") or ""),
            gate_external=config.agent.gate_external_sessions,
        )
        response["decision"] = verdict
        if not verdict["allow"]:
            request.app.state.bus.emit(
                "alert",
                {
                    "event": "approval_requested",
                    "approval_id": verdict.get("approval_id"),
                    "command": verdict.get("command"),
                    "reason": verdict.get("reason"),
                },
                session_id=session_id,
            )
        elif verdict.get("autonomous") or verdict.get("external"):
            # Liberação de comando protegido precisa deixar rastro.
            #
            # A docstring do portão e o commit diziam que o padrão "fica
            # registrado", e ele ia só para o `logger.info` do daemon: nada em
            # `events`, nada no barramento, nada em `lea approvals list`. Ou
            # seja, o único mecanismo que hoje PERMITE `sudo` e `rm -rf` em
            # silêncio era o que menos deixava história -- enquanto a fila de
            # aprovação expira em vez de apagar, de propósito, porque "a fila é
            # registro de quem pediu o quê".
            #
            # Vai para o barramento (Live Feed, janela da LEA) e, quando a sessão
            # é nossa, para `events`, que é a única tabela onde isso sobrevive ao
            # reinício do daemon.
            liberacao = {
                "event": "protected_allowed",
                "pattern": verdict.get("pattern"),
                "command": gate.command_of(payload.get("tool_input")),
                "tool": str(payload.get("tool_name") or ""),
                "reason": "sessão autônoma" if verdict.get("autonomous") else "sessão de fora",
            }
            request.app.state.bus.emit("alert", liberacao, session_id=session_id)
            if session_id and await _session_exists(request.app.state.db, session_id):
                await request.app.state.db.execute(
                    "INSERT INTO events (session_id, at, type, payload_json) "
                    "VALUES (?, ?, 'alert', ?)",
                    (
                        session_id,
                        datetime.now(timezone.utc).isoformat(timespec="seconds"),
                        json.dumps(liberacao, ensure_ascii=False),
                    ),
                )
                await request.app.state.db.commit()

    if event_name == "SessionStart":
        # O agente que está subindo recebe o bloco de memória para injetar.
        # É o momento em que a wiki vira contexto de uma sessão nova.
        memory: Memory = request.app.state.memory
        config: Config = request.app.state.config
        selection = await memory.context_for(
            project_id=await _project_of_hook(request.app.state.db, payload),
            task=str(payload.get("task") or ""),
            budget_tokens=config.memory.inject_budget_tokens,
        )
        response["context"] = render_context(selection)
        response["memory"] = selection.as_dict()

    return response


# Rotas de memória: tela Memória, launcher e manutenção do índice.
app.include_router(memory_routes.router, dependencies=[Depends(require_ui_token)])
app.include_router(agent_routes.router, dependencies=[Depends(require_ui_token)])

# Projetos, harnesses e sessões. O WebSocket do terminal autentica por conta
# própria (query string), então fica fora da dependência de cabeçalho.
# Handoffs ANTES de sessões: `/api/sessions/{id}/handoff` precisa ser casada
# antes de `/api/sessions/{id}/{action}`, que capturaria "handoff" como ação
# desconhecida. O FastAPI casa na ordem de registro.
app.include_router(handoff_routes.router, dependencies=[Depends(require_ui_token)])
app.include_router(session_routes.router, dependencies=[Depends(require_ui_token)])


# ── protótipo de interface ───────────────────────────────────────────────

# O protótipo em `app/` é servido pelo próprio daemon, e não por um servidor
# estático à parte, porque assim ele roda na MESMA origem da API. Isso evita
# abrir CORS: um `Access-Control-Allow-Origin` aqui deixaria qualquer página
# que o usuário visitasse tentar falar com o daemon, e escutar em 127.0.0.1
# já não autentica ninguém. Fora isso, o protótipo não decide a camada de
# interface -- some junto com o diretório se ele não existir.
class _NoStoreStatic(StaticFiles):
    """O protótipo muda a cada edição; servir com cache deixa o navegador rodando o
    arquivo de ontem e transforma qualquer teste numa caça a fantasma."""

    def file_response(self, *args: Any, **kwargs: Any) -> Any:
        response = super().file_response(*args, **kwargs)
        response.headers["cache-control"] = "no-store"
        return response


def _prototype_dir() -> Path | None:
    """Onde está o protótipo, instalado ou em checkout de desenvolvimento.

    Instalado, ele vem dentro do pacote (`lea/app`, via force-include). Em
    checkout, fica na raiz do repositório. Procurar nos dois evita o que
    acontecia antes: o wheel não levava `app/` e o caminho relativo à raiz
    apontava para dentro do site-packages, então o daemon instalado servia
    /app de um diretório inexistente.
    """
    aqui = Path(__file__).resolve()
    for candidato in (aqui.parents[1] / "app", aqui.parents[2] / "app"):
        if (candidato / "index.html").is_file():
            return candidato
    return None


_PROTOTYPE = _prototype_dir()
if _PROTOTYPE is not None:
    app.mount("/app", _NoStoreStatic(directory=_PROTOTYPE, html=True), name="prototype")
