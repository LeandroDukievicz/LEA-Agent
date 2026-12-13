"""O estado da frota pela interface: `GET /api/fleet`.

`lea fleet status` já respondia isso no terminal, e a leitura morava dentro do
comando: a marca no prompt, o título do papel e o filtro de sessão viva. A
interface não tinha como perguntar -- e reescrever a leitura na rota faria o
painel e o terminal responderem coisas diferentes na primeira mudança.

Então o que estes testes prendem é duplo: a forma do JSON, e que CLI e rota
leiam o estado pela **mesma** função.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import httpx
import pytest_asyncio
from httpx import ASGITransport

from lea import fleet

#: Sessões como `sessions.listing` as devolve, com os casos que separam uma
#: leitura certa de uma que só funciona no caminho feliz.
LINHAS = [
    {
        "id": "s-ger",
        "harness": "codex",
        "status": "active",
        "task": fleet.task_for(fleet.get("gerente"), leashed=True),
        "worktree_path": None,
        "project": {"id": 1, "slug": "lea", "name": "lea"},
    },
    {
        "id": "s-imp",
        "harness": "claude-code",
        "status": "active",
        "task": fleet.task_for(fleet.get("implementador"), leashed=True),
        "worktree_path": "/tmp/wt/s-imp",
        "project": {"id": 1, "slug": "lea", "name": "lea"},
    },
    {
        "id": "s-pub",
        "harness": "agy",
        "status": "ended",
        "task": fleet.task_for(fleet.get("publicador"), leashed=True),
        "worktree_path": None,
        "project": {"id": 1, "slug": "lea", "name": "lea"},
    },
    # Sessão de fora: ativa, no mesmo projeto, e não é frota.
    {
        "id": "s-minha",
        "harness": "claude-code",
        "status": "active",
        "task": "revisar o README",
        "worktree_path": None,
        "project": {"id": 1, "slug": "lea", "name": "lea"},
    },
    # Marca presente, papel que não existe: prompt editado à mão.
    {
        "id": "s-estranha",
        "harness": "codex",
        "status": "active",
        "task": f"{fleet.TAG} Faxineiro\n\nlimpar tudo",
        "worktree_path": None,
        "project": None,
    },
]


@pytest_asyncio.fixture
async def api(lea_home: Path) -> AsyncIterator[dict]:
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


async def _semear(conn) -> None:
    await conn.execute(
        "INSERT INTO projects (id, slug, name, path, created_at) "
        "VALUES (1, 'lea', 'lea', '/tmp/lea', ?)",
        ("2026-11-01T00:00:00+00:00",),
    )
    for row in LINHAS:
        await conn.execute(
            "INSERT INTO sessions "
            "(id, project_id, harness, status, task, worktree_path, started_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (
                row["id"],
                (row["project"] or {}).get("id"),
                row["harness"],
                row["status"],
                row["task"],
                row["worktree_path"],
                "2026-11-02T00:00:00+00:00",
            ),
        )
    await conn.commit()


async def test_a_rota_devolve_os_papeis_vivos_com_cracha_completo(api: dict) -> None:
    """Papel, harness, sessão, estado, projeto e worktree: o que a tela mostra."""
    await _semear(api["conn"])

    r = await api["client"].get("/api/fleet", headers=api["headers"])
    assert r.status_code == 200, r.text
    corpo = r.json()
    assert corpo["active"] is True

    por_sessao = {m["session_id"]: m for m in corpo["members"]}
    assert por_sessao["s-ger"]["role"] == "gerente"
    assert por_sessao["s-ger"]["title"] == "Gerente"
    assert por_sessao["s-ger"]["harness"] == "codex"
    assert por_sessao["s-ger"]["status"] == "active"
    assert por_sessao["s-ger"]["project"]["slug"] == "lea"
    # Só o implementador roda em worktree, e a tela mostra qual.
    assert por_sessao["s-imp"]["worktree"] == "/tmp/wt/s-imp"
    assert por_sessao["s-ger"]["worktree"] is None


async def test_sessao_de_fora_nao_entra_na_frota(api: dict) -> None:
    """A frota é reconhecida pela marca no prompt, não por estar ativa.

    Sem isso, abrir uma sessão qualquer no mesmo projeto apareceria na tela como
    um quarto papel da frota -- e `fleet down` encerraria o trabalho de quem
    está no terminal.
    """
    await _semear(api["conn"])

    r = await api["client"].get("/api/fleet", headers=api["headers"])
    assert "s-minha" not in {m["session_id"] for m in r.json()["members"]}


async def test_papel_irreconhecivel_aparece_sem_virar_outro(api: dict) -> None:
    """Título que não casa com papel nenhum vem com `role` nulo, e não chutado.

    A sessão existe e carrega a marca; esconder seria mentir sobre o que está
    rodando, e adivinhar o papel seria pior.
    """
    await _semear(api["conn"])

    r = await api["client"].get("/api/fleet", headers=api["headers"])
    estranha = next(m for m in r.json()["members"] if m["session_id"] == "s-estranha")
    assert estranha["role"] is None
    assert estranha["title"] == "Faxineiro"


async def test_por_padrao_so_as_vivas_e_active_responde_sozinho(api: dict) -> None:
    """Listar as encerradas junto faria o estado crescer para sempre.

    E `active` existe para a tela não ter de deduzir "frota no ar" de uma lista
    vazia, que também é o resultado de uma leitura que falhou.
    """
    await _semear(api["conn"])
    client, headers = api["client"], api["headers"]

    vivas = (await client.get("/api/fleet", headers=headers)).json()
    assert "s-pub" not in {m["session_id"] for m in vivas["members"]}

    todas = (await client.get("/api/fleet?active=false", headers=headers)).json()
    assert "s-pub" in {m["session_id"] for m in todas["members"]}
    assert todas["members"][0]["status"] in {"active", "ended"}

    # Frota baixada: a rota responde, e responde que não está no ar.
    await api["conn"].execute("UPDATE sessions SET status = 'ended'")
    await api["conn"].commit()
    baixada = (await client.get("/api/fleet", headers=headers)).json()
    assert baixada == {"active": False, "members": []}


async def test_pedir_o_historico_nao_acende_a_frota(api: dict) -> None:
    """`active` fala das sessões vivas, nunca do tamanho da lista pedida.

    Pego no primeiro curl contra o daemon de verdade: `?active=false` devolvia
    `"active": true` com vinte e uma sessões **encerradas** dentro. No painel
    isso é semáforo verde com a frota baixada -- exatamente o tipo de valor
    plausível que o contrato proíbe.
    """
    await _semear(api["conn"])
    await api["conn"].execute("UPDATE sessions SET status = 'ended'")
    await api["conn"].commit()

    corpo = (await api["client"].get("/api/fleet?active=false", headers=api["headers"])).json()
    assert corpo["members"], "o histórico tem de vir mesmo com a frota baixada"
    assert corpo["active"] is False


async def test_sem_token_o_estado_da_frota_nao_sai(api: dict) -> None:
    """O prompt de abertura inteiro passa por aqui, inclusive o do publicador."""
    await _semear(api["conn"])
    client = api["client"]

    assert (await client.get("/api/fleet")).status_code == 401
    assert (await client.get("/api/fleet", headers={"X-Lea-Token": "errado"})).status_code == 401


async def test_cli_e_rota_leem_o_mesmo_estado(api: dict, monkeypatch) -> None:
    """A regra que importa: uma leitura só, usada pelos dois.

    O comando fala com o daemon por HTTP e a rota tem a conexão na mão -- o que
    não pode divergir é o que conta como frota. Este teste alimenta os dois com
    as mesmas linhas e exige resposta idêntica, com os casos de borda incluídos
    (sessão de fora, encerrada, papel irreconhecível).
    """
    from lea import cli

    await _semear(api["conn"])
    monkeypatch.setattr(cli, "_api_call", lambda *a, **k: {"sessions": LINHAS})

    do_cli = [member.as_dict() for member in cli._fleet_sessions()]
    da_rota = (await api["client"].get("/api/fleet", headers=api["headers"])).json()["members"]

    ordenar = lambda itens: sorted(itens, key=lambda m: m["session_id"])  # noqa: E731
    assert ordenar(do_cli) == ordenar(da_rota)

    # E o histórico também: `active=false` é o mesmo `only_active=False`.
    do_cli = [member.as_dict() for member in cli._fleet_sessions(only_active=False)]
    da_rota = (
        await api["client"].get("/api/fleet?active=false", headers=api["headers"])
    ).json()["members"]
    assert ordenar(do_cli) == ordenar(da_rota)


def test_a_tabela_do_comando_sai_da_funcao_compartilhada(monkeypatch, capsys) -> None:
    """`fleet status` continua imprimindo o que imprimia, pela leitura nova.

    A extração não vale se o comando passar a mostrar outra coisa: a tabela é o
    que a pessoa lê no terminal, e era dela que a rota precisava ser cópia.
    """
    from lea import cli

    monkeypatch.setattr(cli, "_api_call", lambda *a, **k: {"sessions": LINHAS})
    cli.fleet_status()
    saida = capsys.readouterr().out

    assert "Gerente" in saida and "Implementador" in saida
    assert "Faxineiro" in saida
    # Encerrada e de fora não entram na tabela.
    assert "Publicador" not in saida
    assert "s-minha" not in saida
    # O projeto sai como rótulo, e não como o dicionário cru.
    assert "lea" in saida and "'slug'" not in saida


def test_sem_frota_o_comando_diz_em_vez_de_imprimir_tabela_vazia(monkeypatch, capsys) -> None:
    from lea import cli

    monkeypatch.setattr(cli, "_api_call", lambda *a, **k: {"sessions": []})
    cli.fleet_status()
    assert "Nenhuma sessão da frota ativa" in capsys.readouterr().out


def test_a_leitura_da_frota_nao_mora_mais_no_comando() -> None:
    """Nem a marca, nem o título: `fleet.members` é quem sabe disso.

    É o que impede a próxima mudança de regra -- um quarto papel, outro estado
    que conta como vivo -- de ser aplicada em um lugar só.
    """
    import inspect

    from lea import cli

    for funcao in (cli._fleet_sessions, cli.fleet_status, cli.fleet_down):
        fonte = inspect.getsource(funcao)
        assert "fleet.TAG" not in fonte, funcao.__name__
        assert "is_fleet_session" not in fonte, funcao.__name__
        assert "status\") == \"active\"" not in fonte, funcao.__name__
    assert "fleet.members" in inspect.getsource(cli._fleet_sessions)
