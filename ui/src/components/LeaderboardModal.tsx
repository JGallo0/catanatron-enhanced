import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogTitle, Tab, Tabs, Button } from "@mui/material";
import {
  addLeagueMember,
  createLeague,
  getLeaderboard,
  getMatchHistory,
  joinLeagueByCode,
  listFriendsForLeagues,
  listLeagues,
  removeLeagueMember,
  renameLeague,
  type Edition,
} from "../utils/apiClient";
import type {
  LeaderboardEntry,
  LeagueSummary,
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

function isArchiveUnavailable(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null)?.response?.status === 503;
}

export default function LeaderboardModal({
  edition = "ilha",
  open,
  onClose,
  currentUsername,
}: {
  edition?: Edition;
  open: boolean;
  onClose: () => void;
  currentUsername?: string;
}) {
  const { language, t } = useLanguage();
  const isRepublica = edition === "republica";
  const [showArchive, setShowArchive] = useState(false);
  const isArchive = isRepublica && showArchive;
  const [archiveCutoff, setArchiveCutoff] = useState<number | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<"unavailable" | "failed" | null>(null);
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
  const [republicaLoadError, setRepublicaLoadError] = useState(false);

  // Leagues state
  const [leagues, setLeagues] = useState<LeagueSummary[]>([]);
  const [selectedLeagueId, setSelectedLeagueId] = useState<string | null>(null);
  const [manageLeaguesOpen, setManageLeaguesOpen] = useState(false);
  const [friends, setFriends] = useState<
    Array<{ username: string; display_name: string }>
  >([]);
  const [newLeagueName, setNewLeagueName] = useState("");
  const [selectedFriendsForLeague, setSelectedFriendsForLeague] = useState<string[]>([]);
  const [extraMemberInput, setExtraMemberInput] = useState("");
  const [joinCodeInput, setJoinCodeInput] = useState("");
  const [addMemberInput, setAddMemberInput] = useState("");
  const [renameInput, setRenameInput] = useState("");
  const [renamingLeague, setRenamingLeague] = useState(false);
  const [leagueBusy, setLeagueBusy] = useState(false);
  const [leagueError, setLeagueError] = useState("");
  const [leagueNotice, setLeagueNotice] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);

  const selectedLeague = useMemo(
    () => isRepublica && !isArchive
      ? null
      : leagues.find((lg) => lg.id === selectedLeagueId) ?? null,
    [isRepublica, isArchive, leagues, selectedLeagueId]
  );

  const changeRepublicaView = (archive: boolean) => {
    if (archive === isArchive) return;
    setShowArchive(archive);
    setSelectedSeason(archive ? "all" : undefined);
    setSeasons([]);
    setSelectedLeagueId(null);
    setLeagues([]);
    setWinsHumans([]);
    setWinsAll([]);
    setPointsRows([]);
    setAwardsRows([]);
    setMatches([]);
    setArchiveCutoff(null);
    setArchiveLoading(archive);
    setArchiveError(null);
    setRepublicaLoadError(false);
  };

  const refreshLeagues = async () => {
    if (typeof listLeagues !== "function") return;
    try {
      const items = await listLeagues();
      setLeagues(items);
      setSelectedLeagueId((prev) =>
        prev && !items.some((lg) => lg.id === prev) ? null : prev
      );
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLeagueError("");
    setLeagueNotice("");
    if (isArchive && currentUsername) {
      listLeagues("republica-archive")
        .then((items) => {
          if (cancelled) return;
          setLeagues(items);
          setSelectedLeagueId((prev) =>
            prev && !items.some((league) => league.id === prev) ? null : prev
          );
        })
        .catch(() => {
          if (!cancelled) {
            setLeagues([]);
            setSelectedLeagueId(null);
          }
        });
    } else if (!isRepublica && currentUsername) {
      void refreshLeagues();
      if (typeof listFriendsForLeagues === "function") {
        Promise.resolve(listFriendsForLeagues())
          .then((items) => {
            if (Array.isArray(items)) setFriends(items);
          })
          .catch(() => {});
      }
    } else {
      setLeagues([]);
      setSelectedLeagueId(null);
    }
    return () => { cancelled = true; };
  }, [open, currentUsername, isRepublica, isArchive]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setOfflineFallback(false);
    setRepublicaLoadError(false);
    if (isArchive) {
      setArchiveLoading(true);
      setArchiveError(null);
    }
    if (isRepublica) {
      setWinsHumans([]);
      setWinsAll([]);
      setPointsRows([]);
      setAwardsRows([]);
      setMatches([]);
    }

    const resultsScope = isArchive ? "republica-archive" : "republica";
    const republicaSeason = isArchive ? selectedSeason || "all" : selectedSeason;
    const archiveLeague = isArchive ? selectedLeagueId ?? undefined : undefined;
    const lbPromise = isRepublica
      ? getLeaderboard(republicaSeason, archiveLeague, resultsScope)
      : selectedLeagueId
        ? getLeaderboard(selectedSeason, selectedLeagueId)
        : getLeaderboard(selectedSeason);
    lbPromise
      .then((res) => {
        if (cancelled) return;
        const humans = Array.isArray(res.wins_humans)
          ? res.wins_humans
          : res.leaderboard || [];
        setWinsHumans(humans);
        setWinsAll(Array.isArray(res.wins_all) ? res.wins_all : humans);
        setPointsRows(Array.isArray(res.points) ? res.points : humans);
        setAwardsRows(Array.isArray(res.awards) ? res.awards : humans);
        if (isArchive) setArchiveCutoff(res.archive_cutoff ?? null);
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
      .catch(() => {
        if (!cancelled && isRepublica && !isArchive) setRepublicaLoadError(true);
      });

    const historyUser = onlyMine && currentUsername ? currentUsername : undefined;
    const histPromise = isRepublica
      ? getMatchHistory(historyUser, republicaSeason, archiveLeague, resultsScope)
      : selectedLeagueId
        ? getMatchHistory(historyUser, selectedSeason, selectedLeagueId)
        : getMatchHistory(historyUser, selectedSeason);
    histPromise
      .then((res) => {
        if (cancelled) return;
        setMatches(res.matches || []);
        if (res.is_offline_fallback) {
          setOfflineFallback(true);
        }
      })
      .catch(() => {
        if (!cancelled && isRepublica && !isArchive) setRepublicaLoadError(true);
      });

    if (isArchive) {
      void Promise.allSettled([lbPromise, histPromise]).then((results) => {
        if (cancelled) return;
        const errors = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : []
        );
        setArchiveLoading(false);
        setArchiveError(errors.some(isArchiveUnavailable) ? "unavailable" : errors.length ? "failed" : null);
      });
    }

    return () => {
      cancelled = true;
    };
  }, [open, onlyMine, currentUsername, selectedSeason, selectedLeagueId, isRepublica, isArchive]);

  const handleCreateLeague = async () => {
    const cleanName = newLeagueName.trim();
    if (cleanName.length < 2) {
      setLeagueError(
        t(
          "Informe um nome com pelo menos 2 caracteres.",
          "Enter a name with at least 2 characters."
        )
      );
      return;
    }
    const extraManual = extraMemberInput
      .split(/[,\s]+/)
      .map((s) => s.replace(/^@/, "").trim())
      .filter(Boolean);
    const memberUsernames = Array.from(
      new Set([...selectedFriendsForLeague, ...extraManual])
    );
    if (memberUsernames.length > 3) {
      setLeagueError(
        t(
          "Uma liga suporta até 4 jogadores no total (você + até 3 membros).",
          "A league supports up to 4 players total (you + up to 3 members)."
        )
      );
      return;
    }
    setLeagueBusy(true);
    setLeagueError("");
    setLeagueNotice("");
    try {
      const created = await createLeague({ name: cleanName, memberUsernames });
      setLeagues((prev) => [...prev.filter((l) => l.id !== created.id), created]);
      setSelectedLeagueId(created.id);
      setNewLeagueName("");
      setSelectedFriendsForLeague([]);
      setExtraMemberInput("");
      setManageLeaguesOpen(false);
      setLeagueNotice(
        t(
          `Liga "${created.name}" criada! Código de convite: ${created.invite_code}`,
          `League "${created.name}" created! Invite code: ${created.invite_code}`
        )
      );
    } catch (err: any) {
      setLeagueError(
        err?.response?.data?.description ||
          t("Não foi possível criar a liga.", "Could not create the league.")
      );
    } finally {
      setLeagueBusy(false);
    }
  };

  const handleJoinLeague = async () => {
    const code = joinCodeInput.trim().toUpperCase();
    if (!code) return;
    setLeagueBusy(true);
    setLeagueError("");
    setLeagueNotice("");
    try {
      const joined = await joinLeagueByCode(code);
      setLeagues((prev) => [...prev.filter((l) => l.id !== joined.id), joined]);
      setSelectedLeagueId(joined.id);
      setJoinCodeInput("");
      setManageLeaguesOpen(false);
      setLeagueNotice(
        t(
          `Você entrou na liga "${joined.name}"!`,
          `You joined "${joined.name}"!`
        )
      );
    } catch (err: any) {
      setLeagueError(
        err?.response?.data?.description ||
          t("Código de liga inválido.", "Invalid league invite code.")
      );
    } finally {
      setLeagueBusy(false);
    }
  };

  const handleAddMemberToSelected = async () => {
    if (!selectedLeague) return;
    const uname = addMemberInput.replace(/^@/, "").trim();
    if (!uname) return;
    setLeagueBusy(true);
    setLeagueError("");
    setLeagueNotice("");
    try {
      const updated = await addLeagueMember(selectedLeague.id, uname);
      setLeagues((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      setAddMemberInput("");
      setLeagueNotice(
        t(`@${uname} adicionado à liga!`, `@${uname} added to the league!`)
      );
    } catch (err: any) {
      setLeagueError(
        err?.response?.data?.description ||
          t("Não foi possível adicionar o jogador.", "Could not add player.")
      );
    } finally {
      setLeagueBusy(false);
    }
  };

  const handleRemoveMember = async (leagueId: string, username: string) => {
    setLeagueBusy(true);
    setLeagueError("");
    setLeagueNotice("");
    try {
      const res = await removeLeagueMember(leagueId, username);
      if (username === currentUsername) {
        setLeagues((prev) => prev.filter((l) => l.id !== leagueId));
        setSelectedLeagueId(null);
      } else if (res.league) {
        const updated = res.league;
        setLeagues((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      }
    } catch (err: any) {
      setLeagueError(
        err?.response?.data?.description ||
          t("Não foi possível remover o membro.", "Could not remove member.")
      );
    } finally {
      setLeagueBusy(false);
    }
  };

  const handleRenameSelected = async () => {
    if (!selectedLeague) return;
    const clean = renameInput.trim();
    if (clean.length < 2) return;
    setLeagueBusy(true);
    setLeagueError("");
    try {
      const updated = await renameLeague(selectedLeague.id, clean);
      setLeagues((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      setRenamingLeague(false);
    } catch (err: any) {
      setLeagueError(
        err?.response?.data?.description ||
          t("Não foi possível renomear a liga.", "Could not rename the league.")
      );
    } finally {
      setLeagueBusy(false);
    }
  };

  const handleCopyInviteCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      setCopiedCode(false);
    }
  };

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
        <span>{isRepublica ? "Ranking da República" : `🏆 ${t("Ranking Global & Temporadas", "Global Ranking & Seasons")}`}</span>
        <Button size="small" onClick={onClose} className="leaderboard-close-btn">
          {t("Fechar", "Close")}
        </Button>
      </DialogTitle>
      <DialogContent className="catan-modal-content" aria-busy={isArchive && archiveLoading}>
        {isRepublica && (
          <div className="leaderboard-republica-views" role="group" aria-label="Resultados da República">
            <button
              type="button"
              className={`leaderboard-season-pill${isArchive ? "" : " active"}`}
              aria-pressed={!isArchive}
              onClick={() => changeRepublicaView(false)}
            >
              Partidas novas
            </button>
            <button
              type="button"
              className={`leaderboard-season-pill${isArchive ? " active" : ""}`}
              aria-pressed={isArchive}
              onClick={() => changeRepublicaView(true)}
            >
              Arquivo da República
            </button>
          </div>
        )}
        {isArchive && (
          <p className="leaderboard-archive-note" role="status">
            {archiveLoading && archiveCutoff === null
              ? "Carregando o Arquivo da República…"
              : archiveCutoff === null
                ? "Histórico compartilhado antes da separação. Somente para consulta."
                : `Histórico compartilhado até ${new Intl.DateTimeFormat("pt-BR", {
                    dateStyle: "short",
                    timeZone: "America/Sao_Paulo",
                  }).format(archiveCutoff * 1000)}. Somente para consulta.`}
          </p>
        )}
        {isArchive && archiveError && (
          <p className="leaderboard-league-alert is-error" role="alert">
            {archiveError === "unavailable"
              ? "O Arquivo da República ainda está em preparação."
              : "Não foi possível consultar o Arquivo da República."}
          </p>
        )}
        {isRepublica && republicaLoadError && (
          <p className="leaderboard-league-alert is-error" role="alert">
            Não foi possível consultar os resultados da República.
          </p>
        )}
        {offlineFallback && (
          <div className="leaderboard-offline-banner">
            ⚠️{" "}
            {t(
              "Modo local offline: exibindo registros salvos apenas neste navegador.",
              "Local offline mode: showing records saved only in this browser."
            )}
          </div>
        )}

        {/* Scope Selector: General App Ranking vs User's Leagues */}
        {(!isRepublica || (isArchive && leagues.length > 0)) && (<div
          className="leaderboard-league-bar"
          role="group"
          aria-label={t("Seletor de Liga ou Ranking Geral", "League or Global Ranking Selector")}
          data-testid="leaderboard-league-bar"
        >
          <span className="leaderboard-season-label">
            🛡️ {t("Escopo:", "Scope:")}
          </span>
          <div className="leaderboard-season-pills">
            <button
              type="button"
              className={`leaderboard-season-pill ${
                selectedLeagueId === null ? "active" : ""
              }`}
              data-testid="leaderboard-scope-global"
              aria-pressed={selectedLeagueId === null}
              onClick={() => setSelectedLeagueId(null)}
            >
              🌍 {t("Ranking Geral", "Global Ranking")}
            </button>
            {leagues.map((lg) => {
              const isSelected = selectedLeagueId === lg.id;
              return (
                <button
                  key={lg.id}
                  type="button"
                  className={`leaderboard-season-pill leaderboard-league-pill ${
                    isSelected ? "active" : ""
                  }`}
                  data-testid={`leaderboard-scope-league-${lg.id}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedLeagueId(lg.id);
                    setRenamingLeague(false);
                  }}
                >
                  🏆 {lg.name}
                  <span className="leaderboard-league-count">
                    {lg.member_count}/{lg.max_members}
                  </span>
                </button>
              );
            })}
            {!isRepublica && currentUsername && (
              <button
                type="button"
                className={`leaderboard-season-pill leaderboard-league-manage-btn ${
                  manageLeaguesOpen ? "active" : ""
                }`}
                data-testid="leaderboard-manage-leagues-btn"
                onClick={() => {
                  setManageLeaguesOpen((prev) => !prev);
                  setLeagueError("");
                  setLeagueNotice("");
                }}
              >
                {manageLeaguesOpen
                  ? t("✕ Fechar Ligas", "✕ Close Leagues")
                  : t("+ Nova / Entrar em Liga", "+ New / Join League")}
              </button>
            )}
          </div>
        </div>)}

        {leagueError && (
          <div className="leaderboard-league-alert is-error" role="alert">
            ⚠️ {leagueError}
          </div>
        )}
        {leagueNotice && (
          <div className="leaderboard-league-alert is-success" role="status">
            ✅ {leagueNotice}
          </div>
        )}

        {!isRepublica && manageLeaguesOpen && currentUsername && (
          <div
            className="leaderboard-league-manager"
            data-testid="leaderboard-league-manager"
          >
            <div className="leaderboard-league-manager__col">
              <h4>🏆 {t("Criar Nova Liga (2 a 4 jogadores)", "Create New League (2–4 players)")}</h4>
              <input
                type="text"
                className="leaderboard-league-input"
                placeholder={t("Nome da liga (ex.: Mesa dos 4)", "League name (e.g., Friday Crew)")}
                maxLength={64}
                value={newLeagueName}
                onChange={(e) => setNewLeagueName(e.target.value)}
                data-testid="new-league-name-input"
              />
              {friends.length > 0 && (
                <div className="leaderboard-league-friends-picker">
                  <small>{t("Adicionar amigos (até 3):", "Add friends (up to 3):")}</small>
                  <div className="leaderboard-league-friends-chips">
                    {friends.map((fr) => {
                      const picked = selectedFriendsForLeague.includes(fr.username);
                      return (
                        <button
                          key={fr.username}
                          type="button"
                          className={`leaderboard-friend-chip ${picked ? "selected" : ""}`}
                          onClick={() =>
                            setSelectedFriendsForLeague((prev) =>
                              picked
                                ? prev.filter((u) => u !== fr.username)
                                : prev.length < 3
                                  ? [...prev, fr.username]
                                  : prev
                            )
                          }
                        >
                          {picked ? "✓ " : "+ "}
                          {fr.display_name} (@{fr.username})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <input
                type="text"
                className="leaderboard-league-input"
                placeholder={t(
                  "Ou digite @usuários separados por vírgula (opcional)",
                  "Or type @usernames separated by commas (optional)"
                )}
                value={extraMemberInput}
                onChange={(e) => setExtraMemberInput(e.target.value)}
                data-testid="new-league-members-input"
              />
              <Button
                size="small"
                variant="contained"
                disabled={leagueBusy}
                onClick={handleCreateLeague}
                className="leaderboard-league-primary-btn"
                data-testid="create-league-submit-btn"
              >
                {leagueBusy
                  ? t("Criando...", "Creating...")
                  : t("Criar Liga", "Create League")}
              </Button>
            </div>

            <div className="leaderboard-league-manager__col">
              <h4>🔑 {t("Entrar com Código de Convite", "Join with Invite Code")}</h4>
              <p className="leaderboard-league-hint">
                {t(
                  "Recebeu um código (ex.: LG-7K3M2A) de um amigo? Digite abaixo para entrar na liga.",
                  "Got an invite code (e.g. LG-7K3M2A) from a friend? Enter it below to join."
                )}
              </p>
              <div className="leaderboard-league-inline-form">
                <input
                  type="text"
                  className="leaderboard-league-input"
                  placeholder="LG-XXXXXX"
                  maxLength={16}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  data-testid="join-league-code-input"
                />
                <Button
                  size="small"
                  variant="outlined"
                  disabled={leagueBusy || !joinCodeInput.trim()}
                  onClick={handleJoinLeague}
                  className="leaderboard-league-secondary-btn"
                  data-testid="join-league-submit-btn"
                >
                  {t("Entrar", "Join")}
                </Button>
              </div>
            </div>
          </div>
        )}

        {selectedLeague && !isArchive && (
          <div
            className="leaderboard-league-card"
            data-testid="leaderboard-selected-league-card"
          >
            <div className="leaderboard-league-card__top">
              <div className="leaderboard-league-card__title">
                {renamingLeague ? (
                  <div className="leaderboard-league-inline-form">
                    <input
                      type="text"
                      className="leaderboard-league-input"
                      value={renameInput}
                      maxLength={64}
                      onChange={(e) => setRenameInput(e.target.value)}
                    />
                    <Button
                      size="small"
                      variant="contained"
                      disabled={leagueBusy}
                      onClick={handleRenameSelected}
                    >
                      {t("Salvar", "Save")}
                    </Button>
                    <Button
                      size="small"
                      onClick={() => setRenamingLeague(false)}
                    >
                      {t("Cancelar", "Cancel")}
                    </Button>
                  </div>
                ) : (
                  <>
                    <strong>🏆 {selectedLeague.name}</strong>
                    {selectedLeague.is_owner && (
                      <button
                        type="button"
                        className="leaderboard-league-tiny-btn"
                        onClick={() => {
                          setRenameInput(selectedLeague.name);
                          setRenamingLeague(true);
                        }}
                      >
                        ✏️ {t("Renomear", "Rename")}
                      </button>
                    )}
                  </>
                )}
              </div>

              <div className="leaderboard-league-card__code">
                <span>
                  {t("Código:", "Code:")}{" "}
                  <strong>{selectedLeague.invite_code}</strong>
                </span>
                <button
                  type="button"
                  className="leaderboard-league-tiny-btn"
                  onClick={() => handleCopyInviteCode(selectedLeague.invite_code)}
                >
                  {copiedCode ? t("✅ Copiado", "✅ Copied") : t("📋 Copiar", "📋 Copy")}
                </button>
              </div>
            </div>

            <div className="leaderboard-league-members-row">
              {selectedLeague.members.map((m) => (
                <span key={m.username} className="leaderboard-league-member-chip">
                  <PlayerAvatar
                    config={m.avatar_config || undefined}
                    username={m.username}
                    size={20}
                  />
                  <span>{m.display_name}</span>
                  {m.role === "OWNER" && <small>★</small>}
                  {selectedLeague.is_owner && m.username !== currentUsername && (
                    <button
                      type="button"
                      className="leaderboard-league-remove-btn"
                      title={t("Remover da liga", "Remove from league")}
                      onClick={() =>
                        handleRemoveMember(selectedLeague.id, m.username)
                      }
                    >
                      ×
                    </button>
                  )}
                </span>
              ))}
              {selectedLeague.is_owner &&
                selectedLeague.member_count < selectedLeague.max_members && (
                  <div className="leaderboard-league-add-inline">
                    <input
                      type="text"
                      className="leaderboard-league-input leaderboard-league-input--sm"
                      placeholder={t("+ @usuário", "+ @username")}
                      value={addMemberInput}
                      onChange={(e) => setAddMemberInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="leaderboard-league-tiny-btn"
                      disabled={leagueBusy || !addMemberInput.trim()}
                      onClick={handleAddMemberToSelected}
                    >
                      {t("Adicionar", "Add")}
                    </button>
                  </div>
                )}
            </div>

            <p className="leaderboard-league-rule-note">
              🔒{" "}
              {t(
                `Partidas desta liga exigem todos os ${selectedLeague.member_count} membros presentes na sala (e também somam no Ranking Geral).`,
                `Matches in this league require all ${selectedLeague.member_count} members seated in the room (and also count toward the Global Ranking).`
              )}
            </p>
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
                    {season.is_active && !isArchive && (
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

        {!isArchive && <p className="leaderboard-scope-note">
          {isRepublica
            ? tab === "history"
              ? "Partidas da República na temporada selecionada."
              : "O ranking reúne as partidas ranqueadas da República."
            : selectedLeague
            ? tab === "history"
              ? t(
                  `ℹ️ Exibindo apenas partidas ranqueadas da ${selectedLeague.name} na temporada selecionada.`,
                  `ℹ️ Showing ranked matches from ${selectedLeague.name} in the selected season.`
                )
              : t(
                  `ℹ️ Ranking exclusivo da ${selectedLeague.name}. Partidas amistosas não contam.`,
                  `ℹ️ Exclusive ranking for ${selectedLeague.name}. Friendly matches do not count.`
                )
            : tab === "history"
              ? t(
                  "ℹ️ O histórico exibe partidas Solo, Multiplayer (incluindo todas as ligas) e Amistosas da temporada selecionada.",
                  "ℹ️ History shows Solo, Multiplayer (across all leagues), and Friendly matches in the selected season."
                )
              : t(
                  "ℹ️ O Ranking Geral soma todas as partidas Multiplayer ranqueadas (de todas as ligas + salas abertas). Partidas amistosas não contam.",
                  "ℹ️ Global Ranking aggregates all ranked Multiplayer matches (across all leagues + open rooms). Friendly matches do not count."
                )}
        </p>}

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
                        {m.is_ranked === false
                          ? t("🤝 Amistosa (sem ranking)", "🤝 Friendly (unranked)")
                          : m.league_name
                            ? `🏆 ${m.league_name}`
                            : m.mode === "MULTIPLAYER"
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
