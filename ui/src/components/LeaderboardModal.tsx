import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle, Tab, Tabs, Button } from "@mui/material";
import { getLeaderboard, getMatchHistory } from "../utils/apiClient";
import type {
  LeaderboardEntry,
  MatchRecord,
  SeasonInfo,
} from "../utils/api.types";
import { getPlayerColorMeta } from "../config/assetRegistry";
import { formatMapTemplateLabel, localizeSeatLabel } from "../config/botCatalog";
import { useLanguage } from "../i18n";
import PlayerAvatar from "./PlayerAvatar";
import "./LeaderboardModal.scss";

type LeaderboardTab =
  | "wins_humans"
  | "wins_all"
  | "points"
  | "awards"
  | "history";

type AwardSubFilter = "all" | "road" | "army";

function formatMatchDate(ts: number, language: string): string {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleDateString(
      language === "en" ? "en-US" : "pt-BR",
      { day: "2-digit", month: "2-digit", year: "numeric" }
    );
  } catch {
    return "";
  }
}

export default function LeaderboardModal({
  open,
  onClose,
  currentUsername,
}: {
  open: boolean;
  onClose: () => void;
  currentUsername?: string;
}) {
  const { language, t } = useLanguage();
  const colorMeta = getPlayerColorMeta(language);
  const [tab, setTab] = useState<LeaderboardTab>("wins_humans");
  const [awardFilter, setAwardFilter] = useState<AwardSubFilter>("all");
  const [selectedSeason, setSelectedSeason] = useState<string | undefined>(
    undefined
  );
  const [seasons, setSeasons] = useState<SeasonInfo[]>([]);
  const [activeSeasonId, setActiveSeasonId] = useState<string>("test");
  const [onlyMine, setOnlyMine] = useState(false);
  const [winsHumans, setWinsHumans] = useState<LeaderboardEntry[]>([]);
  const [winsAll, setWinsAll] = useState<LeaderboardEntry[]>([]);
  const [pointsRows, setPointsRows] = useState<LeaderboardEntry[]>([]);
  const [awardsRows, setAwardsRows] = useState<LeaderboardEntry[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [offlineFallback, setOfflineFallback] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setOfflineFallback(false);

    getLeaderboard(selectedSeason)
      .then((res) => {
        if (cancelled) return;
        const humans = Array.isArray(res.wins_humans)
          ? res.wins_humans
          : res.leaderboard || [];
        setWinsHumans(humans);
        setWinsAll(Array.isArray(res.wins_all) ? res.wins_all : humans);
        setPointsRows(Array.isArray(res.points) ? res.points : humans);
        setAwardsRows(Array.isArray(res.awards) ? res.awards : humans);
        if (Array.isArray(res.seasons) && res.seasons.length > 0) {
          setSeasons(res.seasons);
        }
        if (res.active_season) {
          setActiveSeasonId(res.active_season);
        }
        if (!selectedSeason && res.season) {
          setSelectedSeason(res.season);
        }
        if (res.is_offline_fallback) {
          setOfflineFallback(true);
        }
      })
      .catch(() => {});

    getMatchHistory(
      onlyMine && currentUsername ? currentUsername : undefined,
      selectedSeason
    )
      .then((res) => {
        if (cancelled) return;
        setMatches(res.matches || []);
        if (res.is_offline_fallback) {
          setOfflineFallback(true);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [open, onlyMine, currentUsername, selectedSeason]);

  const sortedAwardsRows = useMemo(() => {
    const items = [...awardsRows];
    const nameCmp = (a: LeaderboardEntry, b: LeaderboardEntry) =>
      (a.display_name || "").localeCompare(b.display_name || "", "pt-BR", {
        sensitivity: "base",
      });
    items.sort((a, b) => {
      const roadA = a.longest_road_titles ?? 0;
      const roadB = b.longest_road_titles ?? 0;
      const armyA = a.largest_army_titles ?? 0;
      const armyB = b.largest_army_titles ?? 0;
      const totA = a.total_awards ?? roadA + armyA;
      const totB = b.total_awards ?? roadB + armyB;
      if (awardFilter === "road") {
        return roadB - roadA || totB - totA || b.wins - a.wins || nameCmp(a, b);
      }
      if (awardFilter === "army") {
        return armyB - armyA || totB - totA || b.wins - a.wins || nameCmp(a, b);
      }
      return (
        totB - totA ||
        roadB - roadA ||
        armyB - armyA ||
        b.wins - a.wins ||
        nameCmp(a, b)
      );
    });
    return items.map((row, idx) => ({ ...row, rank: idx + 1 }));
  }, [awardsRows, awardFilter]);

  const effectiveSeason = selectedSeason || activeSeasonId;

  const renderPlayerCell = (row: LeaderboardEntry) => (
    <div className="leaderboard-player-cell">
      <PlayerAvatar
        config={row.avatar_config}
        username={row.username || row.display_name}
        size={34}
      />
      <div className="leaderboard-player-meta">
        <div className="leaderboard-player-name-row">
          <strong>{row.display_name}</strong>
          {row.is_bot ? (
            <span className="leaderboard-bot-badge">
              🤖 {t("IA", "AI")}
            </span>
          ) : row.username ? (
            <small>@{row.username}</small>
          ) : null}
        </div>
      </div>
    </div>
  );

  const rowKey = (row: LeaderboardEntry) =>
    row.id || (row.is_bot ? `bot:${row.display_name}` : `user:${row.username}`);

  const rowClassName = (row: LeaderboardEntry) => {
    const classes: string[] = [];
    if (!row.is_bot && row.username && row.username === currentUsername) {
      classes.push("is-me");
    }
    if (row.is_bot) {
      classes.push("is-bot-row");
    }
    return classes.join(" ");
  };

  const renderRankCell = (rank: number, hasScore: boolean) => {
    const medal =
      hasScore && rank === 1
        ? "🥇 "
        : hasScore && rank === 2
        ? "🥈 "
        : hasScore && rank === 3
        ? "🥉 "
        : "";
    return (
      <td className={`leaderboard-rank-cell ${hasScore && rank <= 3 ? `rank-${rank}` : ""}`}>
        {medal}#{rank}
      </td>
    );
  };

  const renderWinsTable = (rows: LeaderboardEntry[], emptyText: string) => (
    <div className="leaderboard-table-wrap">
      {rows.length === 0 ? (
        <p className="leaderboard-empty">{emptyText}</p>
      ) : (
        <table className="leaderboard-table">
          <thead>
            <tr>
              <th>#</th>
              <th>{t("Jogador", "Player")}</th>
              <th>{t("Vitórias", "Wins")}</th>
              <th>{t("Partidas", "Matches")}</th>
              <th>{t("% Vitórias", "Win %")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className={rowClassName(row)}>
                {renderRankCell(row.rank, row.wins > 0)}
                <td>{renderPlayerCell(row)}</td>
                <td className="leaderboard-metric-primary">{row.wins}</td>
                <td>{row.games_played}</td>
                <td>{row.win_rate}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      PaperProps={{ className: "catan-modal-paper leaderboard-modal-paper" }}
    >
      <DialogTitle className="catan-modal-title leaderboard-modal-header">
        <span>🏆 {t("Ranking Global & Temporadas", "Global Ranking & Seasons")}</span>
        <Button size="small" onClick={onClose} className="leaderboard-close-btn">
          {t("Fechar", "Close")}
        </Button>
      </DialogTitle>
      <DialogContent className="catan-modal-content">
        {offlineFallback && (
          <div className="leaderboard-offline-banner">
            ⚠️{" "}
            {t(
              "Modo local offline: exibindo registros salvos apenas neste navegador.",
              "Local offline mode: showing records saved only in this browser."
            )}
          </div>
        )}

        {seasons.length > 0 && (
          <div
            className="leaderboard-season-bar"
            role="group"
            aria-label={t("Seletor de Temporada", "Season Selector")}
          >
            <span className="leaderboard-season-label">
              📅 {t("Temporada:", "Season:")}
            </span>
            <div className="leaderboard-season-pills">
              {seasons.map((season) => {
                const isSelected = effectiveSeason === season.id;
                const label =
                  language === "en" ? season.label_en : season.label_pt;
                return (
                  <button
                    key={season.id}
                    type="button"
                    className={`leaderboard-season-pill ${
                      isSelected ? "active" : ""
                    }`}
                    aria-pressed={isSelected}
                    onClick={() => setSelectedSeason(season.id)}
                  >
                    <span>{label}</span>
                    {season.is_active && (
                      <span className="leaderboard-season-live">
                        {t("Atual", "Active")}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <p className="leaderboard-scope-note">
          {tab === "history"
            ? t(
                "ℹ️ O histórico exibe partidas Solo e Multiplayer da temporada selecionada.",
                "ℹ️ History shows Solo and Multiplayer matches in the selected season."
              )
            : t(
                "ℹ️ Todos os rankings contabilizam apenas partidas Multiplayer na temporada selecionada.",
                "ℹ️ All rankings count Multiplayer matches only for the selected season."
              )}
        </p>

        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          className="leaderboard-tabs"
        >
          <Tab
            value="wins_humans"
            label={t("🏆 Vitórias (Humanos)", "🏆 Wins (Humans)")}
          />
          <Tab
            value="wins_all"
            label={t("🤖 Vitórias (+ IAs)", "🤖 Wins (+ AIs)")}
          />
          <Tab
            value="points"
            label={t("📈 Pontos Corridos", "📈 Points League")}
          />
          <Tab
            value="awards"
            label={t("🏅 Títulos", "🏅 Titles")}
          />
          <Tab
            value="history"
            label={t("📜 Histórico de Partidas", "📜 Match History")}
          />
        </Tabs>

        {tab === "wins_humans" &&
          renderWinsTable(
            winsHumans,
            t("Nenhum usuário cadastrado ainda.", "No registered players yet.")
          )}

        {tab === "wins_all" &&
          renderWinsTable(
            winsAll,
            t("Nenhum jogador encontrado ainda.", "No players found yet.")
          )}

        {tab === "points" && (
          <div className="leaderboard-table-wrap">
            {pointsRows.length === 0 ? (
              <p className="leaderboard-empty">
                {t(
                  "Nenhuma partida Multiplayer registrada nesta temporada.",
                  "No Multiplayer matches recorded in this season."
                )}
              </p>
            ) : (
              <table className="leaderboard-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>{t("Jogador", "Player")}</th>
                    <th>{t("Total PV", "Total VP")}</th>
                    <th>{t("Média PV", "Avg VP")}</th>
                    <th>{t("Partidas", "Matches")}</th>
                    <th>{t("Vitórias", "Wins")}</th>
                  </tr>
                </thead>
                <tbody>
                  {pointsRows.map((row) => {
                    const totalVp = row.total_vp ?? 0;
                    const avgVp = row.avg_vp ?? 0;
                    return (
                      <tr key={rowKey(row)} className={rowClassName(row)}>
                        {renderRankCell(row.rank, totalVp > 0)}
                        <td>{renderPlayerCell(row)}</td>
                        <td className="leaderboard-metric-primary">
                          {totalVp}
                        </td>
                        <td>{avgVp.toFixed(1)}</td>
                        <td>{row.games_played}</td>
                        <td>{row.wins}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === "awards" && (
          <div className="leaderboard-awards-section">
            <div
              className="leaderboard-subfilters"
              role="group"
              aria-label={t("Ordenar Títulos", "Sort Titles")}
            >
              <button
                type="button"
                className={`leaderboard-subfilter-pill ${
                  awardFilter === "all" ? "active" : ""
                }`}
                onClick={() => setAwardFilter("all")}
              >
                🏅 {t("Todos os Títulos", "All Titles")}
              </button>
              <button
                type="button"
                className={`leaderboard-subfilter-pill ${
                  awardFilter === "road" ? "active" : ""
                }`}
                onClick={() => setAwardFilter("road")}
              >
                🛣️ {t("Maior Estrada", "Longest Road")}
              </button>
              <button
                type="button"
                className={`leaderboard-subfilter-pill ${
                  awardFilter === "army" ? "active" : ""
                }`}
                onClick={() => setAwardFilter("army")}
              >
                ⚔️ {t("Maior Exército", "Largest Army")}
              </button>
            </div>

            <div className="leaderboard-table-wrap">
              {sortedAwardsRows.length === 0 ? (
                <p className="leaderboard-empty">
                  {t(
                    "Nenhum título registrado nesta temporada.",
                    "No titles recorded in this season."
                  )}
                </p>
              ) : (
                <table className="leaderboard-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>{t("Jogador", "Player")}</th>
                      <th
                        className={
                          awardFilter === "road" ? "col-highlighted" : ""
                        }
                      >
                        🛣️ {t("Estrada", "Road")}
                      </th>
                      <th
                        className={
                          awardFilter === "army" ? "col-highlighted" : ""
                        }
                      >
                        ⚔️ {t("Exército", "Army")}
                      </th>
                      <th
                        className={
                          awardFilter === "all" ? "col-highlighted" : ""
                        }
                      >
                        {t("Total", "Total")}
                      </th>
                      <th>{t("Partidas", "Matches")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedAwardsRows.map((row) => {
                      const road = row.longest_road_titles ?? 0;
                      const army = row.largest_army_titles ?? 0;
                      const total = row.total_awards ?? road + army;
                      const metric =
                        awardFilter === "road"
                          ? road
                          : awardFilter === "army"
                          ? army
                          : total;
                      return (
                        <tr key={rowKey(row)} className={rowClassName(row)}>
                          {renderRankCell(row.rank, metric > 0)}
                          <td>{renderPlayerCell(row)}</td>
                          <td
                            className={
                              awardFilter === "road"
                                ? "leaderboard-metric-primary"
                                : ""
                            }
                          >
                            {road}
                          </td>
                          <td
                            className={
                              awardFilter === "army"
                                ? "leaderboard-metric-primary"
                                : ""
                            }
                          >
                            {army}
                          </td>
                          <td
                            className={
                              awardFilter === "all"
                                ? "leaderboard-metric-primary"
                                : ""
                            }
                          >
                            {total}
                          </td>
                          <td>{row.games_played}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {tab === "history" && (
          <div className="match-history-wrap">
            {currentUsername && (
              <div className="match-history-filter">
                <Button
                  size="small"
                  variant={onlyMine ? "contained" : "outlined"}
                  onClick={() => setOnlyMine((v) => !v)}
                >
                  {onlyMine
                    ? t("Mostrando: Minhas Partidas", "Showing: My Matches")
                    : t("Filtrar: Só Minhas Partidas", "Filter: Only My Matches")}
                </Button>
              </div>
            )}
            {matches.length === 0 ? (
              <p className="leaderboard-empty">
                {t(
                  "Nenhuma partida concluída registrada nesta temporada.",
                  "No completed matches recorded in this season."
                )}
              </p>
            ) : (
              matches.map((m) => {
                const dateStr = formatMatchDate(m.finished_at, language);
                return (
                  <div key={m.game_id} className="match-history-card">
                    <div className="match-history-card__top">
                      <span>
                        {m.winner_is_bot ? "🤖" : "👑"}{" "}
                        {t("Vencedor:", "Winner:")}{" "}
                        <strong>
                          {localizeSeatLabel(m.winner_name, language)}
                        </strong>
                      </span>
                      <small>
                        {m.mode === "MULTIPLAYER"
                          ? "Multiplayer"
                          : t("Solo vs IA", "Solo vs AI")}{" "}
                        • {t("Mapa", "Map")}{" "}
                        {formatMapTemplateLabel(m.map_template, language)} •{" "}
                        {m.num_turns} {t("turnos", "turns")}
                        {dateStr ? ` • ${dateStr}` : ""}
                      </small>
                    </div>
                    <div className="match-history-card__seats">
                      {m.participants.map((p) => (
                        <span
                          key={p.color}
                          className={`match-seat-chip ${
                            p.is_winner ? "winner" : ""
                          }`}
                          style={{ borderColor: colorMeta[p.color]?.primary }}
                        >
                          {localizeSeatLabel(p.display_name, language)} —{" "}
                          {p.victory_points} {t("PV", "VP")}
                          {p.has_longest_road && (
                            <span
                              className="match-seat-award"
                              title={t("Maior Estrada", "Longest Road")}
                              aria-label={t("Maior Estrada", "Longest Road")}
                            >
                              🛣️
                            </span>
                          )}
                          {p.has_largest_army && (
                            <span
                              className="match-seat-award"
                              title={t("Maior Exército", "Largest Army")}
                              aria-label={t("Maior Exército", "Largest Army")}
                            >
                              ⚔️
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
