"""`Stop` é fim de turno; `SessionEnd` é fim de sessão.

Confundir os dois é o tipo de erro que nenhum teste pega sozinho, porque o
sintoma só aparece com um agente de verdade do outro lado: a sessão fica
marcada como encerrada e o processo continua vivo, trabalhando.

Aconteceu na frota, em 2026-11-09. O implementador (Claude Code) abriu a
sessão, rodou oito ferramentas, respondeu -- e o `Stop` daquela primeira
resposta marcou a sessão como `handoff` no banco. O `ps` mostrava o processo
de pé. A tela mentia, o handoff saía no meio do trabalho, e a fila de
aprovação daquela sessão ficava indecidível, porque decidir exige sessão viva.
"""

import pytest

from lea.harnesses.base import LEA_HOOK_EVENTS
from lea.harnesses.codex import TRUST_EVENT_NAMES
from lea.server.app import _HOOK_EVENT_TYPES


def test_o_lea_instala_os_dois_eventos():
    """Instalar só o `Stop` é o que forçava tratá-lo como fim."""
    assert "Stop" in LEA_HOOK_EVENTS
    assert "SessionEnd" in LEA_HOOK_EVENTS


def test_so_o_sessionend_encerra():
    assert _HOOK_EVENT_TYPES["SessionEnd"] == "session_end"
    assert _HOOK_EVENT_TYPES["Stop"] != "session_end"


def test_todo_evento_instalado_tem_chave_de_confianca_no_codex():
    """O fallback do Codex é `event.lower()`, que produz "sessionend" onde ele
    grava "session_end" -- a chave nunca casaria e o hook ficaria eterno em
    "aguardando confiança", sem nada explicar. O mapa precisa ser completo."""
    assert set(LEA_HOOK_EVENTS) <= set(TRUST_EVENT_NAMES)


def test_todo_evento_instalado_e_aceito_pelo_servidor():
    """Instalar um hook que o daemon responde com 404 é instalar ruído."""
    assert set(LEA_HOOK_EVENTS) <= set(_HOOK_EVENT_TYPES)


async def test_o_doctor_acusa_instalacao_antiga_de_hooks(lea_home, monkeypatch, capsys):
    """Instalação feita antes do `SessionEnd` precisa ser denunciada.

    `LEA_HOOK_EVENTS` cresce de versão para versão. Uma instalação com o
    conjunto antigo não falha em nada visível: a sessão de CLI simplesmente
    nunca encerra -- handoff nenhum é gerado, e a fila de aprovação enche de
    linha indecidível, que é o sintoma que `fc75c82` foi escrito para acabar,
    alcançado pelo outro lado. A matriz do `lea harnesses` já mostrava ◐, mas
    quem não desconfia não roda a matriz; quem desconfia roda `doctor`.
    """
    from lea import cli
    from lea.harnesses import base, claude_code

    # Um evento que nenhuma instalação tem: força o caminho de "incompleto".
    monkeypatch.setattr(base, "LEA_HOOK_EVENTS", (*base.LEA_HOOK_EVENTS, "EventoQueNaoExiste"))
    monkeypatch.setattr(claude_code, "LEA_HOOK_EVENTS", base.LEA_HOOK_EVENTS)

    import click

    with pytest.raises(click.exceptions.Exit):  # `doctor` sai 1 quando acha problema
        await cli._doctor()
    # A linha, e o `Exit(1)` acima. Não asserto a frase inteira: o Rich quebra
    # a célula na largura do terminal, e cobrar texto formatado é teste frágil.
    saida = capsys.readouterr().out
    assert "hooks claude-code" in saida, saida
