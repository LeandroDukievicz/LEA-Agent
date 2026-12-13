"""O que `lea install` escreve no sistema, e o que ele se recusa a escrever.

O custo de errar aqui é alto e silencioso: unidade com `ExecStart` quebrado não
reclama na instalação, reclama no `journalctl` de quem reiniciou a máquina três
dias depois. Por isso quase todo teste deste arquivo olha para o **conteúdo**
do arquivo gerado, não para o fato de ele existir.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import pytest

from lea import paths, service


@pytest.fixture
def xdg(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """XDG apontando para um temporário.

    Sem isto um `pytest` escreveria `lea.service` no `~/.config` de quem roda a
    suíte -- e `systemctl --user daemon-reload` passaria a enxergá-lo.
    """
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "data"))
    return tmp_path


@pytest.fixture
def exec_ok(monkeypatch: pytest.MonkeyPatch) -> None:
    """Pula a validação do ExecStart, que roda um subprocesso.

    Ela tem teste próprio; nos outros casos só pagaria ~1s por teste.
    """
    monkeypatch.setattr(service, "exec_problem", lambda comando: None)


@pytest.fixture
def sem_systemd(monkeypatch: pytest.MonkeyPatch) -> None:
    """Máquina sem systemd de usuário: container, WSL, SSH sem lingering."""
    monkeypatch.setattr(service.shutil, "which", lambda nome: None)


# ── a unidade ────────────────────────────────────────────────────────────


def test_execstart_tem_caminho_absoluto(xdg: Path):
    """`ExecStart=lea daemon` falha com status=203/EXEC.

    O systemd não tem shell nem o PATH do seu login. Este é o erro que mais
    provavelmente voltaria numa refatoração do `executable()`.
    """
    linha = [l for l in service.unit_body().splitlines() if l.startswith("ExecStart=")]
    assert len(linha) == 1
    comando = linha[0].removeprefix("ExecStart=")
    primeiro = comando.split()[0].strip("'\"")
    assert primeiro.startswith("/"), comando
    assert Path(primeiro).exists(), primeiro
    assert comando.endswith(" daemon"), comando


def test_lea_home_vai_fixado_na_unidade(xdg: Path, monkeypatch: pytest.MonkeyPatch):
    """Perfil separado tem que chegar ao serviço.

    O gerenciador de usuário do systemd não herda o ambiente do shell: um
    `export LEA_HOME=...` no `.bashrc` não chega nele. Sem a linha
    `Environment=`, o serviço serviria `~/.lea` enquanto o CLI fala com outro
    diretório -- dois bancos, duas memórias, e nenhum erro à vista.
    """
    perfil = xdg / "perfil-de-teste"
    monkeypatch.setenv("LEA_HOME", str(perfil))
    corpo = service.unit_body()
    assert f"Environment=LEA_HOME={perfil}" in corpo
    # E o caminho é o mesmo que o resto do código resolve, não um reescrito aqui.
    assert str(paths.home()) == str(perfil)


def test_sem_lea_home_a_unidade_nao_amarra_caminho(xdg: Path, monkeypatch: pytest.MonkeyPatch):
    """No padrão, nada de `Environment=`: o serviço resolve `~/.lea` sozinho.

    Fixar o absoluto amarraria a unidade a um `$HOME` que pode mudar.
    """
    monkeypatch.delenv("LEA_HOME", raising=False)
    assert "Environment=LEA_HOME" not in service.unit_body()


def test_unidade_nao_promete_man_page(xdg: Path):
    """`Documentation=man:lea(1)` apontava para uma man page inexistente.

    Mesma invariante do painel, num arquivo de unidade: não inventar o que não
    existe só porque é o campo plausível de se preencher.
    """
    corpo = service.unit_body()
    assert "man:" not in corpo
    assert "Documentation=https://" in corpo


def test_timeout_de_parada_e_menor_que_o_padrao(xdg: Path):
    """SIGTERM foi medido em ~2s; o padrão do systemd espera 90s antes do KILL.

    Com o padrão, um `systemctl --user restart lea` parece travado.
    """
    assert "TimeoutStopSec=20" in service.unit_body()


# ── ExecStart que não funciona não é gravado ─────────────────────────────


def test_exec_problem_pega_interpretador_sem_o_pacote():
    """O fallback `python -m lea` com um interpretador que não tem o pacote.

    Nota honesta sobre o alcance deste teste: o python do sistema falha aqui
    porque não tem nem `typer` nem `lea` instalados, qualquer que seja o
    diretório. Ele **não** prova que a checagem roda a partir de `/` -- isso é
    o teste seguinte, e por mutação ficou provado que sem ele o `cwd="/"` podia
    ser removido sem nenhum teste reclamar.
    """
    problema = service.exec_problem("/usr/bin/python3 -m lea")
    assert problema is not None
    assert "lea" in problema


def test_exec_problem_roda_a_partir_da_raiz(tmp_path: Path):
    """A checagem tem que rodar de onde o serviço vai rodar: `/`.

    O caso real que isto protege: `python -m lea` que só importa o pacote
    porque o processo está dentro do checkout. Validar a partir do diretório do
    `lea install` aprovaria esse comando, e o serviço quebraria no boot com
    "No module named lea" -- com a instalação tendo dito "instalado".

    O teste usa um script que só sai com 0 quando o diretório de trabalho é `/`,
    para depender do diretório e de mais nada.
    """
    script = tmp_path / "so_na_raiz.py"
    script.write_text(
        "import os, sys\n"
        "sys.exit(0 if os.getcwd() == '/' else 1)\n",
        encoding="utf-8",
    )
    assert service.exec_problem(f"{sys.executable} {script}") is None


def test_exec_problem_pega_caminho_inexistente():
    assert service.exec_problem("/nao/existe/lea") is not None


def test_unidade_nao_e_gravada_com_exec_quebrado(
    xdg: Path, monkeypatch: pytest.MonkeyPatch
):
    """Unidade com ExecStart quebrado é pior que nenhuma: o comando diria
    "instalado" e o serviço nunca subiria."""
    monkeypatch.setattr(service, "exec_problem", lambda comando: "não roda")
    relatorios = service.install(with_service=True)
    unidade = [r for r in relatorios if r.path == service.unit_path()]
    assert len(unidade) == 1
    assert not unidade[0].ok
    assert not service.unit_path().exists()
    # Mas o menu e o ícone, que não dependem disso, foram instalados.
    assert service.desktop_path().is_file()
    assert service.icon_path().is_file()


# ── idempotência e propriedade dos arquivos ──────────────────────────────


def test_instalar_duas_vezes_nao_mexe_na_segunda(xdg: Path, exec_ok: None):
    primeiro = service.install(with_service=True)
    assert {r.action for r in primeiro} == {"instalado"}
    segundo = service.install(with_service=True)
    assert {r.action for r in segundo} == {"intacto"}


def test_reinstalar_depois_de_atualizar_reescreve(xdg: Path, exec_ok: None):
    """O caminho do executável muda quando o LEA é reinstalado em outro venv."""
    service.install(with_service=True)
    unidade = service.unit_path()
    unidade.write_text(
        unidade.read_text(encoding="utf-8").replace("ExecStart=", "ExecStart=/velho/"),
        encoding="utf-8",
    )
    relatorios = service.install(with_service=True)
    acoes = {r.path.name: r.action for r in relatorios}
    assert acoes[service.UNIT_NAME] == "atualizado"
    assert "/velho/" not in unidade.read_text(encoding="utf-8")


def test_nao_sobrescreve_unidade_de_outra_pessoa(xdg: Path, exec_ok: None):
    """`lea.service` escrito à mão é trabalho de alguém. Não é nosso."""
    alheia = service.unit_path()
    alheia.parent.mkdir(parents=True, exist_ok=True)
    alheia.write_text("[Service]\nExecStart=/meu/jeito\n", encoding="utf-8")

    relatorios = service.install(with_service=True)
    unidade = [r for r in relatorios if r.path == alheia][0]
    assert not unidade.ok
    assert alheia.read_text(encoding="utf-8") == "[Service]\nExecStart=/meu/jeito\n"


def test_remover_nao_apaga_unidade_de_outra_pessoa(xdg: Path, sem_systemd: None):
    alheia = service.unit_path()
    alheia.parent.mkdir(parents=True, exist_ok=True)
    alheia.write_text("[Service]\nExecStart=/meu/jeito\n", encoding="utf-8")

    relatorios = service.remove()
    assert alheia.is_file()
    nossa = [r for r in relatorios if r.path == alheia][0]
    assert nossa.action == "intacto"
    assert nossa.problem is not None


def test_remover_apaga_o_que_e_nosso(xdg: Path, exec_ok: None, sem_systemd: None):
    service.install(with_service=True)
    service.remove()
    assert not service.unit_path().exists()
    assert not service.desktop_path().exists()
    assert not service.icon_path().exists()


def test_remover_nao_toca_nos_dados(
    xdg: Path, exec_ok: None, sem_systemd: None, monkeypatch: pytest.MonkeyPatch
):
    """Desinstalar a integração não é apagar a memória de meses de trabalho."""
    casa = xdg / "dados"
    monkeypatch.setenv("LEA_HOME", str(casa))
    (casa / "wiki").mkdir(parents=True)
    (casa / "wiki" / "pagina.md").write_text("o que os agentes aprenderam", encoding="utf-8")

    service.install(with_service=True)
    service.remove()

    assert (casa / "wiki" / "pagina.md").read_text(encoding="utf-8") == (
        "o que os agentes aprenderam"
    )


# ── entrada de menu e ícone ──────────────────────────────────────────────


def test_menu_abre_pelo_comando_e_nao_pela_url_crua(xdg: Path):
    """`/app/` sem token renderiza a página inteira e não fala com o daemon.

    Uma entrada de menu apontando para a URL crua reproduziria, num clique, a
    falha que o `lea dashboard` existe para resolver: interface que não funciona
    e parece bem.
    """
    corpo = service.desktop_body()
    exec_linha = [l for l in corpo.splitlines() if l.startswith("Exec=")][0]
    assert exec_linha.endswith(" dashboard")
    assert "http://" not in corpo
    assert "Terminal=false" in corpo


def test_menu_passa_no_validador_do_freedesktop(xdg: Path, exec_ok: None):
    """O validador oficial, quando a máquina tem.

    Ele já pegou uma categoria principal duplicada que fazia a LEA aparecer
    duas vezes no menu.
    """
    if shutil.which("desktop-file-validate") is None:
        pytest.skip("desktop-file-validate não está instalado")
    service.install(with_service=False)
    resultado = subprocess.run(
        ["desktop-file-validate", str(service.desktop_path())],
        capture_output=True, text=True, timeout=30,
    )
    assert resultado.returncode == 0, resultado.stdout + resultado.stderr
    assert not resultado.stdout.strip(), resultado.stdout


def test_icone_e_svg_bem_formado(xdg: Path, exec_ok: None):
    service.install(with_service=False)
    bruto = service.icon_path().read_text(encoding="utf-8")
    raiz = ET.fromstring(bruto.replace(service.ICON_MARKER, ""))
    assert raiz.tag.endswith("svg")
    assert raiz.get("viewBox") == "0 0 64 64"


def test_icone_e_proprio_e_nao_o_retrato(xdg: Path):
    """O retrato em `app/assets/lea-retrato.png` tem 1191x1321 e 1,4 MB.

    Não é quadrado e vira borrão a 24px. Ícone é desenho, não foto.
    """
    assert "svg" in service.icon_path().name
    assert len(service.ICON_SVG.encode("utf-8")) < 4096


# ── máquina sem systemd ──────────────────────────────────────────────────


def test_sem_systemd_o_menu_ainda_e_instalado(xdg: Path, exec_ok: None, sem_systemd: None):
    """Container, WSL e SSH sem lingering não são erro de uso.

    Sem esta checagem o comando morreria com o stderr do systemd no rosto de
    quem só queria a entrada de menu.
    """
    assert service.systemd_problem() is not None
    relatorios = service.install(with_service=True)
    assert service.desktop_path().is_file()

    ligado = service.enable()
    assert not ligado.ok
    assert "systemctl" in (ligado.problem or "")


def test_estado_do_servico_sem_systemd_nao_mente(xdg: Path, sem_systemd: None):
    assert service.service_state() == "sem systemd de usuário"


def test_estado_do_servico_sem_unidade(xdg: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(service, "systemd_problem", lambda: None)
    assert service.service_state() == "não instalado"
