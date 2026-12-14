"""Adaptadores de harness.

O foco destes testes é o que a especificação chama de risco principal:
**nunca sobrescrever a configuração do usuário**. Os casos usam fixtures com
o formato real, capturado de instalações reais (Claude Code 2.1.278 e
codex-cli 0.164.0) -- inclusive com hooks de *outra* ferramenta já presentes,
que foi o que havia na máquina onde isto foi escrito.

Nenhum teste toca o ``~/.claude`` ou o ``~/.codex`` de verdade: todos apontam
``home`` para um diretório temporário.
"""

from __future__ import annotations

import json
import tomllib
from pathlib import Path

import pytest

from lea.harnesses import hooks_file
from lea.harnesses.base import LEA_HOOK_EVENTS, Health
from lea.harnesses.claude_code import ClaudeCode
from lea.harnesses.codex import TRUST_EVENT_NAMES, Codex

HOOK_CMD = "/opt/lea/bin/lea hook"

#: Config de outra ferramenta, no formato exato que foi encontrado em uso.
OUTRA_FERRAMENTA = {
    "matcher": "",
    "hooks": [
        {
            "type": "command",
            "command": "/home/user/.local/lib/ai-memory/ai-memory hook --event post-tool-use",
        }
    ],
}


@pytest.fixture
def claude_home(tmp_path: Path) -> Path:
    home = tmp_path / "claude"
    home.mkdir()
    (home / "settings.json").write_text(
        json.dumps(
            {
                "model": "sonnet",
                "statusLine": {"type": "command", "command": "meu-statusline"},
                "hooks": {"PostToolUse": [OUTRA_FERRAMENTA]},
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return home


@pytest.fixture
def codex_home(tmp_path: Path) -> Path:
    home = tmp_path / "codex"
    home.mkdir()
    (home / "hooks.json").write_text(
        json.dumps({"hooks": {"SessionStart": [OUTRA_FERRAMENTA]}}, indent=2), encoding="utf-8"
    )
    (home / "config.toml").write_text(
        'model = "gpt-6"\n\n[projects."/home/user/x"]\ntrust_level = "trusted"\n',
        encoding="utf-8",
    )
    return home


# ── merge de hooks ───────────────────────────────────────────────────────


def test_upsert_preserva_entrada_de_outra_ferramenta() -> None:
    hooks_map = {"PostToolUse": [dict(OUTRA_FERRAMENTA)]}
    hooks_file.upsert(hooks_map, "PostToolUse", f"{HOOK_CMD} PostToolUse", "/opt/lea/bin/lea")

    comandos = [e["command"] for g in hooks_map["PostToolUse"] for e in g["hooks"]]
    assert any("ai-memory" in c for c in comandos), "a entrada alheia sumiu"
    assert any("lea hook" in c for c in comandos)


def test_upsert_e_idempotente() -> None:
    hooks_map: dict = {}
    comando = f"{HOOK_CMD} Stop"
    assert hooks_file.upsert(hooks_map, "Stop", comando, "/opt/lea/bin/lea") is True
    assert hooks_file.upsert(hooks_map, "Stop", comando, "/opt/lea/bin/lea") is False
    assert len(hooks_map["Stop"]) == 1


def test_upsert_atualiza_entrada_nossa_desatualizada() -> None:
    """Instalação antiga apontando para outro caminho é corrigida, não duplicada."""
    hooks_map = {
        "Stop": [
            {"matcher": "", "hooks": [{"type": "command", "command": "/antigo/lea hook Stop"}]}
        ]
    }
    hooks_file.upsert(hooks_map, "Stop", "/antigo/lea hook Stop --novo", "/antigo/lea")
    comandos = [e["command"] for g in hooks_map["Stop"] for e in g["hooks"]]
    assert comandos == ["/antigo/lea hook Stop --novo"]


def test_remove_tira_so_as_nossas() -> None:
    hooks_map = {"PostToolUse": [dict(OUTRA_FERRAMENTA)]}
    hooks_file.upsert(hooks_map, "PostToolUse", f"{HOOK_CMD} PostToolUse", "/opt/lea/bin/lea")

    assert hooks_file.remove_ours(hooks_map, "/opt/lea/bin/lea") == 1
    restantes = [e["command"] for g in hooks_map["PostToolUse"] for e in g["hooks"]]
    assert restantes == [OUTRA_FERRAMENTA["hooks"][0]["command"]]


def test_json_quebrado_levanta_em_vez_de_virar_dicionario_vazio(tmp_path: Path) -> None:
    """Seguir com {} faria o merge apagar a config por um erro de digitação."""
    ruim = tmp_path / "settings.json"
    ruim.write_text('{"hooks": {', encoding="utf-8")
    with pytest.raises(json.JSONDecodeError):
        hooks_file.read_json(ruim)


def test_write_json_preserva_permissao(tmp_path: Path) -> None:
    alvo = tmp_path / "settings.json"
    alvo.write_text("{}", encoding="utf-8")
    alvo.chmod(0o600)
    hooks_file.write_json(alvo, {"a": 1})
    assert alvo.stat().st_mode & 0o777 == 0o600


def test_backup_nao_sobrescreve_o_anterior(tmp_path: Path) -> None:
    alvo = tmp_path / "settings.json"
    alvo.write_text("v1", encoding="utf-8")
    primeiro = hooks_file.backup(alvo)
    alvo.write_text("v2", encoding="utf-8")
    segundo = hooks_file.backup(alvo)

    assert primeiro and segundo
    # Mesmo criados no mesmo segundo, os dois arquivos precisam existir.
    assert primeiro.exists() and segundo.exists()


def test_backup_de_arquivo_inexistente_e_none(tmp_path: Path) -> None:
    assert hooks_file.backup(tmp_path / "nao-existe.json") is None


# ── Claude Code ──────────────────────────────────────────────────────────


def test_claude_instala_hooks_sem_perder_config(claude_home: Path) -> None:
    from lea.harnesses.base import InstallReport

    report = InstallReport(harness="claude-code")
    ClaudeCode(home=claude_home)._install_hooks(HOOK_CMD, report)

    settings = json.loads((claude_home / "settings.json").read_text())

    # O que era do usuário continua lá.
    assert settings["model"] == "sonnet"
    assert settings["statusLine"]["command"] == "meu-statusline"
    comandos = [
        e["command"] for g in settings["hooks"]["PostToolUse"] for e in g["hooks"]
    ]
    assert any("ai-memory" in c for c in comandos)

    # E os nossos entraram, um por evento.
    for event in LEA_HOOK_EVENTS:
        presentes = [
            e["command"] for g in settings["hooks"][event] for e in g["hooks"]
        ]
        assert f"{HOOK_CMD} {event}" in presentes

    assert report.backups, "instalar sem backup é inaceitável"
    assert not report.problems


def test_claude_instalar_duas_vezes_nao_duplica(claude_home: Path) -> None:
    from lea.harnesses.base import InstallReport

    adaptador = ClaudeCode(home=claude_home)
    for _ in range(2):
        adaptador._install_hooks(HOOK_CMD, InstallReport(harness="claude-code"))

    settings = json.loads((claude_home / "settings.json").read_text())
    entradas = [
        e["command"] for g in settings["hooks"]["Stop"] for e in g["hooks"]
    ]
    assert entradas.count(f"{HOOK_CMD} Stop") == 1


def test_claude_settings_quebrado_nao_e_sobrescrito(tmp_path: Path) -> None:
    from lea.harnesses.base import InstallReport

    home = tmp_path / "claude"
    home.mkdir()
    original = '{"model": "sonnet", "hooks": {'
    (home / "settings.json").write_text(original, encoding="utf-8")

    report = InstallReport(harness="claude-code")
    ClaudeCode(home=home)._install_hooks(HOOK_CMD, report)

    assert report.problems, "deveria relatar o problema"
    assert (home / "settings.json").read_text() == original, "o arquivo foi alterado"


def test_claude_saude_sem_hooks_e_missing(tmp_path: Path) -> None:
    from lea.harnesses.base import HarnessStatus

    home = tmp_path / "claude"
    home.mkdir()
    (home / "settings.json").write_text("{}", encoding="utf-8")

    state = HarnessStatus(id="claude-code", code="CC", name="Claude Code", installed=True)
    assert ClaudeCode(home=home)._hooks_health(HOOK_CMD, state) is Health.MISSING


def test_claude_saude_parcial_e_error(claude_home: Path) -> None:
    """Metade instalada é ◐, não ●: o usuário precisa ver que falta algo."""
    from lea.harnesses.base import HarnessStatus

    settings = json.loads((claude_home / "settings.json").read_text())
    settings["hooks"]["Stop"] = [
        {"matcher": "", "hooks": [{"type": "command", "command": f"{HOOK_CMD} Stop"}]}
    ]
    (claude_home / "settings.json").write_text(json.dumps(settings), encoding="utf-8")

    state = HarnessStatus(id="claude-code", code="CC", name="Claude Code", installed=True)
    assert ClaudeCode(home=claude_home)._hooks_health(HOOK_CMD, state) is Health.ERROR
    assert state.notes


def test_claude_saude_completa_e_ok(claude_home: Path) -> None:
    from lea.harnesses.base import HarnessStatus, InstallReport

    adaptador = ClaudeCode(home=claude_home)
    adaptador._install_hooks(HOOK_CMD, InstallReport(harness="claude-code"))

    state = HarnessStatus(id="claude-code", code="CC", name="Claude Code", installed=True)
    assert adaptador._hooks_health(HOOK_CMD, state) is Health.OK


# ── Codex ────────────────────────────────────────────────────────────────


def test_codex_instala_hooks_preservando_os_alheios(codex_home: Path) -> None:
    from lea.harnesses.base import InstallReport

    report = InstallReport(harness="codex")
    Codex(home=codex_home)._install_hooks(HOOK_CMD, report)

    document = json.loads((codex_home / "hooks.json").read_text())
    comandos = [e["command"] for g in document["hooks"]["SessionStart"] for e in g["hooks"]]
    assert any("ai-memory" in c for c in comandos)
    assert f"{HOOK_CMD} SessionStart" in comandos


def test_codex_avisa_que_precisa_de_confianca(codex_home: Path) -> None:
    """O Codex não roda hook novo até o usuário confiar nele."""
    from lea.harnesses.base import InstallReport

    report = InstallReport(harness="codex")
    Codex(home=codex_home)._install_hooks(HOOK_CMD, report)

    assert report.manual_steps, "instalar sem avisar deixaria o usuário achando que funciona"
    aviso = report.manual_steps[0]
    assert "confiar" in aviso.lower()
    assert "dangerously" in aviso.lower(), "precisa desaconselhar explicitamente o bypass"


def test_codex_hook_sem_confianca_e_error(codex_home: Path) -> None:
    from lea.harnesses.base import HarnessStatus, InstallReport

    adaptador = Codex(home=codex_home)
    adaptador._install_hooks(HOOK_CMD, InstallReport(harness="codex"))

    state = HarnessStatus(id="codex", code="CX", name="Codex CLI", installed=True)
    assert adaptador._hooks_health(HOOK_CMD, state) is Health.ERROR
    assert any("confiança" in n for n in state.notes)


def test_codex_hook_confiado_e_ok(codex_home: Path) -> None:
    from lea.harnesses.base import HarnessStatus, InstallReport

    adaptador = Codex(home=codex_home)
    adaptador._install_hooks(HOOK_CMD, InstallReport(harness="codex"))

    # Simula a confiança que o Codex grava depois que o usuário aceita.
    hooks_path = adaptador.hooks_file_path
    linhas = ["[hooks.state]"]
    # Derivado de LEA_HOOK_EVENTS: cravar a lista aqui fazia o teste quebrar
    # toda vez que um evento novo entrava, sem nada estar errado.
    for snake in (TRUST_EVENT_NAMES[event] for event in LEA_HOOK_EVENTS):
        linhas.append(f'[hooks.state."{hooks_path}:{snake}:0:0"]')
        linhas.append('trusted_hash = "sha256:abc"')
    (codex_home / "config.toml").write_text("\n".join(linhas) + "\n", encoding="utf-8")

    state = HarnessStatus(id="codex", code="CX", name="Codex CLI", installed=True)
    assert adaptador._hooks_health(HOOK_CMD, state) is Health.OK


def test_codex_config_toml_quebrado_nao_derruba_a_saude(codex_home: Path) -> None:
    (codex_home / "config.toml").write_text("isto [ nao e toml", encoding="utf-8")
    assert Codex(home=codex_home)._read_config() == {}
    assert Codex(home=codex_home)._mcp_in_config() is False


def test_fixture_do_codex_reflete_o_formato_real(codex_home: Path) -> None:
    """Guarda-costas: se o formato mudar, o teste conta o porquê."""
    config = tomllib.loads((codex_home / "config.toml").read_text())
    assert "projects" in config, "config.toml do Codex usa [projects.\"<path>\"]"


def test_todo_evento_tem_nome_de_confianca_no_codex() -> None:
    """O Codex guarda a confiança por `<hooks.json>:<evento_snake>:i:j`.

    Sem entrada no mapa o código caía em `event.lower()`, que produz
    "pretooluse" onde o Codex escreve "pre_tool_use" -- a chave nunca casaria e
    o hook ficaria eternamente "aguardando confiança", sem nada apontar o
    porquê. Formato conferido contra uma instalação real em 2026-11-08.
    """
    faltando = [event for event in LEA_HOOK_EVENTS if event not in TRUST_EVENT_NAMES]
    assert not faltando, f"sem nome de confiança: {faltando}"


# ── onde o harness mora ──────────────────────────────────────────────────────
#
# Rodando como serviço do systemd, o daemon não herda o PATH do shell de login:
# o `systemd --user` recebe o PATH do PAM, que não tem o diretório do `nvm`
# (quem escreve isso é o `.bashrc`, lido só por shell interativo). Na máquina
# onde isto foi escrito, `GET /api/harnesses` respondia `installed: false,
# hooks: missing, mcp: missing` para Claude Code e Codex **instalados e
# funcionando** -- e a tela CANAIS mostrava os dois como ausentes. Quem iniciava
# o daemon mudava a resposta do LEA sobre o que existe na máquina.


def _executavel(caminho: Path) -> Path:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_text("#!/bin/sh\nexit 0\n")
    caminho.chmod(0o755)
    return caminho


def test_acha_no_path_quando_esta_no_path(tmp_path: Path, monkeypatch) -> None:
    """Controle: sem isto, os testes abaixo passariam com a busca quebrada."""
    from lea.harnesses.base import find_binary

    alvo = _executavel(tmp_path / "path" / "claude")
    monkeypatch.setenv("PATH", str(alvo.parent))
    monkeypatch.setenv("HOME", str(tmp_path / "home-vazia"))
    assert find_binary("claude") == str(alvo)


def test_acha_no_nvm_com_o_path_do_systemd(tmp_path: Path, monkeypatch) -> None:
    """O caso real: PATH sem o nvm, binário instalado no nvm."""
    from lea.harnesses.base import find_binary

    alvo = _executavel(tmp_path / ".nvm" / "versions" / "node" / "v24.15.0" / "bin" / "claude")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert find_binary("claude") == str(alvo)


def _vazio(tmp_path: Path) -> Path:
    vazio = tmp_path / "path-vazio"
    vazio.mkdir(exist_ok=True)
    return vazio


def test_o_path_vence_a_busca_extra(tmp_path: Path, monkeypatch) -> None:
    """A busca extra conserta o daemon sem shell; ela não escolhe por ninguém.

    Com duas instalações, quem manda é a que o usuário pôs no PATH.
    """
    from lea.harnesses.base import find_binary

    doPath = _executavel(tmp_path / "path" / "claude")
    _executavel(tmp_path / ".local" / "bin" / "claude")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(doPath.parent))
    assert find_binary("claude") == str(doPath)


def test_entre_versoes_do_node_vale_a_mais_nova(tmp_path: Path, monkeypatch) -> None:
    """Ordem alfabética põe `v9` na frente de `v24`.

    Sem chave numérica o LEA relataria a versão de um Node velho que o usuário
    nem usa mais -- e lançaria a sessão com ela.
    """
    from lea.harnesses.base import find_binary

    _executavel(tmp_path / ".nvm" / "versions" / "node" / "v9.1.0" / "bin" / "codex")
    nova = _executavel(tmp_path / ".nvm" / "versions" / "node" / "v24.15.0" / "bin" / "codex")
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert find_binary("codex") == str(nova)


def test_arquivo_sem_permissao_de_execucao_nao_conta(tmp_path: Path, monkeypatch) -> None:
    """Existir não é poder rodar: o `exec` falharia depois, longe daqui."""
    from lea.harnesses.base import find_binary

    quebrado = tmp_path / ".local" / "bin" / "claude"
    quebrado.parent.mkdir(parents=True)
    quebrado.write_text("#!/bin/sh\n")
    quebrado.chmod(0o644)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert find_binary("claude") is None


def test_diretorio_com_o_nome_do_binario_nao_conta(tmp_path: Path, monkeypatch) -> None:
    from lea.harnesses.base import find_binary

    (tmp_path / ".local" / "bin" / "claude").mkdir(parents=True)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert find_binary("claude") is None


def test_o_que_nao_esta_em_lugar_nenhum_continua_none(tmp_path: Path, monkeypatch) -> None:
    from lea.harnesses.base import find_binary

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert find_binary("harness-que-nao-existe") is None


@pytest.mark.parametrize("harness_id", ["claude-code", "codex", "agy"])
def test_detectar_e_executar_nao_podem_discordar(
    harness_id: str, tmp_path: Path, monkeypatch
) -> None:
    """O defeito irmão: a detecção procurava fora do PATH, o `exec` não.

    `launch_cmd` e a instalação do MCP passavam o nome puro para o `execvp`, que
    só olha o PATH. O daemon *via* o Claude Code na tela e mesmo assim falhava
    ao abrir a sessão -- com `FileNotFoundError` dentro de um `except` que vira
    "mcp add falhou".
    """
    from lea import harnesses

    harness = harnesses.get(harness_id)
    assert harness is not None
    alvo = _executavel(tmp_path / ".local" / "bin" / harness.binary_name)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))

    assert harness.binary_path() == str(alvo)
    assert harness.launch_cmd(task="tarefa")[0] == str(alvo)


def test_sem_achar_o_binario_o_comando_fica_com_o_nome_puro(
    tmp_path: Path, monkeypatch
) -> None:
    """Melhor "claude: not found" do `exec` do que um caminho inventado."""
    from lea.harnesses.claude_code import ClaudeCode as CC

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert CC().binary_path() == "claude"


def test_lea_binary_prefere_o_irmao_do_interpretador(tmp_path: Path, monkeypatch) -> None:
    """O marcador dos nossos hooks é o primeiro token deste comando.

    Rodando como serviço, o PATH não tem o `bin` do venv: o comando virava
    `<python> -m lea` e os hooks já instalados como `.../bin/lea` deixavam de
    ser reconhecidos como nossos. A saúde acusava hook "apontando para outro
    lugar" e a instalação reescrevia a config do usuário -- dependendo só de
    quem tinha iniciado o daemon.
    """
    from lea import harnesses

    venv = tmp_path / "venv" / "bin"
    _executavel(venv / "lea")
    monkeypatch.setattr("sys.executable", str(venv / "python"))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert harnesses.lea_binary() == str(venv / "lea")
    assert harnesses.hook_command().split()[0] == str(venv / "lea")


def test_sem_irmao_nem_path_o_lea_binary_cai_no_modulo(tmp_path: Path, monkeypatch) -> None:
    from lea import harnesses

    solitario = tmp_path / "solo" / "bin" / "python"
    solitario.parent.mkdir(parents=True)
    solitario.write_text("")
    monkeypatch.setattr("sys.executable", str(solitario))
    monkeypatch.setenv("PATH", str(_vazio(tmp_path)))
    assert harnesses.lea_binary().endswith(" -m lea")
