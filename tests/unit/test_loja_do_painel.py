"""A loja de dados do painel (`app/assets/lea-dados.js`), rodada de verdade.

A camada 2 do painel é JavaScript, e a suíte é Python. Dois jeitos de testá-la
não funcionam: ler o arquivo e procurar texto dentro dele (passa com a
funcionalidade inerte -- já aconteceu neste projeto) e abrir navegador em teste
de unidade (lento e frágil). O terceiro é este: `node` executa a loja com
`fetch`, `WebSocket` e temporizadores injetados, exercitando o comportamento.

O que o roteiro em `tests/js/loja.test.js` cobre está lá, em português, com um
teste por invariante. Aqui ficam o laço com o `node` e a conferência de que a
API pública e os nomes das fatias continuam os do contrato em `docs/painel.md`
-- o documento e o código divergirem em silêncio é como uma tela passa a pedir
uma fatia que não existe.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[2]
LOJA = RAIZ / "app" / "assets" / "lea-dados.js"
ROTEIRO = RAIZ / "tests" / "js" / "loja.test.js"
CONTRATO = RAIZ / "docs" / "painel.md"

sem_node = pytest.mark.skipif(
    shutil.which("node") is None, reason="precisa do node para rodar o JavaScript da loja"
)


def _node(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["node", *args],
        cwd=RAIZ,
        capture_output=True,
        text=True,
        timeout=180,
    )


def _fatias_do_contrato() -> list[str]:
    """Nomes de fatia na tabela de `LeaDados.estado`, na ordem do documento."""
    texto = CONTRATO.read_text(encoding="utf-8")
    inicio = texto.index("### `LeaDados.estado`")
    fim = texto.index("### O que o `/ws` faz")
    return re.findall(r"^\| `([a-z_]+)` \|", texto[inicio:fim], flags=re.MULTILINE)


def test_o_arquivo_da_loja_existe_e_e_carregavel_sem_navegador():
    assert LOJA.exists(), LOJA
    assert ROTEIRO.exists(), ROTEIRO


@sem_node
def test_a_loja_roda_como_esta_sem_build_e_sem_dependencia():
    """É carregada por `<script>` direto do daemon: tem que rodar como está."""
    pronto = _node(
        "-e",
        "global.window = {};"
        f"require({str(LOJA)!r});"
        "if (!window.LeaDados) { throw new Error('não registrou window.LeaDados'); }"
        "process.stdout.write(JSON.stringify(Object.keys(window.LeaDados)));",
    )
    assert pronto.returncode == 0, pronto.stderr
    exportado = json.loads(pronto.stdout)
    for nome in ("iniciar", "estado", "assinar", "recarregar", "agir"):
        assert nome in exportado, f"a API do contrato perdeu {nome}: {exportado}"


@sem_node
def test_as_fatias_sao_as_do_contrato_e_comecam_legiveis():
    """`estado` é legível antes da primeira resposta, com os nomes do contrato.

    A invariante do painel começa aqui: fatia sem resposta tem que ter estado
    próprio, e não `undefined` -- que é o que faria a tela cair no dado de
    mentira embutido no template.
    """
    pronto = _node(
        "-e",
        "global.window = {};"
        f"require({str(LOJA)!r});"
        "process.stdout.write(JSON.stringify(window.LeaDados.estado));",
    )
    assert pronto.returncode == 0, pronto.stderr
    estado = json.loads(pronto.stdout)

    assert sorted(estado) == sorted(_fatias_do_contrato())
    for chave, fatia in estado.items():
        assert fatia["estado"] == "carregando", chave
        assert fatia["dados"] is None, chave
        assert fatia["erro"] is None, chave
        assert set(fatia) >= {"estado", "em", "erro", "dados"}, chave


@sem_node
def test_o_mapa_de_invalidacao_e_o_que_o_contrato_manda():
    """`session_start`/`session_end` sujam sessões e contadores, `alert` suja a
    fila de aprovação, `memory` suja páginas. Sem isso a página ou mente ou
    precisa de polling em quinze endereços."""
    pronto = _node(
        "-e",
        "global.window = {};"
        f"require({str(LOJA)!r});"
        "process.stdout.write(JSON.stringify(window.LeaDados.INVALIDA));",
    )
    assert pronto.returncode == 0, pronto.stderr
    assert json.loads(pronto.stdout) == {
        "session_start": ["sessoes", "contadores"],
        "session_end": ["sessoes", "contadores"],
        "alert": ["aprovacoes"],
        "memory": ["paginas"],
    }


@sem_node
def test_o_roteiro_da_loja_passa_no_node():
    """Roda `tests/js/loja.test.js`: as quatro situações de uma fatia, 401
    virando erro, o debounce de invalidação, a reconexão e o estado legível
    antes da primeira resposta."""
    # TAP de propósito: o relatório padrão do `node:test` muda de formato com
    # o terminal, e o resumo é o que diz se o roteiro rodou mesmo.
    pronto = _node("--test-reporter=tap", str(ROTEIRO))
    assert pronto.returncode == 0, pronto.stdout[-6000:] + pronto.stderr[-2000:]
    # `node:test` conta no fim; um roteiro que não roda teste nenhum sai 0.
    assert re.search(r"^# pass (\d+)$", pronto.stdout, flags=re.MULTILINE), pronto.stdout[-2000:]
    passaram = int(re.search(r"^# pass (\d+)$", pronto.stdout, flags=re.MULTILINE).group(1))
    falharam = int(re.search(r"^# fail (\d+)$", pronto.stdout, flags=re.MULTILINE).group(1))
    assert falharam == 0, pronto.stdout[-6000:]
    assert passaram >= 30, f"o roteiro encolheu: só {passaram} testes"
