"""Contrato comum dos adaptadores de harness.

Um *harness* é um agente de código de terceiro que o LEA supervisiona --
Claude Code, Codex, Cursor, Aider, Gemini CLI. O LEA não substitui nenhum
deles: instala hooks e o servidor MCP de memória, e os deixa continuar sendo
eles mesmos.

Regra que vale para todo adaptador, e que vem de uma observação do mundo real:
a máquina onde isto roda **já tinha** hooks de outra ferramenta configurados
em ``~/.claude/settings.json`` e ``~/.codex/hooks.json``. Sobrescrever teria
quebrado a instalação do usuário em silêncio. Por isso toda escrita de config
é merge, com backup antes, e `install` é idempotente.
"""

from __future__ import annotations

import os
import re
import shutil
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

#: Eventos de ciclo de vida que o LEA entende. Claude Code e Codex usam
#: exatamente estes nomes, em PascalCase, nos arquivos de hook.
#: ``PreToolUse`` vem primeiro porque é o único que roda ANTES da ação e pode
#: recusá-la -- é o que dá ao LEA aprovação humana nos backends de CLI. Sem
#: ele, o LEA só via o que já tinha acontecido.
#: `Stop` e `SessionEnd` são eventos DIFERENTES, e confundi-los custou caro:
#: nos dois CLIs o `Stop` dispara quando o agente termina de *responder*, não
#: quando a sessão acaba. O LEA instalava só o `Stop` e o tratava como fim --
#: então toda sessão de CLI era marcada como encerrada depois da primeira
#: resposta, com o agente vivo e trabalhando. Quem encerra é o `SessionEnd`.
LEA_HOOK_EVENTS: tuple[str, ...] = (
    "PreToolUse",
    "SessionStart",
    "PostToolUse",
    "PreCompact",
    "Stop",
    "SessionEnd",
)


class Health(str, Enum):
    """Estado de uma peça da integração, como a matriz da tela CANAIS mostra."""

    OK = "ok"          # ●
    ERROR = "error"    # ◐  instalado, mas apontando para outro lugar
    MISSING = "missing"  # ○  não instalado

    @property
    def glyph(self) -> str:
        return {"ok": "●", "error": "◐", "missing": "○"}[self.value]


@dataclass(frozen=True)
class HarnessInfo:
    """O que foi encontrado na máquina."""

    id: str
    code: str
    name: str
    binary: str
    version: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "code": self.code,
            "name": self.name,
            "binary": self.binary,
            "version": self.version,
        }


@dataclass
class HarnessStatus:
    """Saúde da integração, peça por peça."""

    id: str
    code: str
    name: str
    installed: bool
    version: str = ""
    hooks: Health = Health.MISSING
    mcp: Health = Health.MISSING
    #: Mensagens para a UI: o que falta, o que precisa de ação do usuário.
    notes: list[str] = field(default_factory=list)

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "code": self.code,
            "name": self.name,
            "installed": self.installed,
            "version": self.version,
            "hooks": self.hooks.value,
            "mcp": self.mcp.value,
            "notes": self.notes,
        }


@dataclass
class InstallReport:
    """O que a instalação mudou -- e o que ela conscientemente não mudou."""

    harness: str
    changed: list[str] = field(default_factory=list)
    unchanged: list[str] = field(default_factory=list)
    backups: list[str] = field(default_factory=list)
    problems: list[str] = field(default_factory=list)
    #: Ação que só o usuário pode concluir (ex.: confiar no hook no Codex).
    manual_steps: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.problems

    def as_dict(self) -> dict[str, Any]:
        return {
            "harness": self.harness,
            "ok": self.ok,
            "changed": self.changed,
            "unchanged": self.unchanged,
            "backups": self.backups,
            "problems": self.problems,
            "manual_steps": self.manual_steps,
        }


@runtime_checkable
class Harness(Protocol):
    """O que todo adaptador precisa saber fazer."""

    id: str
    code: str
    name: str
    #: Nome do executável no PATH (``claude``, ``codex``, ``agy``).
    binary_name: str

    def binary_path(self) -> str:
        """Caminho para *executar* o harness.

        Absoluto quando achamos o executável; o nome puro quando não achamos,
        porque aí a mensagem de erro do ``exec`` ("claude: not found") diz mais
        que um caminho inventado.

        Existe porque ``detect`` e ``exec`` não podiam discordar: a detecção já
        procurava fora do ``PATH``, mas quem instalava o MCP e quem abria a
        sessão passava o nome puro para o ``execvp`` -- que só olha o ``PATH``.
        O daemon então *via* o Claude Code e mesmo assim falhava ao usá-lo.
        """
        return find_binary(self.binary_name) or self.binary_name

    def detect(self) -> HarnessInfo | None:
        """Informação da instalação local, ou ``None`` se não estiver aqui."""
        ...

    async def install(self, hook_command: str, mcp_command: list[str]) -> InstallReport:
        """Registra hooks e o servidor MCP. Idempotente, com backup e merge."""
        ...

    async def status(self, hook_command: str | None = None) -> HarnessStatus:
        """Saúde atual da integração."""
        ...

    def launch_cmd(self, *, task: str | None = None) -> list[str]:
        """Comando para o launcher iniciar uma sessão deste harness."""
        ...


#: Diretórios de instalação que um serviço do systemd **não** herda.
#:
#: O ``PATH`` de um ``systemd --user`` vem do PAM, não do shell. Ele tem
#: ``~/.local/bin``, mas não tem o diretório do ``nvm``, porque quem escreve
#: isso é o ``.bashrc`` -- lido só por shell interativo. O sintoma é silencioso
#: e mentiroso: com o daemon rodando pelo serviço, ``/api/harnesses`` respondia
#: "não encontrado no PATH" para Claude Code e Codex **instalados**, e o painel
#: mostrava os dois como ausentes. Quem iniciava o daemon mudava a resposta do
#: LEA sobre o que existe na máquina.
#:
#: Procurar aqui não inventa nada: ou o arquivo existe e é executável, ou não
#: entra na conta. O que o LEA relata é o caminho que ele de fato encontrou.
_DIRETORIOS_FIXOS: tuple[str, ...] = (
    ".local/bin",
    "bin",
    ".bun/bin",
    ".deno/bin",
    ".cargo/bin",
    ".volta/bin",
    ".npm-global/bin",
    ".yarn/bin",
)

#: Gerenciador de versão do Node versiona o diretório, então o caminho só
#: aparece com glob.
_DIRETORIOS_VERSIONADOS: tuple[str, ...] = (
    ".nvm/versions/node/*/bin",
    ".fnm/node-versions/*/installation/bin",
    ".local/share/fnm/node-versions/*/installation/bin",
    ".local/share/mise/installs/node/*/bin",
    ".asdf/installs/nodejs/*/bin",
)

#: Diretórios fora do ``$HOME`` que um serviço pode não ter no PATH.
_DIRETORIOS_DO_SISTEMA: tuple[str, ...] = ("/usr/local/bin", "/opt/homebrew/bin")

_VERSAO = re.compile(r"^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$")


def _chave_de_versao(caminho: Path) -> tuple[int, ...]:
    """Ordena ``v24.15.0`` **depois** de ``v9.1.0``, não antes.

    Ordem alfabética põe ``v9`` na frente de ``v24``, e aí o LEA relataria a
    versão de um Node velho que o usuário nem usa mais. A versão não está sempre
    no mesmo nível (``node/v24.15.0/bin`` no nvm, ``v20.0.0/installation/bin``
    no fnm), então vale o último componente do caminho que pareça versão.
    """
    for parte in reversed(caminho.parts):
        achado = _VERSAO.match(parte)
        if achado:
            return tuple(int(grupo or 0) for grupo in achado.groups())
    return (0, 0, 0)


def search_dirs() -> list[Path]:
    """Onde procurar além do ``PATH``, na ordem em que um login olharia."""
    home = Path.home()
    versionados = sorted(
        (caminho for padrao in _DIRETORIOS_VERSIONADOS for caminho in home.glob(padrao)),
        key=_chave_de_versao,
        reverse=True,
    )
    return [
        *(home / sufixo for sufixo in _DIRETORIOS_FIXOS),
        *versionados,
        *(Path(caminho) for caminho in _DIRETORIOS_DO_SISTEMA),
    ]


def find_binary(name: str) -> str | None:
    """Caminho absoluto do executável, ou ``None``.

    Absoluto de propósito: o comando vai para dentro da config de outra
    ferramenta, que pode rodar com um ``PATH`` diferente do nosso.

    O ``PATH`` vem primeiro: se o usuário escolheu uma instalação, é essa. A
    busca extra só entra quando o ``PATH`` não tem nada -- ela corrige o daemon
    iniciado sem shell de login, não substitui a escolha de ninguém.
    """
    found = shutil.which(name)
    if found is None:
        extras = os.pathsep.join(str(caminho) for caminho in search_dirs())
        found = shutil.which(name, path=extras)
    return str(Path(found).resolve()) if found else None
