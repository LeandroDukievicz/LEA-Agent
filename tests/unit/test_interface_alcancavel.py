"""A interface precisa ter como chegar ligada ao daemon.

O dashboard é servido em `/app/`, e abrir esse endereço à mão entrega uma página
**sem token**: o `lea-presence.js` não acha configuração, não abre o websocket e
o chat responde localmente. Como o protótipo renderiza inteiro, a interface
*parecia* funcionar sem falar com o daemon em momento nenhum -- não havia erro à
vista, só ausência de ligação. A janela da LEA sempre teve esse caminho, porque
`lea avatar` monta a URL com o token; o dashboard não tinha equivalente.
"""

from pathlib import Path

APP = Path(__file__).resolve().parents[2] / "app"


def test_as_duas_paginas_tem_url_com_token(lea_home, monkeypatch):
    from lea import desktop

    monkeypatch.setattr(desktop.tokens, "ui_token", lambda: "TOKEN")
    assert desktop.dashboard_url().endswith("/app/?token=TOKEN")
    assert desktop.avatar_url().endswith("/app/avatar.html?token=TOKEN")


def test_sem_token_a_url_sai_sem_query(lea_home, monkeypatch):
    """Melhor endereço honesto que `?token=` vazio, que a página guardaria."""
    from lea import desktop

    monkeypatch.setattr(desktop.tokens, "ui_token", lambda: "")
    assert desktop.dashboard_url().endswith("/app/")
    assert "token" not in desktop.dashboard_url()


def test_existe_comando_para_abrir_o_dashboard():
    from lea.cli import app

    nomes = {
        comando.name or getattr(comando.callback, "__name__", "")
        for comando in app.registered_commands
    }
    assert "dashboard" in nomes


def test_as_paginas_declaram_icone():
    """Sem `rel=icon` o navegador pede `/favicon.ico`, que o daemon não serve --
    e cada carregamento deixava um 404 no console. Um data URI resolve sem
    requisição a mais e sem binário no repositório."""
    for pagina in ("index.html", "avatar.html"):
        html = (APP / pagina).read_text(encoding="utf-8")
        assert 'rel="icon"' in html, pagina
        assert "data:image/svg+xml" in html, pagina


def test_o_indicador_nao_abre_anunciando_desconexao():
    """O texto inicial do HTML é o que a janela mostra até o script agir.

    Era "○ sozinha", então a janela abria anunciando desconexão exatamente
    enquanto conectava. O indicador existe para não confundir desconectada com
    ociosa, e o atraso fazia dele a fonte da confusão. Isto cobra o estado
    inicial, que é a parte observável; o `mostrar()` no `DOMContentLoaded` tem
    verificação no navegador, não aqui.
    """
    import re

    html = (APP / "avatar.html").read_text(encoding="utf-8")
    marca = re.search(r'id="vinculo"[^>]*>([^<]*)<', html)
    assert marca, "não achei o indicador de ligação"
    inicial = marca.group(1).strip()
    assert "sozinha" not in inicial, inicial


def test_o_fim_de_turno_nao_deixa_a_cara_dela_travada():
    """`Stop` chega como `message` sem texto, e isso não pode virar 'falando'.

    O remapeamento de `Stop` para `message` mandava todo fim de turno para o
    caminho 'reply', que aplica a cara de falando e só agendava a volta ao
    neutro quando HÁ texto -- então a expressão travava indefinidamente ao fim
    de cada resposta. Antes do remapeamento ela voltava ao neutro; a correção do
    servidor trocou um acerto por um travamento.
    """
    js = (APP / "assets" / "lea-presence.js").read_text(encoding="utf-8")
    # Mensagem sem texto é fim de turno, e fim de turno é 'idle'.
    assert "texto ? 'reply' : 'idle'" in js
    # E o 'reply' tem volta ao neutro mesmo sem texto e sem voz.
    assert "else voltar();" in js
