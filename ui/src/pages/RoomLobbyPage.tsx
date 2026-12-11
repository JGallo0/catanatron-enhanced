import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button } from "@mui/material";
import { GridLoader } from "react-spinners";
import {
  closeRoom,
  fetchCurrentAccount,
  getRoom,
  getSavedAccount,
  joinRoom,
  leaveResumeRoom,
  leaveRoom,
  resumeRoomGame,
  saveGameRoomCode,
  startRoomGame,
  type PlayerAccount,
} from "../utils/apiClient";
import type { Color, RoomState } from "../utils/api.types";
import { getPlayerColorMeta } from "../config/assetRegistry";
import {
  getGuestProfile,
  localizeGuestDisplayName,
  type GuestProfile,
} from "../config/avatarCatalog";
import {
  getOpenSeatLabel,
  isOfficialBotName,
  localizeSeatLabel,
  pickBotNameDeterministic,
  resolveSeatAvatarProps,
} from "../config/botCatalog";
import { useLanguage } from "../i18n";
import LanguageToggle from "../components/LanguageToggle";
import PlayerAvatar from "../components/PlayerAvatar";
import AvatarStudioModal from "../components/AvatarStudioModal";
import {
  StageEmoteBar,
  StageEmoteBubble,
} from "../components/avatar3d/StageEmoteControls";
import {
  computeAimDirection,
  useSharedStageRealtime,
  type StageTargetOption,
} from "../hooks/useSharedStageRealtime";
import { getSavedGameSeat, saveGameSeat } from "../utils/seatStorage";

import "./RoomLobbyPage.scss";

const LazyAvatar3DCanvas = lazy(
  () => import("../components/avatar3d/Avatar3DCanvas")
);

function getStoredToken(roomCode: string): string | null {
  try {
    return (
      localStorage.getItem(`catan_room_token_${roomCode.toUpperCase()}`) ||
      getSavedAccount()?.auth_token ||
      null
    );
  } catch {
    return null;
  }
}

function saveStoredToken(roomCode: string, token: string) {
  try {
    localStorage.setItem(`catan_room_token_${roomCode.toUpperCase()}`, token);
  } catch {
    // ignore storage errors
  }
}

export { getSavedGameSeat, saveGameSeat };

export default function RoomLobbyPage() {
  const { language, t } = useLanguage();
  const colorMeta = getPlayerColorMeta(language);
  const openSeatLabel = getOpenSeatLabel(language);

  const { roomCode = "" } = useParams();
  const navigate = useNavigate();

  const [room, setRoom] = useState<RoomState | null>(null);
  const isRepublica = room?.edition === "republica";
  const lobbyPath = isRepublica ? "/republica" : "/";
  const [playerName, setPlayerName] = useState(() => {
    const saved = getSavedAccount();
    if (saved?.display_name) return saved.display_name;
    const guest = getGuestProfile();
    if (guest.customized && guest.display_name) {
      return localizeGuestDisplayName(guest.display_name, language);
    }
    return localStorage.getItem("catan_player_name") || t("Jogador", "Player");
  });
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [claimingColor, setClaimingColor] = useState<Color | "AUTO" | null>(null);
  const [roomGone, setRoomGone] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [closingRoom, setClosingRoom] = useState(false);
  const [leavingRoom, setLeavingRoom] = useState(false);
  const [account, setAccount] = useState<PlayerAccount | null>(() =>
    getSavedAccount()
  );
  const [guestProfile, setGuestProfile] = useState<GuestProfile>(() =>
    getGuestProfile()
  );
  const [avatarStudioOpen, setAvatarStudioOpen] = useState(false);
  const roomEpochRef = useRef(0);
  const isPausedRef = useRef(false);
  isPausedRef.current = room?.status === "PAUSED";

  useEffect(() => {
    return () => {
      if (isPausedRef.current && roomCode) {
        leaveResumeRoom(roomCode, getStoredToken(roomCode));
      }
    };
  }, [roomCode]);

  useEffect(() => {
    fetchCurrentAccount()
      .then((acct) => {
        if (acct) {
          setAccount(acct);
          setPlayerName((prev) =>
            prev === "Jogador" || !prev.trim() ? acct.display_name : prev
          );
        }
      })
      .catch(() => {});
  }, []);

  const fetchRoomState = useCallback(async () => {
    if (!roomCode || roomGone || closingRoom) return;
    const startEpoch = roomEpochRef.current;
    try {
      const data = await getRoom(roomCode, getStoredToken(roomCode));
      if (startEpoch !== roomEpochRef.current) return;
      setRoom(data);
      setError("");
      if (data.status === "IN_PROGRESS" && data.game_id) {
        saveGameSeat(data.game_id, data.my_color);
        saveGameRoomCode(data.game_id, data.room_code);
        const query = data.my_color ? `?seat=${data.my_color}` : "";
        navigate(`/games/${data.game_id}${query}`);
      }
    } catch (err: any) {
      if (startEpoch !== roomEpochRef.current) return;
      if (err?.response?.status === 404 || err?.response?.status === 410) {
        setRoom(null);
        setRoomGone(true);
      }
      setError(
        err?.response?.data?.description ||
          (err?.response?.status === 404 || err?.response?.status === 410
            ? t("Sala não encontrada ou encerrada.", "Room not found or closed.")
            : t("A sala está temporariamente indisponível. Tentando reconectar.", "The room is temporarily unavailable. Reconnecting."))
      );
    }
  }, [roomCode, roomGone, closingRoom, navigate, t]);

  useEffect(() => {
    if (!roomCode || roomGone || closingRoom) return;
    fetchRoomState();
    const interval = setInterval(fetchRoomState, 1500);
    return () => clearInterval(interval);
  }, [roomCode, roomGone, closingRoom, fetchRoomState]);

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/rooms/${roomCode.toUpperCase()}`
      : `/rooms/${roomCode.toUpperCase()}`;

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const handleClaimSeat = async (preferredColor?: Color) => {
    if (!roomCode) return;
    roomEpochRef.current += 1;
    setClaimingColor(preferredColor ?? "AUTO");
    try {
      setError("");
      const cleanName = playerName.trim() || t("Amigo", "Friend");
      localStorage.setItem("catan_player_name", cleanName);
      const res = await joinRoom(roomCode, {
        playerName: cleanName,
        preferredColor,
        token: getStoredToken(roomCode),
      });
      saveStoredToken(roomCode, res.seat_token);
      setRoom(res.room);
    } catch (err: any) {
      setError(
        err?.response?.data?.description ||
          t(
            "Não foi possível ocupar este assento.",
            "Could not claim this seat."
          )
      );
    } finally {
      setClaimingColor(null);
    }
  };

  const handleStartGame = async () => {
    if (!room || !room.is_host) return;
    try {
      setStarting(true);
      const res = await startRoomGame(
        room.room_code,
        getStoredToken(room.room_code)
      );
      saveGameSeat(res.game_id, res.room.my_color);
      saveGameRoomCode(res.game_id, res.room.room_code || room.room_code);
      const query = res.room.my_color ? `?seat=${res.room.my_color}` : "";
      navigate(`/games/${res.game_id}${query}`);
    } catch (err: any) {
      setStarting(false);
      setError(
        err?.response?.data?.description ||
          t("Erro ao iniciar a partida.", "Failed to start match.")
      );
    }
  };

  const handleResumeGame = async () => {
    if (!room || !room.is_host) return;
    try {
      setStarting(true);
      setError("");
      const res = await resumeRoomGame(
        room.room_code,
        getStoredToken(room.room_code)
      );
      isPausedRef.current = false;
      saveGameSeat(res.game_id, res.room.my_color);
      saveGameRoomCode(res.game_id, res.room.room_code || room.room_code);
      const query = res.room.my_color ? `?seat=${res.room.my_color}` : "";
      navigate(`/games/${res.game_id}${query}`);
    } catch (err: any) {
      setStarting(false);
      setError(
        err?.response?.data?.description ||
          t("Erro ao retomar a partida.", "Failed to resume match.")
      );
    }
  };

  const handleCloseRoom = async () => {
    if (!room) return;
    try {
      setClosingRoom(true);
      setError("");
      await closeRoom(room.room_code, getStoredToken(room.room_code));
      setRoomGone(true);
      navigate(lobbyPath);
    } catch (err: any) {
      if (err?.response?.status === 404 || err?.response?.status === 410) {
        setRoomGone(true);
        navigate(lobbyPath);
        return;
      }
      setClosingRoom(false);
      setConfirmCloseOpen(false);
      setError(
        err?.response?.data?.description ||
          err?.message ||
          t("Não foi possível encerrar a sala.", "Could not close the room.")
      );
    }
  };

  const handleLeaveRoom = async () => {
    if (!room) return;
    try {
      setLeavingRoom(true);
      setError("");
      await leaveRoom(room.room_code, getStoredToken(room.room_code));
      navigate(lobbyPath);
    } catch (err: any) {
      if (err?.response?.status === 404 || err?.response?.status === 410) {
        setRoomGone(true);
        navigate(lobbyPath);
        return;
      }
      setLeavingRoom(false);
      setError(
        err?.response?.data?.description ||
          err?.message ||
          t("Não foi possível sair da sala.", "Could not leave the room.")
      );
    }
  };

  const normalizedCode = roomCode.toUpperCase();
  const {
    connected: stageConnected,
    orbitBySeat,
    emoteBySeat,
    selectedTargetSeat,
    setSelectedTargetSeat,
    onCooldown: emoteOnCooldown,
    handleSeatOrbitChange,
    triggerEmote,
  } = useSharedStageRealtime({
    topic: room && !isRepublica && normalizedCode ? `stage:lobby:${normalizedCode}` : null,
    mySeatColor: room?.my_color ?? null,
    myDisplayName: account?.display_name ?? playerName,
    enabled: Boolean(room && !isRepublica && normalizedCode),
  });

  if (!room && !error) {
    return (
      <div
        className="room-lobby-page room-lobby-stage room-lobby-stage--centered"
        data-testid="room-lobby-stage"
      >
        <GridLoader color="#FACC15" size={60} />
      </div>
    );
  }

  const isPausedRoom = room?.status === "PAUSED";
  const leagueInfo = room?.league_info ?? null;
  const isFriendlyRoom = Boolean(room?.config?.is_friendly);
  const leagueBlockedFromStarting = Boolean(
    !isPausedRoom && leagueInfo && !leagueInfo.all_members_seated
  );
  const hasOpenHumanSlot = Boolean(
    room?.seats.some((seat) => seat.player_key === "HUMAN" && !seat.claimed)
  );
  const humanSeats = room?.seats.filter((seat) => !seat.is_bot) ?? [];
  const presentHumansCount = humanSeats.filter((seat) =>
    Boolean(seat.resume_present)
  ).length;
  const allHumansPresent = Boolean(
    isPausedRoom &&
      (room?.all_humans_present ??
        (humanSeats.length > 0 && presentHumansCount === humanSeats.length))
  );
  const missingHumanNames = humanSeats
    .filter((seat) => !seat.resume_present)
    .map((seat) =>
      localizeGuestDisplayName(
        localizeSeatLabel(seat.player_name, language),
        language
      )
    );

  const visualSeatOrder = (room?.seats ?? []).map((s) => s.color);
  const lobbyTargetOptions: StageTargetOption[] = [];
  for (const [idx, seat] of (room?.seats ?? []).entries()) {
    const isOpen = seat.player_key === "HUMAN" && !seat.claimed;
    if (seat.is_me || isOpen) continue;
    const pal = colorMeta[seat.color] || {
      label: seat.color,
      primary: "#94a3b8",
    };
    const labelName = seat.is_bot
      ? isRepublica || isOfficialBotName(seat.player_name)
        ? seat.player_name
        : pickBotNameDeterministic(idx, seat.color)
      : localizeGuestDisplayName(
          localizeSeatLabel(seat.player_name, language),
          language
        );
    lobbyTargetOptions.push({
      color: seat.color,
      name: labelName,
      colorHex: pal.primary,
      isBot: seat.is_bot,
    });
  }

  return (
    <div
      className="room-lobby-page room-lobby-stage"
      data-testid="room-lobby-stage"
    >
      <header className="room-lobby-topbar">
        <div className="room-lobby-topbar__left">
          <Link to={lobbyPath} className="room-lobby-back">
            ← {t("Voltar", "Back")}
          </Link>
          <span className="room-lobby-code-pill">
            {t(`Sala #${normalizedCode}`, `Room #${normalizedCode}`)}
          </span>
        </div>

        <div className="room-lobby-topbar__brand">
          <span className="room-lobby-brand-title">
            {isRepublica ? "Mesa da República" : "RULE THE ISLE"}
          </span>
          <small className="room-lobby-brand-sub">
            {isPausedRoom
              ? t(
                  `💾 Sala de Retomada • Turno ${room?.saved_info?.num_turns ?? 0}`,
                  `💾 Resume Room • Turn ${room?.saved_info?.num_turns ?? 0}`
                )
              : t("Lobby Pré-Partida", "Pre-Match Lobby")}
          </small>
        </div>

        <div className="room-lobby-topbar__actions">
          <LanguageToggle compact />
          {room &&
            room.is_host &&
            (confirmCloseOpen ? (
              <div
                className="room-lobby-confirm-close"
                role="group"
                aria-label={t(
                  `Confirmar encerramento da sala ${room.room_code}`,
                  `Confirm closing room ${room.room_code}`
                )}
              >
                <Button
                  size="small"
                  variant="contained"
                  color="error"
                  className="room-lobby-confirm-btn"
                  disabled={closingRoom}
                  onClick={handleCloseRoom}
                >
                  {closingRoom
                    ? t("Encerrando...", "Closing...")
                    : t("Confirmar", "Confirm")}
                </Button>
                <Button
                  size="small"
                  variant="text"
                  className="room-lobby-cancel-btn"
                  disabled={closingRoom}
                  onClick={() => setConfirmCloseOpen(false)}
                >
                  {t("Cancelar", "Cancel")}
                </Button>
              </div>
            ) : (
              <Button
                size="small"
                variant="outlined"
                color="error"
                className="room-lobby-close-btn"
                onClick={() => setConfirmCloseOpen(true)}
              >
                🗑️ {t("Encerrar Sala", "Close Room")}
              </Button>
            ))}
          {room &&
            !room.is_host &&
            room.my_color &&
            room.status === "WAITING" && (
              <Button
                size="small"
                variant="outlined"
                className="room-lobby-leave-btn"
                disabled={leavingRoom}
                onClick={handleLeaveRoom}
              >
                {leavingRoom
                  ? t("Saindo...", "Leaving...")
                  : t("🚪 Sair da Sala", "🚪 Leave Room")}
              </Button>
            )}
        </div>
      </header>

      {error && (
        <div
          className={
            room
              ? "room-lobby-error room-lobby-error--floating"
              : "room-lobby-error-panel"
          }
          role="alert"
        >
          <div className="room-lobby-error">{error}</div>
          {!room && (
            <Link to="/" className="room-lobby-back room-lobby-back--cta">
              ← {t("Voltar para o Início", "Back to Home")}
            </Link>
          )}
        </div>
      )}

      {room && (
        <>
          {!isPausedRoom && leagueInfo && (
            <div
              className={`lobby-resume-banner lobby-league-banner ${
                leagueInfo.all_members_seated ? "is-ready" : "is-waiting"
              }`}
              data-testid="lobby-league-banner"
              role="status"
            >
              <span className="lobby-resume-banner__title">
                🏆 {leagueInfo.name} ({leagueInfo.seated_count}/
                {leagueInfo.member_count})
              </span>
              <span className="lobby-resume-banner__presence">
                {leagueInfo.all_members_seated
                  ? t(
                      "✅ Todos os membros da liga estão na sala! Prontos para iniciar.",
                      "✅ All league members are seated! Ready to start."
                    )
                  : t(
                      `🔒 Aguardando membros da liga: ${leagueInfo.missing_members.join(", ")}. (Se alguém faltar, crie uma nova liga ou jogue uma Partida Amistosa.)`,
                      `🔒 Waiting for league members: ${leagueInfo.missing_members.join(", ")}. (If someone can't play, create a new league or play a Friendly Match.)`
                    )}
              </span>
            </div>
          )}

          {!isPausedRoom && !leagueInfo && isFriendlyRoom && (
            <div
              className="lobby-resume-banner lobby-friendly-banner"
              data-testid="lobby-friendly-banner"
              role="status"
            >
              <span className="lobby-resume-banner__title">
                🤝 {t("Partida Amistosa", "Friendly Match")}
              </span>
              <span className="lobby-resume-banner__presence">
                {t(
                  "Esta partida não conta pontos, vitórias nem títulos no Ranking Geral ou em Ligas.",
                  "This match does not count points, wins, or titles in the Global Ranking or Leagues."
                )}
              </span>
            </div>
          )}

          {isPausedRoom && (
            <div
              className={`lobby-resume-banner ${
                allHumansPresent ? "is-ready" : "is-waiting"
              }`}
              data-testid="lobby-resume-banner"
              role="status"
            >
              <span className="lobby-resume-banner__title">
                💾{" "}
                {room.saved_info?.saved_by_name
                  ? t(
                      `Partida salva por ${room.saved_info.saved_by_name} (Turno ${room.saved_info.num_turns ?? 0})`,
                      `Match saved by ${room.saved_info.saved_by_name} (Turn ${room.saved_info.num_turns ?? 0})`
                    )
                  : t(
                      `Partida salva (Turno ${room.saved_info?.num_turns ?? 0})`,
                      `Saved match (Turn ${room.saved_info?.num_turns ?? 0})`
                    )}
              </span>
              <span className="lobby-resume-banner__presence">
                {allHumansPresent
                  ? t(
                      `✅ Todos os jogadores humanos estão na sala (${presentHumansCount}/${humanSeats.length})!`,
                      `✅ All human players are in the room (${presentHumansCount}/${humanSeats.length})!`
                    )
                  : t(
                      `⏳ Humanos na sala: ${presentHumansCount}/${humanSeats.length} • Aguardando: ${missingHumanNames.join(", ")}`,
                      `⏳ Humans in room: ${presentHumansCount}/${humanSeats.length} • Waiting for: ${missingHumanNames.join(", ")}`
                    )}
              </span>
            </div>
          )}

          <main className="lobby-stage-window">
            <div
              className="lobby-hero-lineup"
              style={
                { "--seat-count": room.seats.length } as React.CSSProperties
              }
            >
              {room.seats.map((seat, idx) => {
                const palette = colorMeta[seat.color];
                const isOpenHuman =
                  seat.player_key === "HUMAN" && !seat.claimed;
                const displaySeatName = seat.is_bot
                  ? isRepublica || isOfficialBotName(seat.player_name)
                    ? seat.player_name
                    : pickBotNameDeterministic(idx)
                  : isOpenHuman
                    ? openSeatLabel
                    : localizeGuestDisplayName(
                        localizeSeatLabel(seat.player_name, language),
                        language
                      );

                const resolvedAvatar = !isOpenHuman
                  ? resolveSeatAvatarProps({
                      edition: room.edition,
                      color: seat.color,
                      isBot: seat.is_bot,
                      seatIndex: idx,
                      seatName: displaySeatName,
                      seatAvatar: {
                        seat_kind:
                          seat.seat_kind ||
                          (seat.is_bot
                            ? "BOT"
                            : seat.username
                              ? "USER"
                              : "GUEST"),
                        username: seat.username ?? null,
                        avatar_config: seat.avatar_config,
                      },
                      isMySeat: seat.is_me,
                      accountAvatar: account?.avatar_config,
                      accountUsername: account?.username,
                      guestCustomAvatar: guestProfile.customized
                        ? guestProfile.avatar_config
                        : undefined,
                    })
                  : null;

                const seatRoleText = seat.is_bot
                  ? t("🤖 Bot", "🤖 Bot")
                  : isOpenHuman
                    ? t("🔓 Livre", "🔓 Open")
                    : seat.is_me
                      ? t("★ Você", "★ You")
                      : seat.seat_kind === "USER"
                        ? t("👤 Conta", "👤 Account")
                        : t("👤 Jogador", "👤 Player");

                const seatEmote = emoteBySeat[seat.color] ?? null;
                const seatAimDirection = seatEmote
                  ? computeAimDirection(
                      visualSeatOrder,
                      seat.color,
                      seatEmote.partnerSeatColor
                    )
                  : 0;
                const isSelectedTarget =
                  Boolean(selectedTargetSeat) &&
                  selectedTargetSeat === seat.color;
                const isTargetHit = seatEmote?.role === "target";

                return (
                  <div
                    key={seat.color}
                    className={`lobby-lineup-slot ${
                      seat.is_me ? "lobby-lineup-slot--me" : ""
                    } ${isOpenHuman ? "lobby-lineup-slot--open" : ""} ${
                      isSelectedTarget ? "stage-emote-target-selected" : ""
                    } ${isTargetHit ? "stage-emote-target-hit" : ""}`}
                    data-testid={`lobby-hero-card-${seat.color}`}
                    style={
                      { "--seat-color": palette.primary } as React.CSSProperties
                    }
                  >
                    <div className="lobby-lineup-slot__stage">
                      {seatEmote && (
                        <StageEmoteBubble
                          emoteId={seatEmote.id}
                          nonce={seatEmote.nonce}
                          language={language}
                          context="lobby"
                          role={seatEmote.role}
                          targetName={seatEmote.targetName}
                        />
                      )}
                      {resolvedAvatar ? (
                        <Suspense
                          fallback={
                            <div
                              className="lobby-lineup-slot__suspense"
                              aria-hidden="true"
                            >
                              <PlayerAvatar
                                config={resolvedAvatar.config ?? {}}
                                username={resolvedAvatar.username}
                                size={92}
                                testId={`lobby-seat-suspense-${idx}`}
                              />
                            </div>
                          }
                        >
                          <LazyAvatar3DCanvas
                            config={resolvedAvatar.config ?? {}}
                            username={resolvedAvatar.username}
                            mode="hero"
                            backgroundMode="transparent"
                            cameraFocus="full"
                            interactive={true}
                            fallbackSize={92}
                            fallbackTestId={`lobby-seat-fallback-${idx}`}
                            activeEmote={
                              seatEmote
                                ? {
                                    id: seatEmote.id,
                                    nonce: seatEmote.nonce,
                                    role: seatEmote.role,
                                    aimDirection: seatAimDirection,
                                  }
                                : null
                            }
                            syncedAngles={orbitBySeat[seat.color] ?? null}
                            onOrbitChange={
                              seat.is_me
                                ? (angles) =>
                                    handleSeatOrbitChange(seat.color, angles)
                                : undefined
                            }
                          />
                        </Suspense>
                      ) : (
                        <div className="lobby-open-pedestal">
                          <span
                            className="lobby-open-pedestal__icon"
                            style={{
                              borderColor: palette.primary,
                              color: palette.primary,
                            }}
                          >
                            ➕
                          </span>
                          <strong>{t("Vaga Aberta", "Open Slot")}</strong>
                          <small>
                            {t(
                              "Espaço reservado para amigo",
                              "Reserved spot for a friend"
                            )}
                          </small>
                          {room.status === "WAITING" && (
                            <Button
                              variant="contained"
                              size="small"
                              className="lobby-seat-claim-btn"
                              disabled={claimingColor === seat.color}
                              onClick={() => handleClaimSeat(seat.color)}
                            >
                              {claimingColor === seat.color
                                ? t("Entrando...", "Joining...")
                                : t("🪑 Sentar Aqui", "🪑 Take Seat")}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="lobby-lineup-pill">
                      <div className="lobby-lineup-pill__top">
                        <span
                          className="lobby-lineup-pill__dot"
                          style={{ backgroundColor: palette.primary }}
                        />
                        <strong className="lobby-lineup-pill__name">
                          {displaySeatName}
                        </strong>
                      </div>
                      <div className="lobby-lineup-pill__meta">
                        <span className="lobby-lineup-pill__color">
                          {palette.label}
                        </span>
                        <span className="lobby-lineup-pill__role">
                          {seatRoleText}
                        </span>
                      </div>
                      {isPausedRoom && (
                        <div className="lobby-lineup-pill__resume-row">
                          <span
                            className={`lobby-resume-presence-pill ${
                              seat.resume_present ? "is-online" : "is-away"
                            }`}
                            data-testid={`lobby-resume-presence-${seat.color}`}
                          >
                            {seat.is_bot
                              ? t("🤖 Pronto", "🤖 Ready")
                              : seat.resume_present
                                ? t("🟢 Na sala", "🟢 In room")
                                : t("⏳ Aguardando", "⏳ Waiting")}
                          </span>
                          {typeof (seat.victory_points ?? room.saved_info?.vps_by_color?.[seat.color]) === "number" && (
                            <span className="lobby-resume-vp-pill">
                              🏆{" "}
                              {seat.victory_points ??
                                room.saved_info?.vps_by_color?.[seat.color]}{" "}
                              {t("PV", "VP")}
                            </span>
                          )}
                        </div>
                      )}
                      {isPausedRoom &&
                        !room.my_color &&
                        !seat.is_bot &&
                        (seat.seat_kind || "GUEST") === "GUEST" &&
                        !seat.resume_present && (
                          <Button
                            size="small"
                            variant="contained"
                            className="lobby-seat-claim-btn"
                            disabled={claimingColor === seat.color}
                            onClick={() => handleClaimSeat(seat.color)}
                          >
                            {claimingColor === seat.color
                              ? t("Entrando...", "Joining...")
                              : t("🪑 Reassumir Assento", "🪑 Reclaim Seat")}
                          </Button>
                        )}
                      {seat.is_me && room.status === "WAITING" && (
                        <Button
                          size="small"
                          variant="outlined"
                          className="lobby-edit-avatar-btn"
                          onClick={() => setAvatarStudioOpen(true)}
                        >
                          🎨 {t("Editar Avatar", "Edit Avatar")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </main>

          <footer className="lobby-dock-wrap">
            {room.my_color && (
              <StageEmoteBar
                language={language}
                context="lobby"
                connected={stageConnected}
                onCooldown={emoteOnCooldown}
                targets={lobbyTargetOptions}
                selectedTargetColor={selectedTargetSeat}
                onSelectTarget={setSelectedTargetSeat}
                onTrigger={triggerEmote}
              />
            )}
            {!room.my_color &&
              hasOpenHumanSlot &&
              room.status === "WAITING" && (
                <div className="lobby-guest-join-pill">
                  <label htmlFor="player-nickname-input">
                    {t("Seu Nome:", "Your Name:")}
                  </label>
                  <input
                    id="player-nickname-input"
                    type="text"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder={t("Seu apelido...", "Your nickname...")}
                    maxLength={24}
                  />
                  <Button
                    variant="outlined"
                    size="small"
                    className="identity-save-btn"
                    disabled={claimingColor !== null}
                    onClick={() => handleClaimSeat()}
                  >
                    {claimingColor === "AUTO"
                      ? t("Entrando...", "Joining...")
                      : t("🪑 Ocupar Assento Livre", "🪑 Claim Open Seat")}
                  </Button>
                  <Button
                    variant="outlined"
                    size="small"
                    className="identity-avatar-btn"
                    onClick={() => setAvatarStudioOpen(true)}
                  >
                    🎨 {t("Editar Meu Avatar", "Edit My Avatar")}
                  </Button>
                </div>
              )}

            <div className="lobby-action-dock">
              <Button
                variant="outlined"
                className="invite-copy-btn"
                onClick={handleCopyInvite}
              >
                {copied
                  ? t("✅ Link Copiado!", "✅ Link Copied!")
                  : t("📋 Copiar Link", "📋 Copy Link")}
              </Button>

              {isPausedRoom ? (
                room.is_host ? (
                  <Button
                    variant="contained"
                    className="start-room-btn start-room-btn--resume"
                    data-testid="resume-room-btn"
                    disabled={starting || !allHumansPresent}
                    onClick={handleResumeGame}
                  >
                    {starting
                      ? t("Retomando Partida...", "Resuming Match...")
                      : allHumansPresent
                        ? t("▶ Continuar Partida", "▶ Resume Match")
                        : t(
                            `⏳ Aguardando Humanos (${presentHumansCount}/${humanSeats.length})`,
                            `⏳ Waiting for Humans (${presentHumansCount}/${humanSeats.length})`
                          )}
                  </Button>
                ) : (
                  <div className="lobby-waiting-host-note" role="status">
                    {allHumansPresent
                      ? t(
                          "✅ Todos presentes! Aguardando quem criou a sala continuar a partida...",
                          "✅ Everyone is here! Waiting for the host to resume the match..."
                        )
                      : t(
                          `⏳ Aguardando todos os jogadores humanos entrarem na sala (${presentHumansCount}/${humanSeats.length})...`,
                          `⏳ Waiting for all human players to join the room (${presentHumansCount}/${humanSeats.length})...`
                        )}
                  </div>
                )
              ) : room.is_host ? (
                <Button
                  variant="contained"
                  className="start-room-btn"
                  disabled={starting || leagueBlockedFromStarting}
                  onClick={handleStartGame}
                >
                  {starting
                    ? t("Iniciando Partida...", "Starting Match...")
                    : leagueBlockedFromStarting && leagueInfo
                      ? t(
                          `🔒 Aguardando Liga (${leagueInfo.seated_count}/${leagueInfo.member_count})`,
                          `🔒 Waiting for League (${leagueInfo.seated_count}/${leagueInfo.member_count})`
                        )
                      : t("🚀 Iniciar Partida", "🚀 Start Match")}
                </Button>
              ) : (
                <div className="lobby-waiting-host-note" role="status">
                  ⏳{" "}
                  {t(
                    "Aguardando quem criou a sala iniciar a partida...",
                    "Waiting for the room creator to start the match..."
                  )}
                </div>
              )}
            </div>
          </footer>
        </>
      )}

      <AvatarStudioModal
        open={avatarStudioOpen}
        onClose={() => setAvatarStudioOpen(false)}
        account={account}
        guestProfile={guestProfile}
        onSaved={async (updated) => {
          setAccount(updated);
          setPlayerName(updated.display_name);
          localStorage.setItem("catan_player_name", updated.display_name);
          if (room?.my_color && roomCode) {
            try {
              const res = await joinRoom(roomCode, {
                playerName: updated.display_name,
                preferredColor: room.my_color,
                token: getStoredToken(roomCode),
              });
              saveStoredToken(roomCode, res.seat_token);
              setRoom(res.room);
              return;
            } catch {
              // fallback to polling refresh
            }
          }
          fetchRoomState();
        }}
        onGuestSaved={async (saved) => {
          setGuestProfile(saved);
          setPlayerName(saved.display_name);
          if (room?.my_color && roomCode) {
            try {
              const res = await joinRoom(roomCode, {
                playerName: saved.display_name,
                preferredColor: room.my_color,
                token: getStoredToken(roomCode),
              });
              saveStoredToken(roomCode, res.seat_token);
              setRoom(res.room);
              return;
            } catch {
              // fallback to polling refresh
            }
          }
          fetchRoomState();
        }}
      />
    </div>
  );
}
