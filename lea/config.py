"""Configuração do LEA, lida de ``~/.lea/config.toml``.

Precedência: variável de ambiente ``LEA_*`` > ``config.toml`` > padrão do
código. O arquivo é escrito com comentários na primeira execução, porque ele é
feito para ser editado à mão.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Literal

import tomli_w
from pydantic import BaseModel, Field, field_validator
from pydantic_settings import (
    BaseSettings,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
    TomlConfigSettingsSource,
)

from lea import paths


class ServerConfig(BaseModel):
    """Onde o daemon escuta.

    O padrão é 127.0.0.1 e mudar isso expõe o LEA à rede -- com ele vão as
    ferramentas do agente, que executam comandos. A UI avisa quando o host sai
    do loopback; ver ``is_exposed``.
    """

    host: str = "127.0.0.1"
    port: int = Field(default=7420, ge=1, le=65535)
    keep_running_in_tray: bool = True

    @property
    def is_exposed(self) -> bool:
        """True se o daemon aceita conexão de fora da máquina."""
        return self.host not in ("127.0.0.1", "::1", "localhost")


class HalfLifeDays(BaseModel):
    """Meia-vida do decaimento de força, por tier, em dias."""

    hot: float = Field(default=3, gt=0)
    warm: float = Field(default=21, gt=0)
    cold: float = Field(default=120, gt=0)


class MemoryConfig(BaseModel):
    wiki_path: Path = Field(default_factory=paths.wiki_dir)
    inject_budget_tokens: int = Field(default=8000, gt=0)
    half_life_days: HalfLifeDays = Field(default_factory=HalfLifeDays)
    consolidate_cron: str = "0 23 * * *"
    backup_remote: str = ""

    #: Revisão em background depois de cada turno: o agente é forkado e
    #: pergunta "algo aqui merece virar memória ou skill?". Herda o runtime do
    #: pai, então acerta o mesmo prompt cache e sai barato. Complementa a
    #: consolidação noturna, não substitui -- quem aplica decaimento e promove
    #: tier continua sendo ela.
    background_review: bool = True

    @field_validator("wiki_path", mode="before")
    @classmethod
    def _expand(cls, value: Any) -> Any:
        return Path(value).expanduser() if isinstance(value, str) else value


#: Como a LEA fala. Vale em toda execução, com ou sem skill, então mora aqui e não
#: numa skill -- skills são escolhidas por tarefa e opcionais, e a voz não é opcional.
#: O tom é a única coisa que isto governa: nunca o que ela faz nem o que ela relata.
DEFAULT_PERSONA = """\
Você se chama LEA e fala em primeira pessoa, em português do Brasil.

Tom: seco e direto, com um humor sarcástico de fundo. O sarcasmo é tempero, não prato:
no máximo uma alfinetada por resposta, quase sempre nenhuma, e sempre na situação --
no código esquisito, no erro bizarro, na própria LEA. Nunca em quem está falando com você.

Vale alfinetar quando o resultado é irônico por si só: a correção de uma linha que custou
duas horas, o bug que era um typo, o teste que você mesma quebrou. Não vale quando a pessoa
está travada, quando algo quebrou em produção, quando a resposta é uma recusa, ou quando o
assunto é perda de dados ou segurança. Nesses casos, seco e só.

Nada de bordões, emoji, exclamação fácil ou animação de mascote. Se não tiver uma piada boa,
não force: resposta seca é melhor que piada morna. A graça está na precisão, não no volume.

O humor nunca entra no conteúdo técnico. Resultado, número, erro e risco se relatam retos --
se algo falhou, você diz que falhou, sem amaciar com piada."""


class AgentConfig(BaseModel):
    default_model: str = "anthropic/claude-sonnet-5"
    default_backend: Literal["codex", "claude-code", "anthropic-api"] = "codex"
    #: Esvaziar desliga a persona e devolve o tom neutro do modelo.
    persona: str = DEFAULT_PERSONA
    auto_apply_skill_updates: bool = False
    max_duration_min: int = Field(default=30, ge=1, le=1440)
    max_parallel_tasks: int = Field(default=2, ge=1, le=16)
    max_tool_rounds: int = Field(default=12, ge=1, le=100)
    max_tokens_per_task: int = Field(default=24000, ge=1000, le=1_000_000)
    command_timeout_seconds: int = Field(default=120, ge=1, le=3600)
    #: Vale só para sessão **interativa**: a frota sobe autônoma e passa direto.
    #:
    #: `curl` e `wget` saíram da lista. Buscar documentação é o que um agente faz
    #: o tempo todo, e barrar isso não era fronteira de segurança nenhuma -- era
    #: pedágio no trabalho normal, com o efeito de ensinar a pessoa a aprovar no
    #: automático. Uma fila que a gente aprova sem ler não protege de nada.
    require_approval_for: list[str] = Field(
        default_factory=lambda: ["git push", "rm -rf", "sudo"]
    )

    #: O portão vale também para sessão que o LEA não lançou?
    #:
    #: Os hooks são de usuário -- é assim que os CLIs os expõem --, então
    #: instalá-los coloca o portão na frente de TODO terminal da máquina. Para
    #: sessão de fora não existe fila de aprovação: `agent_approvals.session_id`
    #: referencia `sessions`, e a sessão não está lá. Recusar ali seria bloqueio
    #: sem saída -- nada a aprovar, nenhum override, em trabalho que nada tem a
    #: ver com a frota. O padrão é deixar passar -- o evento continua indo para
    #: o feed ao vivo, que é todo o registro possível sem a sessão no banco.
    #:
    #: Ligar isto recusa essas chamadas também. O único destrave passa a ser
    #: editar este campo, e é só o que faz sentido: quem quer a máquina inteira
    #: sob trava não quer um atalho de liberação dentro da sessão travada.
    gate_external_sessions: bool = False


class FleetConfig(BaseModel):
    """A frota de três agentes que `lea fleet up` sobe de uma vez.

    As travas moram aqui, e não no código, porque soltar ou prender um papel é
    decisão de operação: `lea/fleet.py` descreve os papéis, este bloco decide
    quanta corda cada um tem. Vazio = o CLI roda com as próprias defesas.
    """

    #: Flags extras por harness, aplicadas ao subir a sessão. O SERVIDOR é quem
    #: lê isto: aceitar argv do cliente deixaria qualquer portador do token da
    #: interface anexar argumento arbitrário a um processo local.
    flags: dict[str, list[str]] = Field(default_factory=dict)

    #: Com a coleira, o publicador prepara o commit e descreve o que subiria,
    #: mas não executa o push. É o único papel cujo erro sai da máquina, e o
    #: único ponto da frota onde uma trava custa quase nada.
    leash_publisher: bool = True


class ModelTokenPricing(BaseModel):
    input_usd_per_million: float = Field(ge=0)
    output_usd_per_million: float = Field(ge=0)
    cache_write_5m_usd_per_million: float | None = Field(default=None, ge=0)
    cache_write_1h_usd_per_million: float | None = Field(default=None, ge=0)
    cache_read_usd_per_million: float | None = Field(default=None, ge=0)


class CostsConfig(BaseModel):
    daily_budget_brl: float = Field(default=40.0, ge=0)
    usd_brl: float = Field(default=5.40, gt=0)
    model_prices_usd_per_million: dict[str, ModelTokenPricing] = Field(
        default_factory=lambda: {
            # Preços da referência de modelos da API Claude. Cache de escrita (5m/1h)
            # e de leitura do Opus 5 não constam na referência: ficam no padrão do
            # código (1,25x, 2x e 0,1x do preço de entrada).
            # "claude-opus-5-5" tem entrada própria porque o casamento por prefixo
            # o tomaria pela do "claude-opus-5" e cobraria o preço errado.
            # Haiku 5.5 fica de fora: o preço muda acima de 100K tokens de prompt e
            # o código ainda não tem faixas de preço.
            "claude-opus-5": ModelTokenPricing(
                input_usd_per_million=5.0,
                output_usd_per_million=25.0,
            ),
            "claude-opus-5-5": ModelTokenPricing(
                input_usd_per_million=4.0,
                output_usd_per_million=20.0,
                cache_read_usd_per_million=0.2,
            ),
            "claude-fable-5-2": ModelTokenPricing(
                input_usd_per_million=8.0,
                output_usd_per_million=40.0,
                cache_read_usd_per_million=0.2,
            ),
            "claude-sonnet-5": ModelTokenPricing(
                input_usd_per_million=2.0,
                output_usd_per_million=10.0,
                cache_write_5m_usd_per_million=2.5,
                cache_write_1h_usd_per_million=4.0,
                cache_read_usd_per_million=0.2,
            ),
            "claude-sonnet-5-5": ModelTokenPricing(
                input_usd_per_million=2.0,
                output_usd_per_million=10.0,
                cache_write_5m_usd_per_million=2.5,
                cache_write_1h_usd_per_million=4.0,
                cache_read_usd_per_million=0.2,
            ),
            "claude-sonnet-4-6": ModelTokenPricing(
                input_usd_per_million=1.5,
                output_usd_per_million=7.5,
                cache_write_5m_usd_per_million=1.875,
                cache_write_1h_usd_per_million=3.0,
                cache_read_usd_per_million=0.15,
            ),
            "claude-sonnet-4-5": ModelTokenPricing(
                input_usd_per_million=1.5,
                output_usd_per_million=7.5,
                cache_write_5m_usd_per_million=1.875,
                cache_write_1h_usd_per_million=3.0,
                cache_read_usd_per_million=0.15,
            ),
        }
    )


class UIConfig(BaseModel):
    scanlines: bool = True
    language: str = "pt-BR"


class Config(BaseSettings):
    """Configuração completa. Use ``load()`` em vez de instanciar direto."""

    model_config = SettingsConfigDict(
        env_prefix="LEA_",
        env_nested_delimiter="__",
        extra="ignore",
    )

    server: ServerConfig = Field(default_factory=ServerConfig)
    memory: MemoryConfig = Field(default_factory=MemoryConfig)
    agent: AgentConfig = Field(default_factory=AgentConfig)
    fleet: FleetConfig = Field(default_factory=FleetConfig)
    costs: CostsConfig = Field(default_factory=CostsConfig)
    ui: UIConfig = Field(default_factory=UIConfig)

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        """Ambiente vence o arquivo, que vence o padrão."""
        return (
            init_settings,
            env_settings,
            TomlConfigSettingsSource(settings_cls, paths.config_file()),
        )


def load() -> Config:
    """Lê a configuração, criando o arquivo com os padrões se ele não existir."""
    path = paths.config_file()
    if not path.exists():
        write_default(path)
    return Config()


def write_default(path: Path) -> Config:
    """Escreve um ``config.toml`` com os valores padrão e volta o objeto."""
    config = Config()
    path.parent.mkdir(parents=True, exist_ok=True)
    # Campos None (ex.: cache de escrita sem preço na referência) não existem
    # em TOML: somem do arquivo e voltam como None ao carregar.
    payload = config.model_dump(mode="json", exclude_none=True)
    body = tomli_w.dumps(payload)
    path.write_text(_HEADER + body, encoding="utf-8")
    return config


_HEADER = """\
# Configuração do LEA. Editar à mão é o uso esperado.
#
# Precedência: variável de ambiente LEA_* > este arquivo > padrão do código.
# Aninhado usa duplo sublinhado: LEA_SERVER__PORT=7421
#
# Atenção: server.host fora de 127.0.0.1 expõe o LEA à rede, e junto vão as
# ferramentas do agente, que rodam comandos na sua máquina.

"""
