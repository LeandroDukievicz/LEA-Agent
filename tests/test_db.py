"""Migrações, PRAGMAs e o contrato do esquema."""

from __future__ import annotations

import asyncio
import contextlib
import threading
import time
from pathlib import Path

import aiosqlite
import pytest

from lea.db import schema
from lea.db import session as db


async def test_migra_ate_a_versao_mais_recente(db_path: Path) -> None:
    async with db.connection(db_path) as conn:
        assert await db.current_version(conn) == schema.LATEST_VERSION


async def test_migrar_e_idempotente(db_path: Path) -> None:
    async with db.connection(db_path) as conn:
        primeira = await db.migrate(conn)
    async with db.connection(db_path) as conn:
        assert await db.migrate(conn) == primeira


async def test_cria_todas_as_tabelas(db_path: Path) -> None:
    esperadas = {
        "projects", "pages", "pages_fts", "page_links", "page_access",
        "sessions", "events", "handoffs",
        "skills", "skill_versions", "skill_runs",
        "cron_jobs", "cron_runs", "channels", "costs",
    }
    async with db.connection(db_path) as conn:
        async with conn.execute(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view')"
        ) as cursor:
            existentes = {row[0] for row in await cursor.fetchall()}
    assert esperadas <= existentes


async def test_pragmas_aplicados(db_path: Path) -> None:
    async with db.connection(db_path) as conn:
        async with conn.execute("PRAGMA journal_mode") as cursor:
            assert (await cursor.fetchone())[0].lower() == "wal"
        async with conn.execute("PRAGMA foreign_keys") as cursor:
            assert (await cursor.fetchone())[0] == 1


async def test_foreign_key_em_cascata(db_path: Path) -> None:
    """Apagar o projeto leva junto as páginas dele -- sem isso o índice fica
    com linhas órfãs que a busca continua devolvendo."""
    async with db.connection(db_path) as conn:
        await conn.execute(
            "INSERT INTO projects (slug, name, path, created_at) VALUES (?, ?, ?, ?)",
            ("lea-core", "LEA Core", "/tmp/lea-core", "2026-10-28T00:00:00+00:00"),
        )
        await conn.execute(
            "INSERT INTO pages (id, path, project_id, title, updated_at) "
            "VALUES (?, ?, 1, ?, ?)",
            ("0x7a3f19", "lea-core/decaimento.md", "Decaimento", "2026-10-28T00:00:00+00:00"),
        )
        await conn.commit()

        await conn.execute("DELETE FROM projects WHERE id = 1")
        await conn.commit()

        async with conn.execute("SELECT COUNT(*) FROM pages") as cursor:
            assert (await cursor.fetchone())[0] == 0


async def test_check_rejeita_tier_invalido(db_path: Path) -> None:
    async with db.connection(db_path) as conn:
        with pytest.raises(aiosqlite.IntegrityError):
            await conn.execute(
                "INSERT INTO pages (id, path, title, tier, updated_at) VALUES (?, ?, ?, ?, ?)",
                ("0x1", "a.md", "A", "morna", "2026-10-28T00:00:00+00:00"),
            )


async def test_busca_fts_ignora_acento(db_path: Path) -> None:
    """A interface e o conteúdo são em português: buscar "memoria" tem de
    achar "memória"."""
    async with db.connection(db_path) as conn:
        await conn.execute(
            "INSERT INTO pages_fts (title, body, tags, page_id) VALUES (?, ?, ?, ?)",
            ("Decaimento de memória", "A força da página cai com o tempo.", "memoria", "0x1"),
        )
        await conn.commit()
        async with conn.execute(
            "SELECT page_id FROM pages_fts WHERE pages_fts MATCH ?", ("memoria",)
        ) as cursor:
            assert [row[0] for row in await cursor.fetchall()] == ["0x1"]


async def test_recusa_banco_de_versao_futura(db_path: Path) -> None:
    """Um LEA antigo não pode escrever num banco criado por um mais novo."""
    # Conexão crua, sem passar por db.connection(), que criaria o diretório.
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = await aiosqlite.connect(db_path)
    await conn.execute(f"PRAGMA user_version = {schema.LATEST_VERSION + 5}")
    await conn.commit()
    with pytest.raises(RuntimeError, match="versão"):
        await db.migrate(conn)
    await conn.close()


async def test_integridade_limpa(db_path: Path) -> None:
    async with db.connection(db_path) as conn:
        assert await db.integrity_problems(conn) == []


def _conexoes_vivas() -> list[aiosqlite.Connection]:
    """As threads de conexão do aiosqlite que ainda existem no processo."""
    return [t for t in threading.enumerate() if isinstance(t, aiosqlite.Connection)]


async def _esperar_sumir(quantas: int, limite: float = 5.0) -> int:
    """A thread do aiosqlite sai no seu próprio laço, com folga de 0,1s."""
    fim = time.monotonic() + limite
    while time.monotonic() < fim:
        vivas = len(_conexoes_vivas())
        if vivas <= quantas:
            return vivas
        await asyncio.sleep(0.05)
    return len(_conexoes_vivas())


@pytest.fixture
async def sem_conexao_vazada():
    """Fecha o que o teste tiver vazado, para a suíte ainda poder terminar.

    Sem isto, um teste daqui que falhe por vazamento deixa a thread não-daemon
    viva e o pytest não fecha: a falha chega como "a suíte travou", que é
    exatamente o disfarce que já custou horas uma vez. Com a limpeza, a
    asserção falha alto **e** o processo termina -- que é o que se quer de um
    teste sobre vazamento.
    """
    antes = set(_conexoes_vivas())
    yield
    for conn in set(_conexoes_vivas()) - antes:
        with contextlib.suppress(Exception):
            await conn.close()


async def test_a_conexao_do_aiosqlite_nao_e_daemon() -> None:
    """A premissa do teste seguinte, escrita para não virar folclore.

    Se um dia o aiosqlite marcar a thread como daemon, o vazamento deixa de
    prender o processo e o teste seguinte passa a provar bem menos do que diz.
    """
    conn = await db.connect(Path(":memory:"))
    try:
        assert isinstance(conn, threading.Thread)
        assert conn.daemon is False
    finally:
        await conn.close()


async def test_migracao_que_falha_nao_deixa_conexao_viva(
    db_path: Path, monkeypatch: pytest.MonkeyPatch, sem_conexao_vazada: None
) -> None:
    """Migração que levanta tem que fechar a conexão antes de propagar.

    `aiosqlite.Connection` é uma `Thread` não-daemon: conexão vazada faz o
    interpretador esperar por ela para sempre. O sintoma não parecia defeito --
    `uv run pytest` simplesmente deixava de fechar. A suíte não falhava,
    pendurava, e um pytest que não termina parece um teste lento.

    Por isso o teste conta threads, e não exceções: o erro sempre foi
    propagado corretamente. O que faltava era o `close()`.
    """
    monkeypatch.setattr(
        schema, "MIGRATIONS", (*schema.MIGRATIONS, ("ISTO NÃO É SQL",)), raising=True
    )
    monkeypatch.setattr(schema, "LATEST_VERSION", len(schema.MIGRATIONS), raising=True)

    antes = len(_conexoes_vivas())
    with pytest.raises(aiosqlite.Error):
        conn = await db.connect(db_path)
        # Chegar aqui é o defeito de volta. Fechar antes de deixar o
        # `pytest.raises` falhar é o que impede este teste de pendurar a
        # suíte inteira em vez de reportar o problema.
        await conn.close()
    assert await _esperar_sumir(antes) == antes


async def test_pragma_que_falha_tambem_fecha(
    db_path: Path, monkeypatch: pytest.MonkeyPatch, sem_conexao_vazada: None
) -> None:
    """O mesmo buraco existia antes da migração, nos PRAGMAs.

    Vale testar separado porque é outro ponto de saída dentro do mesmo `try`:
    uma refatoração que movesse só o `migrate` para dentro dele deixaria este
    caminho vazando de novo, e nenhum outro teste reclamaria.
    """
    # Nome ou valor desconhecido o SQLite **ignora em silêncio** -- conferido:
    # `PRAGMA isto_nao_existe = 1` e `PRAGMA journal_mode = NAO_EXISTE` passam
    # sem erro. Só erro de sintaxe levanta. A primeira versão deste teste usava
    # um nome inventado, não levantava nada, e aí `db.connect` devolvia a
    # conexão viva que ninguém fechava: o teste vazou exatamente o que ele
    # existe para pegar, e a suíte inteira parou de fechar.
    monkeypatch.setattr(db, "_PRAGMAS", ("PRAGMA isto nao e sql",), raising=True)
    antes = len(_conexoes_vivas())
    with pytest.raises(aiosqlite.Error):
        conn = await db.connect(db_path)
        # Chegar aqui é o defeito de volta. Fechar antes de deixar o
        # `pytest.raises` falhar é o que impede este teste de pendurar a
        # suíte inteira em vez de reportar o problema.
        await conn.close()
    assert await _esperar_sumir(antes) == antes
