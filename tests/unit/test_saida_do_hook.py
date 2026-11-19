"""O stdout de um hook é canal de protocolo, não lugar de relatório.

O `lea hook` imprimia o corpo inteiro da resposta do daemon -- `{"ok": true,
"event": ..., "context": ..., "memory": ...}` --, forma que nenhum dos dois CLIs
lê. Duas consequências, e a primeira é a que importa:

- o bloco de memória calculado no `SessionStart` era computado, devolvido,
  impresso e **descartado**. A injeção de contexto da Fase 2 estava inerte nos
  backends de CLI, sem nada no código dizendo isso: o dado chegava correto até a
  última linha e morria na forma errada;
- todo hook, a cada ferramenta usada, escrevia JSON desconhecido em stdout.

Formato conferido em 2026-11-09 contra o hook do ai-memory rodando nesta
máquina, que injeta contexto e funciona: `hookSpecificOutput.additionalContext`.
"""

import json
import subprocess
import sys
from pathlib import Path


def _invoca(evento: str, resposta: object, monkeypatch) -> str:
    """Roda o comando `hook` contra um daemon de mentira e devolve o stdout.

    Tem de ser com daemon RESPONDENDO. A primeira versão disto apontava para uma
    porta onde nada escuta, e então o comando saía pela falha-aberta antes de
    chegar na parte que o teste dizia cobrir: dava para reverter a mudança
    inteira do stdout e o teste continuava verde. Teste que passa com o conserto
    desfeito não está testando o conserto.
    """
    import httpx
    from typer.testing import CliRunner

    from lea import cli

    class _Resposta:
        status_code = 200

        def json(self):
            if isinstance(resposta, Exception):
                raise resposta
            return resposta

        def raise_for_status(self):
            return None

    monkeypatch.setattr(httpx, "post", lambda *a, **k: _Resposta())
    monkeypatch.setattr(cli.tokens, "hook_token", lambda: "t")
    monkeypatch.delenv("LEA_MEMORY_CONTEXT", raising=False)

    saida = CliRunner().invoke(cli.app, ["hook", evento], input="{}")
    assert saida.exit_code == 0, saida.output
    return saida.stdout


def test_hook_sem_nada_a_dizer_nao_escreve_em_stdout(lea_home, monkeypatch):
    """Silêncio é a resposta certa: não há o que o CLI deva ler."""
    for evento in ("PostToolUse", "PreCompact", "Stop", "SessionEnd"):
        corpo = {"ok": True, "event": evento, "memory": {"pages": []}}
        assert _invoca(evento, corpo, monkeypatch).strip() == "", evento


def test_corpo_ilegivel_nao_derruba_a_sessao(lea_home, monkeypatch):
    """A falha-aberta tem de cobrir a LEITURA do corpo, não só a requisição.

    Estava fora: um 200 que não fosse JSON -- página de erro de proxy, corpo
    vazio -- fazia o `.json()` estourar com traceback e saída 1. Num `PreToolUse`
    saída diferente de zero BARRA a ferramenta, então um daemon respondendo
    torto travaria toda chamada de ferramenta da máquina. O oposto exato da
    invariante que o próprio comando declara.
    """
    assert _invoca("PreToolUse", ValueError("não é json"), monkeypatch).strip() == ""


def test_a_falha_aberta_do_daemon_fora_do_ar_continua_valendo(lea_home):
    """O outro caminho: ninguém escutando. Sai 0 e a ação segue."""
    import os

    resultado = subprocess.run(
        [sys.executable, "-m", "lea", "hook", "PreToolUse"],
        input=json.dumps({"session_id": "s-1"}),
        capture_output=True,
        text=True,
        env={**os.environ, "LEA_HOME": str(lea_home), "LEA_SERVER__PORT": "7999"},
        timeout=60,
    )
    assert resultado.returncode == 0, resultado.stderr
    assert resultado.stdout.strip() == ""
    # E agora avisa: `debug` nunca saía, então daemon fora do ar era invisível.
    assert "não entregue" in resultado.stderr


def test_o_contexto_sai_no_campo_que_o_cli_le(monkeypatch, lea_home):
    """`hookSpecificOutput.additionalContext`, e não `context` na raiz."""
    from typer.testing import CliRunner

    from lea import cli

    class _Resposta:
        status_code = 200

        def json(self):
            return {"ok": True, "event": "SessionStart", "context": "BLOCO DE MEMÓRIA"}

        def raise_for_status(self):
            return None

    import httpx

    monkeypatch.setattr(httpx, "post", lambda *a, **k: _Resposta())
    monkeypatch.setattr(cli.tokens, "hook_token", lambda: "t")

    saida = CliRunner().invoke(cli.app, ["hook", "SessionStart"], input="{}")
    assert saida.exit_code == 0, saida.output
    corpo = json.loads(saida.stdout)
    assert corpo["hookSpecificOutput"]["hookEventName"] == "SessionStart"
    assert corpo["hookSpecificOutput"]["additionalContext"] == "BLOCO DE MEMÓRIA"
    # E nada do relatório interno vaza para o canal de protocolo.
    assert "ok" not in corpo


def test_sessionstart_sem_contexto_fica_calado(monkeypatch, lea_home):
    """Bloco vazio não vira `additionalContext` vazio: não há o que injetar."""
    from typer.testing import CliRunner

    from lea import cli

    class _Resposta:
        status_code = 200

        def json(self):
            return {"ok": True, "event": "SessionStart", "context": "   "}

        def raise_for_status(self):
            return None

    import httpx

    monkeypatch.setattr(httpx, "post", lambda *a, **k: _Resposta())
    monkeypatch.setattr(cli.tokens, "hook_token", lambda: "t")

    saida = CliRunner().invoke(cli.app, ["hook", "SessionStart"], input="{}")
    assert saida.exit_code == 0
    assert saida.stdout.strip() == ""

