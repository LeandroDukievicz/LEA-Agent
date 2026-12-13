"""CLI do LEA.

``lea daemon``  sobe o núcleo (com ou sem janela)
``lea hook``    ponte chamada de dentro dos agentes de código
``lea doctor``  diagnostica a instalação
``lea install`` registra o LEA no sistema (serviço, menu, ícone)
``lea mcp``     servidor MCP de memória (Fase 2)
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
from typing import Annotated, Any

import typer
from rich.console import Console
from rich.table import Table

from lea import __version__, fleet, paths, status
from lea.config import load
from lea.db import schema
from lea.db import session as db
from lea.security import tokens

app = typer.Typer(
    name="lea",
    help="Centro de comando self-hosted para agentes de IA com memória persistente.",
    no_args_is_help=True,
    add_completion=False,
)
console = Console()
err_console = Console(stderr=True)

approval_commands = typer.Typer(
    name="approvals",
    help="Revisa ações do lea-agent que estão aguardando uma decisão humana.",
    no_args_is_help=True,
    add_completion=False,
)
app.add_typer(approval_commands, name="approvals")

skill_commands = typer.Typer(
    name="skills",
    help="Consulta skills e revisa propostas do agente.",
    no_args_is_help=True,
    add_completion=False,
)
skill_proposal_commands = typer.Typer(
    name="proposals",
    help="Lista, inspeciona, aplica ou recusa propostas de skill.",
    no_args_is_help=True,
    add_completion=False,
)
fleet_commands = typer.Typer(
    name="fleet",
    help="Sobe e acompanha a frota de três agentes (gerente, implementador, publicador).",
    no_args_is_help=True,
    add_completion=False,
)
channel_commands = typer.Typer(
    name="channels",
    help="Configura bots Telegram e Discord para o agente próprio.",
    no_args_is_help=True,
    add_completion=False,
)
app.add_typer(skill_commands, name="skills")
skill_commands.add_typer(skill_proposal_commands, name="proposals")
app.add_typer(channel_commands, name="channels")
app.add_typer(fleet_commands, name="fleet")


@app.callback()
def _root(
    verbose: Annotated[bool, typer.Option("--verbose", "-v", help="Log detalhado.")] = False,
) -> None:
    logging.basicConfig(
        level=logging.DEBUG if verbose else logging.INFO,
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )


@app.command()
def version() -> None:
    """Mostra a versão."""
    console.print(f"lea {__version__}")


@app.command("costs")
def show_costs(days: int = typer.Option(30, help="Dias de histórico (1 a 365).")) -> None:
    """Mostra o gasto estimado pela API e o orçamento diário."""
    if not 1 <= days <= 365:
        raise typer.BadParameter("days precisa ficar entre 1 e 365")

    async def load_costs() -> tuple[list[dict[str, Any]], float]:
        paths.ensure_layout()
        async with db.connection() as conn:
            async with conn.execute(
                "SELECT date(at, 'localtime') AS day, SUM(cost_usd) AS cost_usd, "
                "SUM(cost_brl) AS cost_brl FROM costs "
                "WHERE date(at, 'localtime') >= date('now', 'localtime', ?) "
                "GROUP BY day ORDER BY day DESC",
                (f"-{days - 1} days",),
            ) as cursor:
                rows = [dict(row) for row in await cursor.fetchall()]
            today = await status.cost_today_brl(conn)
        return rows, today

    config = load()
    rows, today = asyncio.run(load_costs())
    table = Table(title=f"Custos Anthropic API · últimos {days} dias")
    table.add_column("Dia")
    table.add_column("USD", justify="right")
    table.add_column("BRL", justify="right")
    for row in rows:
        table.add_row(
            str(row["day"]),
            f"${float(row['cost_usd'] or 0):.4f}",
            f"R$ {float(row['cost_brl'] or 0):.2f}",
        )
    if rows:
        console.print(table)
    else:
        console.print("Nenhum custo de API registrado nesse período.")
    console.print(
        f"Hoje: R$ {today:.2f} / R$ {config.costs.daily_budget_brl:.2f} "
        "de orçamento diário."
    )


@channel_commands.command("add")
def add_channel_route(
    platform: Annotated[str, typer.Argument(help="Plataforma: telegram ou discord.")],
    chat_id: Annotated[
        str,
        typer.Option("--chat-id", help="ID numérico do chat/canal; * para DMs autorizadas."),
    ],
    project_id: Annotated[int, typer.Option("--project", help="Projeto com autonomia habilitada.")],
    user_ids: Annotated[
        list[str],
        typer.Option("--user-id", help="ID de usuário autorizado; repita a opção."),
    ],
    backend: Annotated[
        str | None,
        typer.Option("--backend", help="Backend: codex, claude-code ou anthropic-api."),
    ] = None,
) -> None:
    """Autoriza usuários específicos a iniciar tarefas em um projeto."""
    from lea import channels

    async def configure() -> dict[str, Any]:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await channels.configure_route(
                conn,
                platform=platform,
                remote_id=chat_id,
                project_id=project_id,
                allowed_user_ids=user_ids,
                backend=backend,
            )

    try:
        route = asyncio.run(configure())
    except channels.ChannelError as exc:
        err_console.print(f"[red]não foi possível configurar o canal:[/] {exc}")
        raise typer.Exit(2) from exc
    token_env = channels.PLATFORMS[platform][1]
    console.print(
        f"Rota [cyan]{platform}:{route['remote_id']}[/] → projeto {route['project_id']} salva. "
        f"Defina {token_env} no ambiente do daemon e reinicie-o para conectar."
    )


@channel_commands.command("remove")
def remove_channel_route(
    platform: Annotated[str, typer.Argument(help="Plataforma: telegram ou discord.")],
    chat_id: Annotated[
        str,
        typer.Option("--chat-id", help="ID da rota, ou * para DMs autorizadas."),
    ],
) -> None:
    """Remove uma rota autorizada de um canal."""
    from lea import channels

    async def remove() -> bool:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await channels.remove_route(conn, platform=platform, remote_id=chat_id)

    try:
        removed = asyncio.run(remove())
    except channels.ChannelError as exc:
        err_console.print(f"[red]não foi possível remover a rota:[/] {exc}")
        raise typer.Exit(2) from exc
    if not removed:
        err_console.print(f"[red]rota não encontrada:[/] {platform}:{chat_id}")
        raise typer.Exit(1)
    console.print(
        f"Rota [cyan]{platform}:{chat_id}[/] removida. Reinicie o daemon para aplicar."
    )


@channel_commands.command("list")
def list_channel_routes() -> None:
    """Lista as rotas e o estado de conexão dos bots."""
    from lea import channels

    async def load_channels() -> list[dict[str, Any]]:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await channels.list_channels(conn)

    items = asyncio.run(load_channels())
    if not items:
        console.print("Nenhum canal configurado. Use `lea channels add` para criar uma rota.")
        return
    table = Table(title="Canais de mensagem")
    table.add_column("Plataforma")
    table.add_column("Estado")
    table.add_column("Chat → projeto")
    table.add_column("Usuários autorizados")
    for item in items:
        routes = item["routes"]
        if routes:
            for route in routes:
                table.add_row(
                    item["platform"],
                    item["status"],
                    f"{route['remote_id']} → {route['project_id']}",
                    ", ".join(route["allowed_user_ids"]),
                )
        else:
            table.add_row(item["platform"], item["status"], "—", "—")
        if item.get("last_error"):
            err_console.print(f"{item['platform']}: {item['last_error']}")
    console.print(table)


@approval_commands.command("list")
def list_pending_approvals() -> None:
    """Lista ações aguardando aprovação."""
    from lea.agent import list_approvals as fetch_approvals

    async def load_approvals() -> list[dict[str, Any]]:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await fetch_approvals(conn, "pending")

    approvals = asyncio.run(load_approvals())
    if not approvals:
        console.print("Nenhuma aprovação pendente.")
        return
    table = Table(title="Aprovações pendentes")
    table.add_column("ID", style="cyan")
    table.add_column("Sessão")
    table.add_column("Projeto")
    table.add_column("Tarefa")
    table.add_column("Comando")
    table.add_column("Motivo")
    # Duas formas de entrada chegam aqui. O backend anthropic-api grava `argv`,
    # porque executa sem shell; o portão dos CLIs grava `command`, porque é uma
    # linha de shell que ele nem montou. Esta tela só entendia a primeira, e por
    # isso TODA aprovação vinda de Codex ou Claude Code aparecia como
    # "(inválido)": a pessoa era chamada a aprovar um comando que a tela não
    # mostrava. `gate.command_of` lê as duas, e devolve o mesmo texto que o
    # portão casou contra o padrão -- aprovar o que se vê.
    from lea import gate

    for approval in approvals:
        command_input = approval.get("input") or {}
        command = gate.command_of(command_input) or "(sem comando)"
        cwd = command_input.get("cwd")
        if cwd:
            command = f"{command} · cwd={cwd}"
        table.add_row(
            str(approval["id"]),
            str(approval["session_id"]),
            str(approval.get("project_slug") or approval.get("project_id") or "—"),
            _primeira_linha(approval.get("task")),
            command,
            str(approval["reason"]),
        )
    console.print(table)

    # A tabela encurta o id quando a janela aprema, e o id é justamente o que a
    # pessoa precisa digitar de volta. Uma tela que pede decisão e esconde como
    # tomá-la não serve: as linhas abaixo saem prontas para colar.
    console.print()
    for approval in approvals:
        comando = gate.command_of(approval.get("input") or {})
        sufixo = f"   [dim]# {comando}[/dim]" if comando else ""
        console.print(f"lea approvals approve {approval['id']}{sufixo}")


def _primeira_linha(texto: Any, limite: int = 44) -> str:
    """Primeira linha útil de um texto longo, para caber numa célula.

    A tarefa de uma sessão da frota é o prompt de papel inteiro -- umas quarenta
    linhas. Impresso cru, uma aprovação pendente enchia o terminal e escondia as
    colunas que importam, justamente quando a frota está de pé, que é a única
    hora em que esta tela serve para algo.
    """
    if not texto:
        return "—"
    for linha in str(texto).splitlines():
        linha = linha.strip()
        if linha:
            return linha if len(linha) <= limite else linha[: limite - 1] + "…"
    return "—"


@approval_commands.command("approve")
def approve_pending_action(
    approval_id: Annotated[str, typer.Argument(help="Id exibido por `lea approvals list`.")],
) -> None:
    """Aprova uma única execução de comando."""
    _decide_pending_action(approval_id, "approve")


@approval_commands.command("deny")
def deny_pending_action(
    approval_id: Annotated[str, typer.Argument(help="Id exibido por `lea approvals list`.")],
) -> None:
    """Recusa a ação e encerra a tarefa que a solicitou."""
    _decide_pending_action(approval_id, "deny")


def _decide_pending_action(approval_id: str, decision: str) -> None:
    from lea.agent import resolve_approval

    async def resolve() -> str | None:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await resolve_approval(conn, approval_id, decision, decided_by="cli")

    session_id = asyncio.run(resolve())
    if session_id is None:
        err_console.print(
            f"[red]aprovação pendente não encontrada ou sessão encerrada:[/] {approval_id}"
        )
        raise typer.Exit(1)
    decision_label = "aprovada" if decision == "approve" else "recusada"
    console.print(f"Ação {decision_label}; sessão [cyan]{session_id}[/] retomada.")


@skill_proposal_commands.command("list")
def list_skill_proposals_cli() -> None:
    """Lista propostas de skill aguardando revisão."""
    from lea import skills

    async def load_proposals() -> list[dict[str, Any]]:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await skills.list_proposals(conn, "pending")

    proposals = asyncio.run(load_proposals())
    if not proposals:
        console.print("Nenhuma proposta de skill pendente.")
        return
    table = Table(title="Propostas de skill")
    table.add_column("ID", style="cyan")
    table.add_column("Skill")
    table.add_column("Versão")
    table.add_column("Motivo")
    table.add_column("Sessão")
    for proposal in proposals:
        table.add_row(
            str(proposal["id"]),
            str(proposal["skill_name"]),
            f"{proposal['base_version']} → {proposal['proposed_version']}",
            str(proposal["reason"]),
            str(proposal.get("session_id") or "—"),
        )
    console.print(table)


@skill_proposal_commands.command("show")
def show_skill_proposal(
    proposal_id: Annotated[int, typer.Argument(help="Id exibido na lista de propostas.")],
) -> None:
    """Exibe o diff de uma proposta para revisão."""
    from lea import skills

    async def load_proposal() -> dict[str, Any] | None:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await skills.get_proposal(conn, proposal_id)

    proposal = asyncio.run(load_proposal())
    if proposal is None:
        err_console.print(f"[red]proposta desconhecida:[/] {proposal_id}")
        raise typer.Exit(1)
    console.print(
        f"[cyan]{proposal['skill_name']}[/] v{proposal['base_version']} → "
        f"v{proposal['proposed_version']} · {proposal['status']}"
    )
    console.print(f"Motivo: {proposal['reason']}")
    console.print(proposal["diff"] or "(sem diff)", markup=False, highlight=False)


@skill_proposal_commands.command("apply")
def apply_skill_proposal_cli(
    proposal_id: Annotated[int, typer.Argument(help="Id exibido na lista de propostas.")],
) -> None:
    """Aplica uma proposta pendente após revisão."""
    from lea import skills

    async def apply() -> skills.SkillDocument:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await skills.apply_proposal(conn, proposal_id)

    try:
        updated = asyncio.run(apply())
    except skills.SkillError as exc:
        err_console.print(f"[red]não foi possível aplicar:[/] {exc}")
        raise typer.Exit(1) from exc
    console.print(f"Skill [cyan]{updated.name}[/] aplicada na versão {updated.version}.")


@skill_proposal_commands.command("reject")
def reject_skill_proposal_cli(
    proposal_id: Annotated[int, typer.Argument(help="Id exibido na lista de propostas.")],
) -> None:
    """Recusa uma proposta pendente."""
    from lea import skills

    async def reject() -> bool:
        paths.ensure_layout()
        async with db.connection() as conn:
            return await skills.reject_proposal(conn, proposal_id)

    if not asyncio.run(reject()):
        err_console.print(f"[red]proposta pendente não encontrada:[/] {proposal_id}")
        raise typer.Exit(1)
    console.print(f"Proposta [cyan]#{proposal_id}[/] recusada.")


@app.command()
def daemon(
    host: Annotated[str | None, typer.Option(help="Sobrepõe server.host.")] = None,
    port: Annotated[int | None, typer.Option(help="Sobrepõe server.port.")] = None,
) -> None:
    """Sobe o daemon (API local, WebSocket e receptor de hooks), sem janela."""
    import uvicorn

    paths.ensure_layout()
    config = load()
    bind_host = host or config.server.host
    bind_port = port or config.server.port

    if bind_host not in ("127.0.0.1", "::1", "localhost"):
        err_console.print(
            f"[yellow]aviso:[/] escutando em {bind_host}, alcançável de fora desta "
            "máquina. As ferramentas do agente executam comandos aqui."
        )

    console.print(f"[cyan]lea[/] {__version__} · http://{bind_host}:{bind_port}")
    # O endereço cru não serve para abrir a interface: `/app/` sem token vira
    # protótipo mudo. Dizer o comando aqui é o único momento em que a pessoa
    # está olhando.
    console.print("interface: [cyan]lea dashboard[/] · janela da LEA: [cyan]lea avatar[/]")
    uvicorn.run(
        "lea.server.app:app",
        host=bind_host,
        port=bind_port,
        log_level="warning",
        access_log=False,
        # Teto para o desligamento. A causa de o daemon ficar pendurado era o
        # `/ws` não ler do socket, e isso foi consertado em `server/app.py` --
        # mas uma conexão presa não pode ser capaz de prender o processo para
        # sempre de novo. Com `systemctl stop`, o systemd mandaria SIGKILL
        # depois do TimeoutStopSec e o lifespan nunca rodaria: as sessões não
        # seriam encerradas na ordem e o banco fecharia no tranco.
        timeout_graceful_shutdown=15,
    )


@app.command()
def hook(
    event: Annotated[str, typer.Argument(help="SessionStart, PostToolUse, PreCompact ou Stop.")],
) -> None:
    """Repassa um evento de ciclo de vida ao daemon. Chamado pelos harnesses.

    O JSON do evento vem pelo stdin, que é como Claude Code e Codex entregam
    payload de hook. A saída no stdout volta para o agente, então nada é
    impresso aqui além da resposta do daemon.

    Falhar aqui não pode derrubar a sessão do usuário: se o daemon estiver
    fora do ar, saímos em silêncio com código 0. Um hook que quebra o agente
    de código é pior que um evento perdido.
    """
    import httpx

    from lea.harnesses.base import LEA_HOOK_EVENTS

    if event not in set(LEA_HOOK_EVENTS):
        err_console.print(f"[red]evento desconhecido:[/] {event}")
        raise typer.Exit(2)

    raw = sys.stdin.read() if not sys.stdin.isatty() else ""
    try:
        payload = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError:
        payload = {"raw": raw}
    if not isinstance(payload, dict):
        payload = {"raw": payload}

    # O harness manda o id de sessão *dele*. O nosso viaja pelo ambiente que
    # o launcher injetou no processo do agente, e o hook herda daí -- é o que
    # liga um evento de tool use à sessão que a interface está mostrando.
    lea_session = os.environ.get("LEA_SESSION_ID")
    if lea_session:
        payload["harness_session_id"] = payload.get("session_id")
        payload["session_id"] = lea_session
    if os.environ.get("LEA_PROJECT"):
        payload.setdefault("project", os.environ["LEA_PROJECT"])

    config = load()
    url = f"http://{config.server.host}:{config.server.port}/hooks/{event}"
    try:
        response = httpx.post(
            url,
            json=payload,
            headers={"X-Lea-Hook-Token": tokens.hook_token()},
            timeout=5.0,
        )
        response.raise_for_status()
    except Exception as exc:
        # Invariante do projeto: o hook nunca derruba a sessão do agente.
        # Daemon fora do ar = sai 0 e a ação segue. Isso é falha-aberta de
        # propósito -- fechar aqui faria um restart do daemon travar todo
        # agente da máquina. Quem quiser o contrário troca a invariante, não
        # esta linha.
        # `warning`, não `debug`: o nível padrão deste CLI é INFO e o comando que
        # os harnesses instalam não leva `--verbose`, então um `debug` aqui nunca
        # era impresso em invocação nenhuma. O efeito era um daemon fora do ar
        # completamente silencioso -- o LEA parava de registrar qualquer coisa e
        # nada dizia. stderr não é o canal de protocolo, então avisar é seguro.
        logging.getLogger(__name__).warning("hook %s não entregue: %s", event, exc)
        raise typer.Exit(0) from None

    # Ler o corpo faz parte da entrega, então fica DENTRO da falha-aberta.
    # Isto estava fora: um 200 que não fosse JSON -- página de erro de proxy,
    # corpo vazio, qualquer intermediário no caminho -- fazia o `response.json()`
    # estourar aqui, com traceback e saída 1. Num `PreToolUse`, saída diferente
    # de zero BARRA a ferramenta: um daemon respondendo torto travaria toda
    # chamada de ferramenta da máquina, que é o oposto exato da invariante
    # declarada dez linhas acima. E chamava `.json()` duas vezes, reanalisando o
    # bloco de memória inteiro a cada SessionStart -- o httpx não guarda.
    try:
        body = response.json()
    except Exception as exc:
        logging.getLogger(__name__).warning(
            "hook %s: resposta ilegível do daemon: %s", event, exc
        )
        raise typer.Exit(0) from None
    if not isinstance(body, dict):
        body = {}

    decision = body.get("decision")
    if isinstance(decision, dict) and not decision.get("allow", True):
        # O CLI lê stdout: este JSON é o que faz a ferramenta ser recusada.
        # Nada mais pode ir para stdout neste caminho.
        from lea import gate

        print(json.dumps(gate.deny_payload(
            decision.get("reason") or "ação protegida",
            decision.get("approval_id"),
        ), ensure_ascii=False))
        raise typer.Exit(0)

    # stdout de um hook é canal de protocolo, não lugar de relatório.
    #
    # Isto imprimia o corpo inteiro da resposta -- `{"ok": true, "event": ...,
    # "context": ...}` --, forma que nenhum dos dois CLIs lê. O efeito: o bloco
    # de memória que o daemon calcula no SessionStart era computado, devolvido,
    # impresso... e descartado. A injeção de contexto da Fase 2 estava inerte
    # nos backends de CLI, e nada no código dizia isso, porque o dado chegava
    # certo até a última linha.
    #
    # O formato correto foi conferido em 2026-11-09 contra o hook do ai-memory
    # rodando nesta máquina, que injeta contexto e funciona: o CLI lê
    # `hookSpecificOutput.additionalContext`.
    if event == "SessionStart":
        contexto = _memory_context(body)
        if contexto:
            print(json.dumps({
                "hookSpecificOutput": {
                    "hookEventName": "SessionStart",
                    "additionalContext": contexto,
                }
            }, ensure_ascii=False))
            raise typer.Exit(0)

    # Nada a dizer ao CLI: silêncio. Um hook que escreve JSON desconhecido em
    # stdout, a cada ferramenta usada, é ruído que o CLI pode marcar como falha.
    # O que serve para depurar vai para o log, que é stderr.
    logging.getLogger(__name__).debug("hook %s: %s", event, body)


def _memory_context(body: dict[str, Any]) -> str:
    """Bloco de memória a injetar no SessionStart, do melhor lugar disponível.

    Prefere ``LEA_MEMORY_CONTEXT``, que o launcher exporta no ambiente da sessão
    justamente para isto -- e que, até agora, NINGUÉM lia: a variável tinha uma
    escrita e nenhuma leitura em todo o repositório.

    Não é só economia de uma requisição. O launcher calcula o bloco com o
    ``project_id`` de verdade; o caminho pelo daemon não tem projeto nenhum,
    porque o hook manda o projeto como ``project`` (o slug) e o servidor lê
    ``project_id``. Resultado: ``context_for(project_id=None)``, e só páginas
    globais eram selecionáveis -- nenhuma memória do projeto chegava a uma sessão
    de Codex ou Claude Code. O commit anterior consertou a FORMA da entrega e
    deixou a seleção errada atrás dela; com o stdout agora silencioso, não
    sobrava nem sintoma.

    O servidor também passou a resolver o slug, para quem chega sem a variável.
    Ler daqui continua sendo melhor: é o bloco que o launcher já escolheu para
    esta sessão.
    """
    do_ambiente = os.environ.get("LEA_MEMORY_CONTEXT") or ""
    if do_ambiente.strip():
        return do_ambiente
    do_daemon = body.get("context")
    return do_daemon if isinstance(do_daemon, str) and do_daemon.strip() else ""


@app.command()
def mcp() -> None:
    """Servidor MCP ``lea.memory`` por stdio, para os agentes de código.

    O stdout é o canal do protocolo: nada pode ser impresso nele além das
    mensagens MCP, ou o cliente do outro lado perde o enquadramento.
    """
    from lea.mcp_server import run

    paths.ensure_layout()
    logging.getLogger().handlers.clear()
    logging.basicConfig(
        level=logging.WARNING,
        stream=sys.stderr,
        format="%(levelname)s %(name)s: %(message)s",
    )
    asyncio.run(run())


@app.command()
def reindex() -> None:
    """Reconstrói o índice da memória a partir do git.

    Use depois de editar a wiki à mão, de um `git pull` ou se a busca
    parecer desatualizada. É seguro: o git é a fonte da verdade, e o
    histórico de acessos é preservado.
    """
    asyncio.run(_reindex())


@app.command("run")
def run_agent(
    project_id: Annotated[int, typer.Option("--project", help="Id do projeto com autonomia habilitada.")],
    task: Annotated[str, typer.Option("--task", help="Tarefa para o lea-agent.")],
    backend: Annotated[
        str | None,
        typer.Option("--backend", help="Backend: codex, claude-code ou anthropic-api.", metavar="BACKEND"),
    ] = None,
    skill: Annotated[str | None, typer.Option("--skill", help="Skill pelo nome.")] = None,
) -> None:
    """Executa uma tarefa via Codex CLI, Claude Code ou Anthropic API."""
    result = asyncio.run(_run_agent(project_id, task, skill, backend))
    console.print(f"[cyan]{result['session_id']}[/] · {result['backend']} · {result['status']}")
    console.print(result["summary"])
    if result["tokens_in"] or result["tokens_out"]:
        console.print(f"tokens: {result['tokens_in']} entrada · {result['tokens_out']} saída")
    if result.get("cost_brl"):
        console.print(f"custo estimado: US$ {result['cost_usd']:.4f} · R$ {result['cost_brl']:.2f}")
    if result["status"] != "ended":
        raise typer.Exit(1)


async def _run_agent(
    project_id: int,
    task: str,
    skill_name: str | None,
    backend: str | None = None,
) -> dict[str, Any]:
    from lea.agent import AgentService
    from lea.events import EventBus
    from lea.memory import Memory
    from lea import skills

    paths.ensure_layout()
    config = load()
    async with db.connection() as conn:
        memory = Memory(
            conn,
            config.memory.wiki_path,
            half_lives=config.memory.half_life_days.model_dump(),
        )
        await memory.setup()
        await skills.sync_from_disk(conn)
        skill_id = None
        if skill_name:
            async with conn.execute("SELECT id FROM skills WHERE name = ?", (skill_name,)) as cursor:
                row = await cursor.fetchone()
            if row is None:
                raise typer.BadParameter(f"skill desconhecida: {skill_name}")
            skill_id = int(row["id"])
        agent = AgentService(conn, memory, config, EventBus())
        try:
            session, running = await agent.start(
                project_id=project_id,
                task=task,
                skill_id=skill_id,
                backend=backend,
            )
            console.print(f"sessão [cyan]{session['id']}[/] iniciada")
            return await running
        except Exception as exc:
            from lea.agent import AgentError

            if isinstance(exc, AgentError):
                raise typer.BadParameter(str(exc)) from exc
            raise
        finally:
            await agent.shutdown()


async def _reindex() -> None:
    from lea.memory import Memory

    paths.ensure_layout()
    config = load()
    async with db.connection() as conn:
        memory = Memory(conn, config.memory.wiki_path)
        result = await memory.reindex()

    console.print(f"[green]{result['indexed']}[/] página(s) indexada(s).")
    problems = result["problems"]
    if isinstance(problems, list) and problems:
        err_console.print(f"\n[yellow]{len(problems)} página(s) com problema:[/]")
        for item in problems:
            err_console.print(f"  {item}")


@app.command(name="harnesses")
def harnesses_(
    install: Annotated[
        str | None,
        typer.Option("--install", help="Instala no harness indicado (ex.: claude-code)."),
    ] = None,
) -> None:
    """Mostra a matriz de integração dos agentes de código, ou instala num deles.

    Instalar **altera a configuração de outra ferramenta** na sua máquina.
    Por isso é um comando explícito e nunca acontece sozinho: fazemos backup
    antes, mesclamos em vez de sobrescrever, e listamos o que mudou.
    """
    asyncio.run(_harnesses(install))


async def _harnesses(install: str | None) -> None:
    from lea import harnesses as hz

    if install:
        harness = hz.get(install)
        if harness is None:
            conhecidos = ", ".join(h.id for h in hz.all_harnesses())
            err_console.print(f"[red]harness desconhecido:[/] {install} (use: {conhecidos})")
            raise typer.Exit(2)

        console.print(f"instalando em [cyan]{harness.name}[/]…")
        report = await harness.install(hz.hook_command(), hz.mcp_command())

        for item in report.changed:
            console.print(f"  [green]+[/] {item}")
        for item in report.unchanged:
            console.print(f"  [dim]=[/] {item} (já estava)")
        for item in report.backups:
            console.print(f"  [dim]backup:[/] {item}")
        for item in report.manual_steps:
            console.print(f"  [yellow]ação sua:[/] {item}")
        for item in report.problems:
            err_console.print(f"  [red]![/] {item}")

        raise typer.Exit(0 if report.ok else 1)

    hook_command = hz.hook_command()
    table = Table(show_header=True, header_style="bold cyan", box=None, pad_edge=False)
    for column in ("agente", "versão", "hooks", "mcp", "observação"):
        table.add_column(column, overflow="fold")

    for harness in hz.all_harnesses():
        state = await harness.status(hook_command)
        if not state.installed:
            table.add_row(f"{state.code} {state.name}", "—", "—", "—", "não instalado")
            continue
        table.add_row(
            f"{state.code} {state.name}",
            state.version,
            hz.Health(state.hooks).glyph,
            hz.Health(state.mcp).glyph,
            "; ".join(state.notes) or "",
        )

    console.print(table)
    console.print("\n[dim]● ok  ◐ incompleto  ○ ausente[/]")
    console.print("[dim]instalar:[/] lea harnesses --install claude-code")


@app.command("install")
def install_service(
    com_servico: bool = typer.Option(
        True,
        "--service/--no-service",
        help="Instala também o serviço do systemd que sobe o daemon no login.",
    ),
) -> None:
    """Faz o sistema conhecer o LEA: serviço do usuário, menu e ícone.

    Tudo dentro de ``$HOME``, sem ``sudo``. O que muda depois disto é que o
    daemon deixa de depender de um terminal aberto: ele sobe no login e volta
    sozinho se cair.

    Idempotente -- rodar de novo depois de atualizar o LEA reescreve a unidade
    com o caminho novo do executável.
    """
    from lea import service

    relatorios = service.install(with_service=com_servico)

    table = Table(show_header=True, header_style="bold cyan", box=None, pad_edge=False)
    table.add_column("arquivo")
    table.add_column("estado")
    table.add_column("caminho", overflow="fold")

    problemas = 0
    rotulos = {
        service.unit_path(): "serviço",
        service.desktop_path(): "menu",
        service.icon_path(): "ícone",
    }
    for relatorio in relatorios:
        rotulo = rotulos.get(relatorio.path, relatorio.path.name)
        if relatorio.ok:
            table.add_row(rotulo, f"[green]{relatorio.action}[/]", str(relatorio.path))
        else:
            problemas += 1
            table.add_row(rotulo, "[red]falhou[/]", relatorio.problem or "")
    console.print(table)

    if not com_servico:
        console.print("\nServiço não instalado (--no-service). Suba o daemon com [cyan]lea daemon[/].")
    else:
        ligado = service.enable()
        if ligado.ok:
            console.print(f"\nserviço: [green]{service.service_state()}[/]")
            console.print("Ver log: [cyan]journalctl --user -u lea -f[/]")
        else:
            problemas += 1
            err_console.print(f"\n[yellow]serviço escrito, mas não ligado:[/] {ligado.problem}")
            console.print("A unidade está no lugar; ligue quando houver sessão de usuário:")
            console.print("  [cyan]systemctl --user enable --now lea[/]")
            console.print("Enquanto isso, o daemon sobe à mão com [cyan]lea daemon[/].")

    # O serviço sobe o daemon, mas quem o torna útil são os hooks dentro dos
    # agentes de código -- e eles vivem na configuração de cada CLI, não aqui.
    console.print("\nFalta ligar os agentes: [cyan]lea harnesses --install claude-code[/]")

    if problemas:
        raise typer.Exit(1)


@app.command("uninstall")
def uninstall_service() -> None:
    """Remove serviço, entrada de menu e ícone. Não toca em ``~/.lea``."""
    from lea import service

    for relatorio in service.remove():
        if relatorio.problem:
            err_console.print(f"[yellow]{relatorio.path.name}:[/] {relatorio.problem}")
        else:
            console.print(f"{relatorio.action}: {relatorio.path}")
    console.print(
        f"\nSeus dados continuam em [cyan]{paths.home()}[/] — wiki, banco e handoffs intactos."
    )


@app.command()
def doctor() -> None:
    """Confere instalação, permissões e banco."""
    asyncio.run(_doctor())


async def _doctor() -> None:
    root = paths.ensure_layout()
    config = load()

    table = Table(show_header=True, header_style="bold cyan", box=None, pad_edge=False)
    table.add_column("verificação")
    table.add_column("estado")
    table.add_column("detalhe", overflow="fold")

    ok, warn, bad = "[green]ok[/]", "[yellow]atenção[/]", "[red]falha[/]"
    problems = 0

    table.add_row("versão", ok, f"lea {__version__} · python {sys.version.split()[0]}")
    table.add_row("diretório", ok, str(root))
    table.add_row("config", ok, str(paths.config_file()))

    # Segredos precisam estar em 0600: eles autorizam quem fala com o daemon.
    # Chamar o getter cria o token se ainda não existir, então o doctor também
    # serve para inicializar uma instalação nova.
    for label, path, ensure in (
        ("token da ui", paths.ui_token_file(), tokens.ui_token),
        ("token de hook", paths.hook_token_file(), tokens.hook_token),
    ):
        ensure()
        if paths.is_secret_tight(path):
            table.add_row(label, ok, "0600")
        else:
            problems += 1
            table.add_row(label, bad, f"permissão frouxa em {path}")

    if config.server.is_exposed:
        problems += 1
        table.add_row(
            "rede", warn, f"escutando em {config.server.host}, alcançável de fora da máquina"
        )
    else:
        table.add_row("rede", ok, f"{config.server.host}:{config.server.port}")

    try:
        async with db.connection() as conn:
            version = await db.current_version(conn)
            table.add_row(
                "banco",
                ok if version == schema.LATEST_VERSION else warn,
                f"esquema v{version} de v{schema.LATEST_VERSION} · {paths.database_file()}",
            )
            issues = await db.integrity_problems(conn)
            if issues:
                problems += 1
                table.add_row("integridade", bad, "; ".join(issues[:3]))
            else:
                table.add_row("integridade", ok, "sem problemas")
            counters = await status.counters(conn)
            table.add_row(
                "conteúdo",
                ok,
                f"{counters['projects']} projetos · {counters['pages']} páginas · "
                f"{counters['sessions_active']} sessões ativas",
            )
    except Exception as exc:
        problems += 1
        table.add_row("banco", bad, str(exc))

    # Hooks incompletos: a falha que mais parece "nada acontecendo".
    #
    # `LEA_HOOK_EVENTS` cresce de versão para versão -- `SessionEnd` entrou
    # depois de `Stop` --, e uma instalação feita antes continua com o conjunto
    # antigo. Sem `SessionEnd`, sessão de CLI nunca encerra: handoff nenhum é
    # gerado e a fila de aprovação enche de linha indecidível. A matriz do
    # `lea harnesses` já mostrava ◐ nesse caso, mas quem não desconfia não roda
    # a matriz. Quem desconfia roda `doctor`.
    try:
        from lea.harnesses import all_harnesses

        for harness in all_harnesses():
            info = await harness.status()
            faltando = [n for n in info.notes if "hooks instalados" in n]
            if faltando:
                problems += 1
                table.add_row(
                    f"hooks {harness.id}",
                    bad,
                    f"{faltando[0]} — rode `lea harnesses --install {harness.id}`",
                )
    except Exception as exc:
        table.add_row("hooks", ok, f"não consegui conferir: {exc}")

    # O daemon preso a um terminal aberto é a falha mais boba de todas: você
    # fecha a aba e o centro de comando morre junto, sem log e sem aviso.
    # `lea install` resolve, mas só quem sabe que ele existe roda.
    #
    # Amarelo e **sem contar como problema** de propósito: rodar `lea daemon`
    # num tmux ou dentro de um container é modo legítimo, e fazer o doctor
    # sair com 1 por isso quebraria CI e primeira execução de todo mundo.
    from lea import service

    estado_servico = service.service_state()
    if estado_servico == "não instalado":
        table.add_row("serviço do so", warn, "o daemon depende de um terminal aberto — `lea install`")
    elif estado_servico.startswith("active"):
        table.add_row("serviço do so", ok, estado_servico)
    else:
        table.add_row("serviço do so", warn, estado_servico)

    status.prime()
    stats = status.system_stats()
    table.add_row(
        "máquina",
        ok,
        f"mem {stats.memory_used_gb:.1f}/{stats.memory_total_gb:.1f} GB "
        f"({stats.memory_percent:.0f}%)",
    )

    console.print(table)
    if problems:
        err_console.print(f"\n[red]{problems} problema(s).[/]")
        raise typer.Exit(1)
    console.print("\n[green]tudo certo.[/]")


def main() -> None:
    app()


if __name__ == "__main__":
    main()



@app.command("avatar")
def open_avatar(
    browser: bool = typer.Option(False, "--browser", help="Abre no navegador em vez da janela nativa."),
    on_top: bool = typer.Option(False, "--on-top", help="Mantém a janela sobre as outras."),
    fullscreen: bool = typer.Option(False, "--fullscreen", help="Abre em tela cheia."),
) -> None:
    """Abre a LEA numa janela só dela, fora do navegador.

    A janela é cliente do daemon como qualquer outra interface: ela assina o
    mesmo websocket de eventos que o dashboard, então as duas acompanham os
    agentes sem saber uma da outra.
    """
    from lea import desktop

    config = load()
    console.print(f"LEA em [cyan]{config.server.host}:{config.server.port}[/]")
    if browser:
        desktop.open_in_browser()
        console.print("aberta no navegador.")
        return
    try:
        desktop.run(fullscreen=fullscreen, on_top=on_top)
    except RuntimeError as exc:
        err_console.print(f"[red]{exc}[/]")
        console.print("Enquanto isso: [cyan]lea avatar --browser[/]")
        raise typer.Exit(1) from None


@app.command("dashboard")
def open_dashboard(
    project: int = typer.Option(
        1, "--project", "-p", help="Projeto a que o chat do dashboard fala."
    ),
    print_only: bool = typer.Option(
        False, "--url", help="Imprime o endereço (com o token) em vez de abrir."
    ),
) -> None:
    """Abre o dashboard no navegador, já ligado ao daemon.

    Abrir `/app/` à mão entrega uma página **sem token**: o `lea-presence.js`
    não encontra configuração, não abre o websocket e o chat responde
    localmente. E como o protótipo renderiza inteiro, a interface parece
    funcionar sem falar com o daemon em momento nenhum -- não havia erro à
    vista, só ausência de ligação.

    A janela da LEA sempre teve esse caminho, porque `lea avatar` monta a URL
    com o token. O dashboard não tinha equivalente; este comando é ele.
    """
    import webbrowser

    from lea import desktop

    url = desktop.dashboard_url(project=project)
    if print_only:
        # Só aqui o token vai para stdout, porque foi pedido. Imprimir sempre
        # jogava o segredo no histórico do terminal, em log de `script`/tmux e em
        # qualquer captura de CI -- e `lea avatar`, que faz a mesma coisa, imprime
        # apenas host:porta. A página remove o token da URL no primeiro
        # carregamento justamente para ele não ficar em histórico.
        console.print(url)
        return

    if not webbrowser.open(url):
        # `webbrowser.open` devolve False quando não há navegador -- homelab sem
        # ambiente gráfico, SSH puro. Dizer "aberto" ali seria repetir, um nível
        # acima, a falha que este comando existe para resolver: interface que não
        # funciona e parece bem.
        err_console.print("[yellow]não achei navegador nesta máquina.[/]")
        console.print("Abra este endereço onde houver navegador:")
        console.print(url)
        return
    console.print(f"dashboard aberto em [cyan]{desktop.base_url()}[/]")


# ── frota ────────────────────────────────────────────────────────────────


def _api_call(method: str, path: str, tolerate: bool = False, **kwargs: Any) -> Any:
    """Chamada autenticada ao daemon. A CLI é cliente dele, como a interface.

    A frota precisa disso porque o ``Launcher`` vive no loop do daemon: os PTY
    que ele abre pertencem àquele processo. Um comando one-shot que subisse os
    agentes por conta própria os mataria ao sair.
    """
    import httpx

    config = load()
    url = f"http://{config.server.host}:{config.server.port}{path}"
    try:
        response = httpx.request(
            method,
            url,
            headers={"X-Lea-Token": tokens.ui_token()},
            timeout=30.0,
            **kwargs,
        )
    except httpx.ConnectError:
        err_console.print(
            "[red]daemon não está no ar.[/] Suba com [cyan]lea daemon[/] em outro terminal."
        )
        raise typer.Exit(1) from None
    if response.status_code >= 400:
        detail = response.json().get("detail", response.text) if response.content else response.text
        if tolerate:
            # Encerrar algo que já não roda não é falha: é o estado desejado.
            return {"error": detail}
        err_console.print(f"[red]{response.status_code}:[/] {detail}")
        raise typer.Exit(1)
    return response.json() if response.content else None


def _project_label(project: Any) -> str:
    """A listagem devolve o projeto como objeto, não como id."""
    if isinstance(project, dict):
        return str(project.get("slug") or project.get("name") or project.get("id") or "—")
    return str(project or "—")


def _fleet_sessions(only_active: bool = True) -> list[fleet.Member]:
    """Sessões da frota, reconhecidas pela marca no prompt de abertura.

    Quem reconhece e filtra é `fleet.members`, e não este comando: a rota
    `GET /api/fleet` responde o mesmo estado para a interface, e duas leituras
    do mesmo estado divergem na primeira mudança.
    """
    body = _api_call("GET", "/api/sessions") or {}
    found = body.get("sessions", body) if isinstance(body, dict) else body
    return fleet.members(found if isinstance(found, list) else [], only_active=only_active)


@fleet_commands.command("up")
def fleet_up(
    project: int = typer.Option(..., "--project", "-p", help="ID do projeto."),
    sem_coleira: bool = typer.Option(
        False,
        "--sem-coleira",
        help="Sobe a frota mesmo sem o pre-push instalado. O push dela não fica barrado.",
    ),
) -> None:
    """Sobe os três agentes da frota: gerente, implementador e publicador.

    Os três sobem em modo **autônomo**: dado o prompt de papel, cada um resolve
    o que for necessário sem parar para pedir aprovação. O ponto de controle
    humano fica na borda, no `pre-push`, que este comando instala.
    """
    config = load()
    quer_coleira = config.fleet.leash_publisher and not sem_coleira
    coleira = _instalar_coleira(project) if quer_coleira else None
    if quer_coleira and not coleira:
        # Recusar, e não avisar depois. Com a frota autônoma, a coleira é o
        # único controle humano que resta: subir três agentes soltos e só então
        # imprimir que o push não está barrado é criar o buraco e relatá-lo.
        # `--sem-coleira` existe para quem quer isso de propósito, dito em voz
        # alta, e não por um aviso que rolou para fora da tela.
        err_console.print(
            "[red]não instalei a coleira[/] — a frota é autônoma e o push dela "
            "não ficaria barrado por nada."
        )
        console.print(
            "Conserte o repositório do projeto, ou suba assim mesmo com "
            "[cyan]lea fleet up --sem-coleira[/]."
        )
        raise typer.Exit(1)

    table = Table(title=f"Frota no projeto {project}")
    for column in ("Papel", "Harness", "Sessão", "Worktree"):
        table.add_column(column)

    started: list[str] = []
    for role in fleet.ROLES:
        payload = fleet.payload_for(role, project)
        if role.id == "publicador" and not config.fleet.leash_publisher:
            payload["task"] = fleet.task_for(role, leashed=False)
        session = _api_call("POST", "/api/sessions", json=payload)
        started.append(session["id"])
        table.add_row(
            role.title,
            role.harness,
            session["id"],
            session.get("worktree_path") or "—",
        )

    console.print(table)
    flags = config.fleet.flags
    console.print(
        f"Travas por harness: {flags or 'nenhuma (cada CLI com as próprias defesas)'}"
    )
    console.print("Papéis em modo [cyan]autônomo[/]: resolvem sem pedir aprovação.")
    if coleira:
        console.print(f"Coleira [green]ativa[/] em {coleira}: push da frota é barrado pelo git.")
    else:
        console.print(
            "Publicador [red]sem coleira[/]: pode publicar sozinho."
            + (" (--sem-coleira)" if sem_coleira else "")
        )
    console.print("Acompanhe em [cyan]lea fleet status[/] ou no dashboard.")


def _instalar_coleira(project_id: int) -> str | None:
    """Instala o `pre-push` no repositório do projeto, e diz onde.

    A coleira é o único ponto de controle humano que sobrou depois de a frota
    virar autônoma, e até aqui `fleet up` apenas *anunciava* que ela estava
    ligada -- a instalação era um comando separado que eu nunca havia rodado
    neste repositório. O aviso era verdadeiro sobre o prompt do publicador e
    falso sobre o mecanismo: nada barrava o push. Anunciar trava que não existe
    é pior que não ter trava, porque a pessoa para de conferir.
    """
    from pathlib import Path as _Path

    from lea import guard

    # Não existe rota para um projeto só; a listagem é o que há.
    corpo = _api_call("GET", "/api/projects", tolerate=True) or {}
    lista = corpo.get("projects", corpo) if isinstance(corpo, dict) else corpo
    projeto = next(
        (p for p in lista if isinstance(p, dict) and p.get("id") == project_id), None
    ) if isinstance(lista, list) else None
    caminho = (projeto or {}).get("path")
    if not caminho:
        err_console.print(f"[yellow]não achei o caminho do projeto {project_id}[/]")
        return None

    repo = _Path(str(caminho)).expanduser()
    if not (repo / ".git").exists():
        err_console.print(f"[yellow]{repo} não é repositório git; coleira não instalada[/]")
        return None

    report = guard.install(repo)
    if not report.ok:
        err_console.print(f"[yellow]coleira não instalada: {report.problem}[/]")
        return None
    if report.backup:
        console.print(f"hook anterior guardado em {report.backup}")
    return str(report.path)


@fleet_commands.command("guard")
def fleet_guard(
    path: str = typer.Option(".", "--path", "-p", help="Repositório onde instalar."),
    remove: bool = typer.Option(False, "--remove", help="Remove a coleira."),
) -> None:
    """Instala a coleira do publicador: um pre-push que barra push da frota.

    O portão do LEA cobre Codex e Claude Code, que expõem PreToolUse. O agy
    não expõe hook nenhum -- e é justamente ele o publicador. Para ele a trava
    precisa viver no git, que executa antes de qualquer byte sair e não é
    desligado por flag de CLI.

    Isto escreve em `.git/hooks` do repositório, então nunca roda sozinho.
    """
    from pathlib import Path as _Path

    from lea import guard

    repo = _Path(path).expanduser().resolve()
    if not (repo / ".git").exists():
        err_console.print(f"[red]{repo} não é um repositório git.[/]")
        raise typer.Exit(1)

    report = guard.remove(repo) if remove else guard.install(repo)
    if not report.ok:
        err_console.print(f"[red]{report.problem}[/]")
        raise typer.Exit(1)
    console.print(f"coleira [cyan]{report.action}[/] em {report.path}")
    if report.backup:
        console.print(f"hook anterior guardado em {report.backup}")
    if not remove:
        console.print(
            "Push dado por você, no terminal, continua passando: a coleira só "
            "pega sessão aberta pelo LEA."
        )


@fleet_commands.command("status")
def fleet_status() -> None:
    """Mostra as sessões da frota que estão ativas."""
    rows = _fleet_sessions()
    if not rows:
        console.print("Nenhuma sessão da frota ativa.")
        return
    table = Table(title="Frota")
    for column in ("Papel", "Harness", "Sessão", "Estado", "Projeto"):
        table.add_column(column)
    for member in rows:
        table.add_row(
            member.title,
            member.harness,
            member.session_id,
            member.status,
            _project_label(member.project),
        )
    console.print(table)


@fleet_commands.command("down")
def fleet_down() -> None:
    """Encerra as sessões da frota."""
    rows = _fleet_sessions()
    if not rows:
        console.print("Nenhuma sessão da frota para encerrar.")
        return
    for member in rows:
        result = _api_call("POST", f"/api/sessions/{member.session_id}/stop", tolerate=True)
        if isinstance(result, dict) and result.get("error"):
            # Sessão órfã: o daemon que a abriu morreu e a linha ficou ativa.
            console.print(f"[yellow]já parada[/] {member.session_id} ({result['error']})")
        else:
            console.print(f"encerrada {member.session_id}")
