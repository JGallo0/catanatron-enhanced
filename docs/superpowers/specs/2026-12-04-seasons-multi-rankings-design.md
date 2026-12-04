# Sistema de Ranking por Temporadas, IAs, Pontos Corridos e Títulos

**Data:** 04/12/2026  
**Escopo:** Edição Ilha (`main`) e Edição República (`edicao-republica`), backend Flask/SQLAlchemy (`catanatron/catanatron/web/` + espelho `api/catanatron/web/`) e frontend React/TypeScript + espelho offline (`localEngine.ts`).

---

## 1. Requisitos Aprovados

1. **Filtro Multiplayer em todos os rankings:**
   - Todos os 4 rankings (Vitórias Humanos, Vitórias + IAs, Campeonato de Pontos Corridos e Títulos de Maior Estrada / Maior Exército) contabilizam **exclusivamente partidas Multiplayer (`mode == "MULTIPLAYER"`)**.
   - Partidas `SOLO` continuam sendo gravadas e exibidas normalmente no **Histórico de Partidas** (e continuam contando em `get_user_stats` para desbloqueio de cosméticos de avatar).

2. **Temporadas (`Seasons`) — fuso `America/Sao_Paulo` (UTC-3):**
   - `test` — **Temporada Teste (2026):** todas as partidas Multiplayer concluídas até `31/12/2026 23:59:59` (`UTC-3`, ou seja `finished_at <= 1798772399`).
   - `season_1` — **Temporada 1 (2027):** `01/01/2027 00:00:00` a `31/12/2027 23:59:59` (`UTC-3`, `1798772400 <= finished_at <= 1830308399`).
   - **Auto-extensão anual:** para qualquer ano `Y >= 2027` (seja o ano atual ou anos que contenham partidas registradas), cria automaticamente `season_{Y - 2026}` (`Temporada {Y - 2026} ({Y})`) com duração de 1 ano calendário (01/01 a 31/12 UTC-3).
   - `all` — **Geral (Todos os tempos):** sem corte temporal.
   - **Padrão ao abrir o modal:** seleciona automaticamente a temporada ativa na data atual (`test` em 2026; `season_1` em 2027; etc.).

3. **Participantes elegíveis nos rankings:**
   - **Humanos registrados (`seat_kind == "USER"` com `username`):** agrupados por `username`, exibindo `display_name`, `@username` e `avatar_config`.
   - **Bots cadastrados no app (`seat_kind == "BOT"` com `display_name` pertencente ao elenco oficial da edição `OFFICIAL_BOT_NAMES`):** agrupados por nome oficial do bot, exibidos com `is_bot: true`, selo `🤖 IA` e o avatar oficial do bot (`BOT_PROFILES`).
   - Assentos de humanos assumidos por bot por abandono/inatividade (`"<Nome> (Bot)"`) e convidados temporários (`GUEST`) não entram nos rankings.

4. **As 4 modalidades de Ranking + Histórico:**
   - **Vitórias (Humanos):** somente humanos registrados; colunas `#`, `Jogador`, `Vitórias`, `Partidas`, `% Vitórias`; ordenação `wins DESC, win_rate DESC, games_played DESC, display_name ASC`.
   - **Vitórias (+ IAs):** humanos + bots oficiais na mesma tabela (selo `🤖 IA`); mesmas colunas e ordenação.
   - **Campeonato de Pontos Corridos:** humanos + bots oficiais juntos; soma dos **PV finais reais (`victory_points`)** em todas as partidas Multiplayer da temporada; colunas `#`, `Jogador`, `Total PV`, `Média PV`, `Partidas`, `Vitórias`; ordenação `total_vp DESC, wins DESC, avg_vp DESC, games_played DESC, display_name ASC`.
   - **Títulos (Maior Estrada & Maior Exército):** humanos + bots oficiais juntos; contabiliza quantas vezes o jogador terminou a partida detentor de **Maior Estrada (`has_longest_road`)** e **Maior Exército (`has_largest_army`)**; colunas `#`, `Jogador`, `🛣️ Estrada`, `⚔️ Exército`, `Total`, `Partidas`; filtro/ordenação rápida por `Todos` (`total_awards DESC`), `🛣️ Maior Estrada` (`longest_road_titles DESC`) ou `⚔️ Maior Exército` (`largest_army_titles DESC`).
   - **Histórico de Partidas:** exibe partidas concluídas (Solo + Multiplayer), com filtro *"Só Minhas Partidas"* e filtro pela temporada selecionada (ou Todas), além de badges `🛣️` e `⚔️` nos chips dos participantes que terminaram com cada título.

---

## 2. Persistência e Contrato de API

### Banco de Dados (`match_participants`)
Novas colunas adicionadas de forma idempotente em `ensure_schema_columns(engine)`:
- `has_longest_road BOOLEAN NOT NULL DEFAULT FALSE`
- `has_largest_army BOOLEAN NOT NULL DEFAULT FALSE`

Em `record_completed_match(game)`:
- Lê `bool(game.state.player_state.get(f"P{idx}_HAS_ROAD"))` e `bool(game.state.player_state.get(f"P{idx}_HAS_ARMY"))` para cada jogador.
- Em `ensure_schema_columns(engine)`: realiza backfill idempotente opcional a partir de `games.head_state` para partidas concluídas gravadas antes da criação das colunas.

### API REST (`GET /api/leaderboard?season=<id>&limit=<n>` e `GET /api/matches?username=<u>&season=<s>&limit=<n>`)
Resposta de `GET /api/leaderboard`:
```json
{
  "season": "test",
  "active_season": "test",
  "seasons": [
    { "id": "test", "label_pt": "Temporada Teste (2026)", "label_en": "Test Season (2026)", "starts_at": null, "ends_at": 1798772399, "is_current": true },
    { "id": "season_1", "label_pt": "Temporada 1 (2027)", "label_en": "Season 1 (2027)", "starts_at": 1798772400, "ends_at": 1830308399, "is_current": false },
    { "id": "all", "label_pt": "Geral (Todos os tempos)", "label_en": "All-Time", "starts_at": null, "ends_at": null, "is_current": false }
  ],
  "leaderboard": [ /* Vitórias Humanos (retrocompatível) */ ],
  "wins_humans": [ /* mesmo array */ ],
  "wins_all": [ /* Vitórias Humanos + IAs */ ],
  "points": [ /* Pontos Corridos Humanos + IAs */ ],
  "awards": [ /* Títulos Estrada/Exército Humanos + IAs */ ]
}
```

### Paridade Offline e Edições
- `ui/src/utils/localEngine.ts` implementa exatamente a mesma lógica de temporadas, filtro `mode === "MULTIPLAYER"`, agrupamento de bots oficiais da edição ativa e cálculo de `wins_humans`, `wins_all`, `points` e `awards`.
- Ambas as branches (`main` e `edicao-republica`) recebem a implementação completa preservando o elenco oficial de bots e avatares de cada edição.
