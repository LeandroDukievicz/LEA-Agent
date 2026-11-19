"""O contexto do SessionStart precisa ser o do PROJETO, não só o global.

O conserto anterior acertou a FORMA da entrega -- `additionalContext`, que o CLI
lê -- e deixou a seleção errada atrás dela. O `lea hook` manda o projeto como
`project`, que é o slug exportado em `LEA_PROJECT`; o servidor lia `project_id`.
Nenhum dos dois lados estava errado isolado, e o resultado era
`context_for(project_id=None)` em toda sessão de CLI: só páginas globais entravam
na seleção. O bug não produz erro, produz um bloco mais pobre -- e com o stdout
agora silencioso, não sobrava nem sintoma.
"""

from lea.db import session as db
from lea.server.app import _project_of_hook


async def _projeto(conn, slug: str = "meu-proj") -> int:
    await conn.execute(
        "INSERT INTO projects (slug, name, path, default_branch, created_at) "
        "VALUES (?, ?, ?, 'main', '2026-11-19T00:00:00Z')",
        (slug, slug, f"/tmp/{slug}"),
    )
    await conn.commit()
    async with conn.execute("SELECT id FROM projects WHERE slug = ?", (slug,)) as cur:
        return int((await cur.fetchone())["id"])


async def test_o_slug_que_o_hook_manda_vira_id(db_path):
    async with db.connection(db_path) as conn:
        pid = await _projeto(conn)
        assert await _project_of_hook(conn, {"project": "meu-proj"}) == pid


async def test_project_id_direto_continua_valendo(db_path):
    """Quem já mandava o id -- a API, os testes de aceite -- não muda."""
    async with db.connection(db_path) as conn:
        await _projeto(conn)
        assert await _project_of_hook(conn, {"project_id": 7}) == 7
        assert await _project_of_hook(conn, {"project_id": "7"}) == 7


async def test_slug_desconhecido_e_ausencia_dao_none(db_path):
    async with db.connection(db_path) as conn:
        assert await _project_of_hook(conn, {"project": "nao-existe"}) is None
        assert await _project_of_hook(conn, {}) is None
        assert await _project_of_hook(conn, {"project": "  "}) is None


def test_o_hook_prefere_o_contexto_que_o_launcher_exportou(monkeypatch):
    """`LEA_MEMORY_CONTEXT` tinha uma escrita e nenhuma leitura no repositório.

    É o bloco que o launcher calculou com o `project_id` de verdade, então ler
    dali conserta a pobreza da seleção e economiza uma ida ao daemon.
    """
    from lea.cli import _memory_context

    monkeypatch.setenv("LEA_MEMORY_CONTEXT", "BLOCO DO LAUNCHER")
    assert _memory_context({"context": "bloco do daemon"}) == "BLOCO DO LAUNCHER"

    monkeypatch.delenv("LEA_MEMORY_CONTEXT")
    assert _memory_context({"context": "bloco do daemon"}) == "bloco do daemon"

    monkeypatch.setenv("LEA_MEMORY_CONTEXT", "   ")
    assert _memory_context({"context": "bloco do daemon"}) == "bloco do daemon"
    assert _memory_context({}) == ""


def test_o_launcher_exporta_a_variavel_que_o_hook_le():
    """Contrato entre quem abre a sessão e quem a reconhece, como o ENV_SESSION.

    Escrito à mão nas duas pontas, divergiu uma vez e ninguém notou por meses.
    """
    import inspect

    from lea.cli import _memory_context
    from lea.sessions import launcher

    nome = "LEA_MEMORY_CONTEXT"
    assert nome in inspect.getsource(launcher)
    assert nome in inspect.getsource(_memory_context)
