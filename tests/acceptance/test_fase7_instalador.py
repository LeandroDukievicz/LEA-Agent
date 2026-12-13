"""Aceite da Fase 7 — o LEA como serviço do sistema.

Critério: um daemon gerenciado pelo sistema precisa **sair quando mandam sair**.
Sem isso, `systemctl --user restart lea` espera o TimeoutStopSec inteiro e
termina em SIGKILL: o `lifespan` não roda, as sessões não são encerradas na
ordem e o banco fecha no tranco, a cada reinício.

O defeito que este arquivo guarda custou horas de diagnóstico e estava
registrado em `docs/painel.md` com a causa errada ("algo no desligamento do
lifespan não é cancelado"). A causa era o `/ws`: o handler só escrevia na
conexão, nunca lia dela. O desligamento do uvicorn chega ao app como um quadro
de fechamento, isto é, **pela leitura** -- então a porta de escuta fechava na
hora e o processo esperava para sempre uma conexão que ninguém ia terminar.

Por que aqui e não na unidade: o sintoma só existe com um processo de verdade
recebendo um sinal de verdade com um WebSocket de verdade aberto. Nenhum teste
de unidade alcança isso -- foi exatamente por isso que o defeito sobreviveu a
uma suíte inteira verde.
"""

from __future__ import annotations

import asyncio
import contextlib
import os
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path

import httpx
import pytest

RAIZ = Path(__file__).resolve().parents[2]

#: Teto do teste. O daemon consertado sai em ~2s; o `timeout_graceful_shutdown`
#: do uvicorn é 15s. O limite fica no meio de propósito: assim o teste falha se
#: alguém tirar a metade que lê do socket, em vez de passar porque o teto do
#: uvicorn salvou o processo 15 segundos depois.
LIMITE_DE_SAIDA = 8.0

#: Saída limpa é 0 **ou** `-SIGTERM`. O uvicorn relança o sinal capturado
#: depois de desligar em ordem, então o processo morre formalmente pelo sinal
#: que pediu para ele sair -- e é isso que o systemd espera de um `stop`
#: (`SuccessExitStatus` inclui o sinal que ele próprio mandou). Exigir 0 aqui
#: era expectativa minha, não contrato do Unix.
SAIDAS_LIMPAS = (0, -signal.SIGTERM)


def _porta_livre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@contextlib.contextmanager
def daemon_de_verdade(tmp_path: Path):
    """Sobe `lea daemon` como processo separado e espera ele responder."""
    porta = _porta_livre()
    casa = tmp_path / "lea-home"
    casa.mkdir(parents=True, exist_ok=True)
    ambiente = {**os.environ, "LEA_HOME": str(casa)}

    processo = subprocess.Popen(
        [sys.executable, "-m", "lea", "daemon", "--port", str(porta)],
        cwd=RAIZ, env=ambiente,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    try:
        limite = time.monotonic() + 60
        while time.monotonic() < limite:
            if processo.poll() is not None:
                pytest.fail(f"daemon morreu ao subir:\n{processo.communicate()[0]}")
            try:
                resposta = httpx.get(f"http://127.0.0.1:{porta}/api/health", timeout=1)
                if resposta.status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.2)
        else:
            pytest.fail("daemon não respondeu em 60s")
        yield processo, porta, casa
    finally:
        if processo.poll() is None:
            processo.kill()
            processo.wait(timeout=20)


async def _abre_ws(porta: int, token: str):
    """Abre o `/ws` como o painel abre: token na query, e nada mais."""
    from websockets.asyncio.client import connect

    return await connect(f"ws://127.0.0.1:{porta}/ws?token={token}")


@pytest.mark.asyncio
async def test_daemon_sai_com_sigterm_mesmo_com_painel_aberto(tmp_path: Path):
    """O caso real: uma aba do painel aberta quando o serviço é reiniciado.

    Antes do conserto isto não terminava nunca -- medido: porta de escuta
    fechava em 1s, processo seguia vivo indefinidamente.
    """
    with daemon_de_verdade(tmp_path) as (processo, porta, casa):
        token = (casa / "ui_token").read_text(encoding="utf-8").strip()
        ws = await _abre_ws(porta, token)
        try:
            # Confirma que a conexão está de pé antes de medir o desligamento:
            # sem isto o teste passaria por nunca ter aberto WebSocket nenhum,
            # que é justamente o cenário em que o daemon sempre saiu bem.
            pong = await ws.ping()
            await asyncio.wait_for(pong, timeout=5)

            comeco = time.monotonic()
            processo.send_signal(signal.SIGTERM)
            try:
                codigo = processo.wait(timeout=LIMITE_DE_SAIDA)
            except subprocess.TimeoutExpired:
                pytest.fail(
                    f"o daemon não saiu em {LIMITE_DE_SAIDA}s com um WebSocket aberto "
                    "— é o defeito do /ws que só escreve e nunca lê"
                )
            gasto = time.monotonic() - comeco
            assert codigo in SAIDAS_LIMPAS, (
                f"saiu com {codigo}:\n{processo.communicate()[0]}"
            )
            assert gasto < LIMITE_DE_SAIDA
        finally:
            with contextlib.suppress(Exception):
                await ws.close()


@pytest.mark.asyncio
async def test_daemon_sai_com_sigterm_sem_ninguem_conectado(tmp_path: Path):
    """O controle do teste acima.

    Sem ele, um `test_..._com_painel_aberto` verde não distingue "o conserto do
    /ws funciona" de "o desligamento nunca teve problema nenhum". Foi medindo
    os dois lados que a causa apareceu: 2s sem WebSocket, infinito com um.
    """
    with daemon_de_verdade(tmp_path) as (processo, porta, casa):
        processo.send_signal(signal.SIGTERM)
        assert processo.wait(timeout=LIMITE_DE_SAIDA) in SAIDAS_LIMPAS
