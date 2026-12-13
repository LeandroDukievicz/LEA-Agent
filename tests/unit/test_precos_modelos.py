"""O custo de uma chamada sai do preço do modelo, e modelo sem preço não é zero em silêncio.

Os valores esperados saem da conta feita à mão sobre a tabela de preços
(milhões de tokens), não do próprio código.
"""

import pytest

from lea import costs
from lea.config import CostsConfig


def _usage(entrada: int, saida: int) -> dict:
    return {"input_tokens": entrada, "output_tokens": saida}


def test_opus_5_tem_preco_e_custo_esperado():
    # 1000 * 5 + 500 * 25 = 17500 micro-dólares -> 0,0175 USD
    resultado = costs.anthropic_usage_cost_usd("claude-opus-5", _usage(1000, 500), CostsConfig())
    assert resultado is not None
    tokens_in, tokens_out, custo = resultado
    assert (tokens_in, tokens_out) == (1000, 500)
    assert custo > 0
    assert custo == pytest.approx(0.0175)


def test_opus_5_5_usa_o_proprio_preco_e_nao_o_do_opus_5():
    # 1000 * 4 + 500 * 20 = 14000 -> 0,014 USD (o do Opus 5 daria 0,0175)
    resultado = costs.anthropic_usage_cost_usd("claude-opus-5-5", _usage(1000, 500), CostsConfig())
    assert resultado is not None
    assert resultado[2] == pytest.approx(0.014)


def test_id_versionado_do_opus_5_casa_pelo_prefixo():
    assert costs.pricing_for_model("claude-opus-5-20260101", CostsConfig()) is not None


def test_modelo_fora_da_tabela_devolve_none():
    assert costs.anthropic_usage_cost_usd("modelo-inexistente", _usage(1, 1), CostsConfig()) is None

