"""Roda os testes dos mapeadores de tela do painel, em node.

Um arquivo `tests/js/<tela>.test.js` por tela, descobertos aqui. Acrescentar
uma tela é acrescentar o `.test.js` -- não há nada para registrar neste
arquivo.

Por que node e não pytest puro: os mapeadores são JavaScript que roda no
navegador do usuário. Um teste em Python só conseguiria afirmar que o arquivo
contém certas letras, e este projeto já teve um teste que passava verde com a
mudança inteira revertida. Aqui o código é executado de verdade.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
TESTES_JS = sorted((RAIZ / "tests" / "js").glob("*.test.js"))

sem_node = pytest.mark.skipif(shutil.which("node") is None, reason="node não está instalado")


def test_existe_teste_de_tela() -> None:
    """Guarda contra a pasta sumir e a parametrização virar zero testes.

    Sem isto, apagar `tests/js/` deixaria a suíte verde com nada rodando --
    que é exatamente a falha que estes testes existem para evitar.
    """
    assert TESTES_JS, "nenhum tests/js/*.test.js encontrado"


@sem_node
@pytest.mark.parametrize("arquivo", TESTES_JS, ids=lambda p: p.stem)
def test_mapeador_de_tela(arquivo: Path) -> None:
    resultado = subprocess.run(
        ["node", str(arquivo)],
        capture_output=True,
        text=True,
        timeout=120,
        cwd=RAIZ,
    )
    saida = resultado.stdout + resultado.stderr
    assert resultado.returncode == 0, f"{arquivo.name} falhou:\n{saida}"
    # O corredor de testes em JS marca falha na linha e devolve código 1; o
    # segundo acerto cobre um futuro teste que esqueça o código de saída.
    assert "FALHA" not in resultado.stdout, saida
