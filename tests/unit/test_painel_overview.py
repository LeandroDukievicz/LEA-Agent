"""Roda os testes do mapeador da tela Overview, em node.

Por que node e não pytest puro: o mapeador é JavaScript que roda no navegador
do usuário. Um teste em Python só conseguiria afirmar que o arquivo contém
certas letras -- e este projeto já teve um teste que passava verde com a
mudança inteira revertida. Aqui o código é executado de verdade.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
TESTE_JS = RAIZ / "tests" / "js" / "overview.test.js"


@pytest.mark.skipif(shutil.which("node") is None, reason="node não está instalado")
def test_mapeador_do_overview() -> None:
    resultado = subprocess.run(
        ["node", str(TESTE_JS)],
        capture_output=True,
        text=True,
        timeout=60,
        cwd=RAIZ,
    )
    assert resultado.returncode == 0, (
        f"testes do Overview falharam:\n{resultado.stdout}\n{resultado.stderr}"
    )
    assert "FALHA" not in resultado.stdout, resultado.stdout
