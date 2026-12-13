"""Integração com o sistema operacional: serviço do usuário e entrada de menu.

O wheel já entregava o LEA inteiro -- CLI, daemon e interface. O que faltava
era o sistema **saber** que ele existe: até aqui o daemon só subia enquanto
houvesse um terminal aberto com ``lea daemon`` dentro, e fechar aquela aba
derrubava o centro de comando junto. Numa das sessões deste projeto o daemon
morreu duas vezes por isso.

Este módulo instala três arquivos, todos no escopo do usuário (nada de
``sudo``, nada fora de ``$HOME``):

- ``~/.config/systemd/user/lea.service`` -- o daemon sobe no login e volta
  sozinho se cair;
- ``~/.local/share/applications/lea.desktop`` -- a LEA aparece no menu de
  aplicativos e abre o painel **com token**;
- ``~/.local/share/icons/hicolor/scalable/apps/lea.svg`` -- o ícone dos dois.

A escolha do escopo não é detalhe de conveniência. Serviço de sistema roda como
``root`` ou como um usuário de serviço, e ``~/.lea`` é 0700 do dono: um
``lea.service`` em ``/etc/systemd/system`` não leria a própria wiki. Serviço de
usuário roda como você, com o seu ``$HOME``, que é exatamente onde os dados
estão.

Como ``lea/guard.py``, aqui nada roda sozinho: é ``lea install``, explícito, e
nenhum arquivo de outra ferramenta é sobrescrito ou apagado sem marca nossa.
"""

from __future__ import annotations

import os
import shlex
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

from lea import paths

#: Linha que identifica cada arquivo como nosso. Reinstalar não duplica, e
#: desinstalar nunca remove o `lea.service` que outra pessoa escreveu à mão.
MARKER = "# lea-service"
DESKTOP_MARKER = "X-Lea-Generated=true"
ICON_MARKER = "<!-- lea-service -->"

UNIT_NAME = "lea.service"

#: `Documentation=` dizia `man:lea(1)`. Não existe man page nenhuma: era o
#: mesmo tipo de mentira plausível que o painel foi proibido de contar, só que
#: num arquivo de unidade. Aponta para onde a documentação está de verdade.
DOCS_URL = "https://github.com/LeandroDukievicz/LEA-Agent#readme"


# ── onde cada coisa mora ─────────────────────────────────────────────────


def _xdg(var: str, fallback: str) -> Path:
    """Diretório base do XDG, respeitando a variável quando ela está posta.

    Quem move ``XDG_DATA_HOME`` normalmente tem motivo (perfil em outro disco,
    home compartilhada). Ignorar a variável e assumir ``~/.local/share`` deixa
    o ícone num lugar que o tema de ícones não varre, e aí a entrada de menu
    aparece sem desenho nenhum -- instalada e com cara de quebrada.
    """
    bruto = os.environ.get(var)
    if bruto and bruto.startswith("/"):
        return Path(bruto)
    return Path.home() / fallback


def unit_path() -> Path:
    return _xdg("XDG_CONFIG_HOME", ".config") / "systemd" / "user" / UNIT_NAME


def desktop_path() -> Path:
    return _xdg("XDG_DATA_HOME", ".local/share") / "applications" / "lea.desktop"


def icon_path() -> Path:
    base = _xdg("XDG_DATA_HOME", ".local/share")
    return base / "icons" / "hicolor" / "scalable" / "apps" / "lea.svg"


# ── o executável que o systemd vai chamar ────────────────────────────────


def executable() -> str:
    """O ``lea`` a escrever no ``ExecStart``, em caminho absoluto.

    O systemd não tem shell nem o PATH do seu login: ``ExecStart=lea daemon``
    falha com ``status=203/EXEC`` e o serviço entra em *failed* antes de
    imprimir uma linha. O caminho tem que ser absoluto e existir.

    A ordem de busca é intencional. O console script vizinho do interpretador
    em execução é o certo porque é o mesmo ambiente de onde `lea install` está
    rodando: venv do checkout, ``uv tool install`` ou ``pipx``, todos põem
    ``lea`` ao lado do ``python`` que o importou. Só depois o PATH, que pode
    apontar para outra instalação. E, se não houver console script nenhum
    (alguém rodando por ``python -m lea``), o módulo responde igual.
    """
    vizinho = Path(sys.executable).parent / "lea"
    if vizinho.is_file() and os.access(vizinho, os.X_OK):
        return shlex.quote(str(vizinho))

    no_path = shutil.which("lea")
    if no_path:
        return shlex.quote(str(Path(no_path).resolve()))

    return f"{shlex.quote(sys.executable)} -m lea"


def exec_problem(comando: str) -> str | None:
    """Por que este ``ExecStart`` não vai funcionar como serviço, se for o caso.

    Escrever a unidade e descobrir no `journalctl` que ela nunca subiu é o pior
    desfecho possível deste comando -- e há dois jeitos fáceis de chegar nele.
    O primeiro é caminho que não executa (``status=203/EXEC``). O segundo é mais
    traiçoeiro: o fallback ``python -m lea`` com um interpretador que só acha o
    pacote porque **você está dentro do checkout**. O systemd roda com o diretório
    de trabalho em ``/``, onde esse import falha.

    Por isso a checagem roda o candidato a partir de ``/``, que é exatamente
    onde o serviço vai rodar, em vez de confiar que o arquivo existe.
    """
    try:
        resultado = subprocess.run(
            [*shlex.split(comando), "version"],
            capture_output=True, text=True, timeout=30, cwd="/",
        )
    except FileNotFoundError:
        return f"{comando} não existe"
    except (OSError, subprocess.SubprocessError) as exc:
        return f"não consegui executar {comando}: {exc}"
    if resultado.returncode != 0:
        detalhe = (resultado.stderr or resultado.stdout).strip().splitlines()
        motivo = detalhe[-1] if detalhe else f"saiu com {resultado.returncode}"
        return f"{comando} não roda fora do checkout: {motivo}"
    return None


def _lea_home_env() -> str | None:
    """A linha ``Environment=`` do ``LEA_HOME``, quando há o que fixar.

    O gerenciador de usuário do systemd **não herda** o ambiente do seu shell:
    um ``export LEA_HOME=...`` no ``.bashrc`` não chega ao serviço. Sem fixar
    aqui, quem usa perfil separado ganharia um serviço servindo ``~/.lea``
    enquanto o CLI fala com o outro diretório -- dois bancos, duas memórias, e
    a interface mostrando a metade errada sem erro nenhum à vista.

    Quando a variável não está posta não escrevemos nada: o padrão (``~/.lea``)
    o serviço resolve sozinho, e fixar o caminho absoluto só amarraria a
    unidade a um ``$HOME`` que pode mudar.
    """
    bruto = os.environ.get("LEA_HOME")
    if not bruto:
        return None
    return f"Environment=LEA_HOME={paths.home()}"


# ── conteúdo dos arquivos ────────────────────────────────────────────────


def unit_body() -> str:
    linhas = [
        "[Unit]",
        MARKER,
        "Description=LEA — centro de comando dos agentes de IA",
        f"Documentation={DOCS_URL}",
        "",
        "[Service]",
        "Type=simple",
        f"ExecStart={executable()} daemon",
        "Restart=on-failure",
        "RestartSec=3",
        # SIGTERM foi medido: o daemon fecha a porta, encerra as sessões e sai
        # em ~2s. O padrão do systemd é esperar 90s antes do SIGKILL, o que faz
        # um `restart` normal parecer travado.
        "TimeoutStopSec=20",
        # O launcher abre os agentes como filhos do daemon. Com o KillMode
        # padrão (control-group) o systemd mandaria SIGTERM a todos de uma vez,
        # e as sessões morreriam em paralelo ao desligamento ordenado que o
        # lifespan faz. Com `mixed`, só o daemon recebe o sinal: ele encerra as
        # sessões na ordem certa, e o SIGKILL do grupo fica como rede.
        "KillMode=mixed",
    ]
    ambiente = _lea_home_env()
    if ambiente:
        linhas.append(ambiente)
    linhas += [
        "",
        "[Install]",
        "WantedBy=default.target",
        "",
    ]
    return "\n".join(linhas)


def desktop_body() -> str:
    lea = executable()
    return "\n".join(
        [
            "[Desktop Entry]",
            "Type=Application",
            "Name=LEA",
            "GenericName=Centro de comando de agentes",
            "Comment=Painel dos agentes de IA, memória e aprovações",
            # `dashboard`, e não a URL crua: o comando monta o endereço com o
            # token. Uma entrada de menu apontando para http://127.0.0.1:7420/app/
            # abriria a página sem token -- ela renderiza inteira, não fala com o
            # daemon, e parece funcionar.
            f"Exec={lea} dashboard",
            "Icon=lea",
            "Terminal=false",
            # Uma categoria principal só. Com `Development;Utility;` o
            # desktop-file-validate avisa que o app pode aparecer duas vezes no
            # menu, e aparece mesmo em alguns ambientes.
            "Categories=Development;",
            "StartupNotify=false",
            "Actions=avatar;",
            DESKTOP_MARKER,
            "",
            "[Desktop Action avatar]",
            "Name=Janela da LEA",
            f"Exec={lea} avatar",
            "",
        ]
    )


#: Ícone próprio, em SVG, em vez do retrato em `app/assets/lea-retrato.png`:
#: aquele arquivo tem 1191x1321 e 1,4 MB, não é quadrado e vira borrão a 24px
#: na barra de tarefas. O desenho é o que o LEA faz -- um núcleo com agentes
#: ligados a ele -- nas cores da própria interface.
ICON_SVG = """<?xml version="1.0" encoding="UTF-8"?>
{marker}
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="14" fill="#0a0a0f"/>
  <g stroke="#00f0ff" stroke-width="2.5" stroke-linecap="round" opacity="0.55">
    <line x1="32" y1="32" x2="32" y2="14"/>
    <line x1="32" y1="32" x2="48" y2="42"/>
    <line x1="32" y1="32" x2="16" y2="42"/>
  </g>
  <circle cx="32" cy="32" r="9" fill="none" stroke="#00f0ff" stroke-width="3"/>
  <circle cx="32" cy="32" r="3.5" fill="#00f0ff"/>
  <circle cx="32" cy="14" r="5" fill="#ff2bd6"/>
  <circle cx="48" cy="42" r="5" fill="#9b8cff"/>
  <circle cx="16" cy="42" r="5" fill="#f5ff3b"/>
</svg>
""".format(marker=ICON_MARKER)


# ── relatório ────────────────────────────────────────────────────────────


@dataclass
class ServiceReport:
    """O que aconteceu com um arquivo."""

    path: Path
    action: str                 # "instalado" | "atualizado" | "intacto" | "removido" | "falhou"
    problem: str | None = None

    @property
    def ok(self) -> bool:
        return self.problem is None


def _is_ours(path: Path, marker: str) -> bool:
    if not path.is_file():
        return False
    return marker in path.read_text(encoding="utf-8", errors="replace")


def _write(path: Path, body: str, marker: str) -> ServiceReport:
    """Grava idempotentemente, sem nunca pisar em arquivo de outra ferramenta."""
    if path.is_file() and not _is_ours(path, marker):
        return ServiceReport(
            path=path,
            action="falhou",
            problem=f"{path.name} já existe e não é do LEA; não vou sobrescrever",
        )
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        if path.is_file() and path.read_text(encoding="utf-8", errors="replace") == body:
            return ServiceReport(path=path, action="intacto")
        acao = "atualizado" if path.is_file() else "instalado"
        path.write_text(body, encoding="utf-8")
    except OSError as exc:
        return ServiceReport(path=path, action="falhou", problem=str(exc))
    return ServiceReport(path=path, action=acao)


def _unlink(path: Path, marker: str) -> ServiceReport:
    if not path.is_file():
        return ServiceReport(path=path, action="intacto")
    if not _is_ours(path, marker):
        return ServiceReport(
            path=path,
            action="intacto",
            problem=f"{path.name} não é do LEA; não vou mexer nele",
        )
    try:
        path.unlink()
    except OSError as exc:
        return ServiceReport(path=path, action="falhou", problem=str(exc))
    return ServiceReport(path=path, action="removido")


# ── systemd ──────────────────────────────────────────────────────────────


def _systemctl(*args: str, timeout: int = 20) -> subprocess.CompletedProcess[str] | None:
    if shutil.which("systemctl") is None:
        return None
    try:
        return subprocess.run(
            ["systemctl", "--user", *args],
            capture_output=True, text=True, timeout=timeout,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def systemd_problem() -> str | None:
    """Por que o systemd de usuário não serve aqui, se for o caso.

    Devolve ``None`` quando dá para usar. Container, WSL sem systemd e sessão
    por SSH sem *lingering* caem aqui: o ``systemctl`` existe mas não acha o
    barramento do usuário. Sem esta checagem, ``lea install`` morreria com o
    stderr do systemd no rosto de quem só queria a entrada de menu.
    """
    if shutil.which("systemctl") is None:
        return "systemctl não está no PATH"
    resultado = _systemctl("is-system-running", timeout=10)
    if resultado is None:
        return "não consegui executar systemctl"
    saida = f"{resultado.stdout}{resultado.stderr}".lower()
    if "failed to connect to bus" in saida or "no medium" in saida:
        return "não há gerenciador de usuário do systemd nesta sessão"
    return None


def enable() -> ServiceReport:
    """Recarrega as unidades e liga o serviço agora e no próximo login."""
    alvo = unit_path()
    problema = systemd_problem()
    if problema:
        return ServiceReport(path=alvo, action="falhou", problem=problema)

    _systemctl("daemon-reload")
    resultado = _systemctl("enable", "--now", UNIT_NAME, timeout=40)
    if resultado is None:
        return ServiceReport(path=alvo, action="falhou", problem="não consegui executar systemctl")
    if resultado.returncode != 0:
        detalhe = (resultado.stderr or resultado.stdout).strip().splitlines()
        return ServiceReport(
            path=alvo, action="falhou",
            problem=detalhe[-1] if detalhe else f"systemctl saiu com {resultado.returncode}",
        )
    return ServiceReport(path=alvo, action="instalado")


def disable() -> ServiceReport:
    alvo = unit_path()
    if systemd_problem() or not alvo.is_file():
        return ServiceReport(path=alvo, action="intacto")
    _systemctl("disable", "--now", UNIT_NAME, timeout=40)
    return ServiceReport(path=alvo, action="removido")


def service_state() -> str:
    """Estado do serviço em uma palavra, para o ``doctor``."""
    if systemd_problem():
        return "sem systemd de usuário"
    if not unit_path().is_file():
        return "não instalado"
    ativo = _systemctl("is-active", UNIT_NAME, timeout=10)
    habilitado = _systemctl("is-enabled", UNIT_NAME, timeout=10)
    estado = (ativo.stdout.strip() if ativo else "?") or "?"
    liga = (habilitado.stdout.strip() if habilitado else "?") or "?"
    return f"{estado} · {liga} no login"


# ── as duas operações ────────────────────────────────────────────────────


def install(*, with_service: bool = True) -> list[ServiceReport]:
    """Escreve os três arquivos e, se pedido, liga o serviço."""
    relatorios = [
        _write(desktop_path(), desktop_body(), DESKTOP_MARKER),
        _write(icon_path(), ICON_SVG, ICON_MARKER),
    ]
    if with_service:
        # A unidade só é escrita se o comando dela realmente rodar. Unidade
        # gravada com ExecStart quebrado é pior que nenhuma: `lea install`
        # diria "instalado" e o serviço nunca subiria.
        problema = exec_problem(executable())
        if problema:
            relatorios.insert(
                0, ServiceReport(path=unit_path(), action="falhou", problem=problema)
            )
        else:
            relatorios.insert(0, _write(unit_path(), unit_body(), MARKER))
    return relatorios


def remove() -> list[ServiceReport]:
    """Desliga o serviço e apaga o que for nosso. Deixa ``~/.lea`` em paz.

    Desinstalar a integração não é apagar os dados: a wiki, o banco e os
    handoffs continuam onde estão. Quem quer sumir com tudo apaga ``~/.lea``
    à mão, e isso é bom que doa um pouco.
    """
    parada = disable()
    relatorios = [
        _unlink(unit_path(), MARKER),
        _unlink(desktop_path(), DESKTOP_MARKER),
        _unlink(icon_path(), ICON_MARKER),
    ]
    if not parada.ok:
        relatorios.insert(0, parada)
    if shutil.which("systemctl"):
        _systemctl("daemon-reload")
    return relatorios
