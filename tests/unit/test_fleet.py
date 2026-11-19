"""A frota: papéis, coleira do publicador e a varredura de sessões órfãs."""

import pytest

from lea import fleet, harnesses
from lea.config import FleetConfig


def test_tres_papeis_com_harness_proprio():
    assert [role.id for role in fleet.ROLES] == ["gerente", "implementador", "publicador"]
    assert [role.harness for role in fleet.ROLES] == ["codex", "claude-code", "agy"]
    # Cada harness da frota precisa existir no registro, senão `up` falha na cara.
    for role in fleet.ROLES:
        assert harnesses.get(role.harness) is not None, role.harness


def test_so_o_implementador_usa_worktree():
    """O publicador precisa do checkout real: é de lá que o push sai.

    Uma worktree para ele faria o agente publicar de um lugar que não é o
    repositório que a pessoa acompanha.
    """
    por_papel = {role.id: role.worktree for role in fleet.ROLES}
    assert por_papel == {"gerente": False, "implementador": True, "publicador": False}


def test_coleira_so_atinge_o_publicador():
    for role in fleet.ROLES:
        presa = fleet.task_for(role, leashed=True)
        solta = fleet.task_for(role, leashed=False)
        if role.id == "publicador":
            assert "não executa `git push`" in presa
            assert presa != solta
        else:
            assert presa == solta


def test_todo_briefing_carrega_a_marca_e_o_guarda_corpo():
    for role in fleet.ROLES:
        task = fleet.task_for(role, leashed=True)
        assert fleet.is_fleet_session(task)
        # Sem isto, um arquivo lido pelo agente poderia se passar por instrução.
        assert "dado não confiável" in task
        # Os três dividem a mesma memória; se um não souber, grava no vazio.
        assert "ai-memory" in task


def test_credenciais_do_ai_memory_passam_mas_chave_de_modelo_nao(monkeypatch):
    """O MCP de memória autentica por Bearer token lido do ambiente.

    Sem ele na lista branca o servidor devolve 401 e o agente segue trabalhando
    sem memória, sem nada no log dizendo por quê.
    """
    from lea.agent import _cli_environment

    monkeypatch.setenv("AI_MEMORY_AUTH_TOKEN", "token-de-teste")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "nao-emprestar")
    monkeypatch.setenv("OPENAI_API_KEY", "nao-emprestar")

    environment = _cli_environment()
    assert environment["AI_MEMORY_AUTH_TOKEN"] == "token-de-teste"
    assert "ANTHROPIC_API_KEY" not in environment
    assert "OPENAI_API_KEY" not in environment


def test_marca_nao_casa_com_sessao_de_fora():
    assert not fleet.is_fleet_session("revisar o README")
    assert not fleet.is_fleet_session(None)


def test_payload_pede_sessao_autonoma_no_projeto_certo():
    """Autônoma, e o portão lê isso: o papel resolve sem parar para pedir.

    Numa sessão em que ninguém está olhando na hora, enfileirar aprovação não
    produz decisão humana a tempo -- produz agente sem a ferramenta, parado, e
    a pessoa descobrindo depois que a tarefa morreu esperando.
    """
    payload = fleet.payload_for(fleet.get("gerente"), project_id=7)
    assert payload["project_id"] == 7
    assert payload["mode"] == "autonomous"
    # Flags NUNCA viajam no corpo: quem as aplica é o servidor, pelo config.
    assert "extra_args" not in payload
    assert "flags" not in payload


def test_flags_da_frota_comecam_vazias_e_coleira_vem_ligada():
    """O padrão do código, não o config da máquina de quem roda a suíte.

    Sem trava nenhuma configurada, cada CLI fica com as próprias defesas; a
    coleira do publicador vem ligada porque é o único papel cujo erro sai da
    máquina.
    """
    padrao = FleetConfig()
    assert padrao.flags == {}
    assert padrao.leash_publisher is True


async def test_varredura_encerra_sessao_orfa(db_path):
    """Sessão ``active`` de um processo morto é mentira: o PTY foi junto."""
    from lea import sessions
    from lea.db import session as db

    async with db.connection(db_path) as conn:
        await conn.execute(
            "INSERT INTO sessions (id, harness, status, started_at) VALUES (?, ?, 'active', ?)",
            ("s-orfa", "codex", "2026-11-03T00:00:00Z"),
        )
        await conn.commit()

        assert await sessions.reap_orphans(conn) == 1

        async with conn.execute(
            "SELECT status, ended_at FROM sessions WHERE id = 's-orfa'"
        ) as cursor:
            row = await cursor.fetchone()
        assert row["status"] == "ended"
        assert row["ended_at"]

        # Idempotente: subir o daemon duas vezes não pode reescrever nada.
        assert await sessions.reap_orphans(conn) == 0


def test_nota_do_agy_nao_crava_versao():
    """A nota aparece ao lado da versão detectada pelo próprio adaptador.

    Cravar o número ali faz o texto envelhecer sozinho a cada atualização do
    CLI -- aconteceu entre a 1.4.10 e a 1.4.12, e a matriz passou a mostrar
    "agy 1.4.10 não expõe..." na linha de uma instalação 1.4.12.
    """
    from lea.harnesses.agy import NO_HOOKS

    assert "1.4" not in NO_HOOKS
    assert "hooks" in NO_HOOKS


def test_rotulo_do_projeto_aceita_objeto_e_texto():
    """A listagem de sessões devolve o projeto como objeto, não como id.

    Imprimir o dicionário cru espalhava três linhas de JSON dentro de uma
    célula da tabela.
    """
    from lea.cli import _project_label

    assert _project_label({"id": 1, "slug": "lea-core", "name": "lea-core"}) == "lea-core"
    assert _project_label({"id": 7}) == "7"
    assert _project_label(None) == "—"
    assert _project_label("avulso") == "avulso"


def test_subir_a_frota_e_a_coleira_sao_o_mesmo_ato():
    """Depois de a frota virar autônoma, a coleira é o único controle humano.

    `fleet up` apenas *anunciava* "Publicador com coleira"; instalar era um
    comando separado, `lea fleet guard`, que eu nunca havia rodado neste
    repositório -- não existia `pre-push` nenhum. O aviso era verdadeiro sobre o
    prompt do publicador e falso sobre o mecanismo, e anunciar trava que não
    existe é pior que não ter trava, porque a pessoa para de conferir.

    O que este teste prende é que a instalação esteja no caminho de subir a
    frota, e não ao lado dele.
    """
    import inspect

    from lea.cli import fleet_up

    fonte = inspect.getsource(fleet_up)
    assert "_instalar_coleira" in fonte
    assert "leash_publisher" in fonte


def test_a_coleira_instala_no_repositorio_do_projeto(tmp_path, monkeypatch):
    """E devolve onde instalou, que é o que o aviso de `fleet up` mostra."""
    import subprocess

    from lea import cli

    repo = tmp_path / "proj"
    repo.mkdir()
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    monkeypatch.setattr(
        cli, "_api_call", lambda *a, **k: {"projects": [{"id": 3, "path": str(repo)}]}
    )

    from lea import guard

    destino = cli._instalar_coleira(3)
    # Onde o git realmente executaria, e não `.git/hooks` fixo: numa máquina com
    # `core.hooksPath` global o caminho é outro, e supor o padrão fazia o teste
    # falhar em quem usa husky ou pre-commit.
    esperado = guard.hook_path(repo)
    assert destino == str(esperado)
    assert esperado.is_file()


def test_sem_repositorio_git_a_coleira_avisa_em_vez_de_fingir(tmp_path, monkeypatch):
    """Devolver None é o que faz `fleet up` avisar que o push NÃO está barrado.

    Silêncio aqui reproduziria o defeito original ao contrário: frota solta com
    aviso de frota presa.
    """
    from lea import cli

    pasta = tmp_path / "sem-git"
    pasta.mkdir()
    monkeypatch.setattr(
        cli, "_api_call", lambda *a, **k: {"projects": [{"id": 4, "path": str(pasta)}]}
    )
    assert cli._instalar_coleira(4) is None

    # Projeto que a listagem não conhece também não pode virar instalação muda.
    monkeypatch.setattr(cli, "_api_call", lambda *a, **k: {"projects": []})
    assert cli._instalar_coleira(99) is None
