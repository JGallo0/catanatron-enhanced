import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@mui/material";
import VolumeUpIcon from "@mui/icons-material/VolumeUp";
import VolumeDownIcon from "@mui/icons-material/VolumeDown";
import VolumeOffIcon from "@mui/icons-material/VolumeOff";
import VictoryScreenOverlay from "../components/VictoryScreenOverlay";
import type { GameState } from "../utils/api.types";
import {
  DEFAULT_PLAYERS,
  closeRoom,
  fetchCurrentAccount,
  getAuthConfig,
  getPlayers,
  getRoom,
  getSavedAccount,
  leaveRoom,
  listActiveRooms,
  logoutAccount,
  saveGameRoomCode,
  type AuthConfig,
  type Edition,
  type PlayerAccount,
  type PlayerEntry,
} from "../utils/apiClient";
import { getSavedGameSeat, saveGameSeat } from "../utils/seatStorage";
import type { Color, RoomState } from "../utils/api.types";
import {
  getFrameLabel,
  getProgressionFrame,
  getGuestProfile,
  localizeGuestDisplayName,
  resolveAvatarConfig,
  type GuestProfile,
} from "../config/avatarCatalog";
import { useLanguage } from "../i18n";
import LanguageToggle from "../components/LanguageToggle";
import AudioSettingsPopover from "../components/AudioSettingsPopover";
import {
  enterLobbyAudioMode,
  getEffectsVolume,
  getMusicVolume,
  isLobbyMusicPlaying,
  subscribeAudioPreferences,
} from "../utils/gameAudio";
import LeaderboardModal from "../components/LeaderboardModal";
import PlayerAvatar from "../components/PlayerAvatar";
import AvatarStudioModal from "../components/AvatarStudioModal";
import AuthModal from "../components/home/AuthModal";
import MatchSetupModal, {
  type MatchSetupMode,
} from "../components/home/MatchSetupModal";
import OpenLobbyModal from "../components/home/OpenLobbyModal";
import FriendsModal from "../components/home/FriendsModal";
import { Users } from "lucide-react";

import "./HomePage.scss";

const LazyAvatar3DCanvas = lazy(
  () => import("../components/avatar3d/Avatar3DCanvas")
);

type RepublicaBotCatalog = typeof import("../config/republicaBotCatalog");

export default function HomePage({ edition = "ilha" }: { edition?: Edition }) {
  const { language, t } = useLanguage();
  const isRepublica = edition === "republica";
  const [canAccessRepublica, setCanAccessRepublica] = useState<boolean | null>(null);
  const [republicaBots, setRepublicaBots] = useState<RepublicaBotCatalog | "error" | null>(null);
  const [available, setAvailable] = useState<PlayerEntry[]>(DEFAULT_PLAYERS);
  const [account, setAccount] = useState<PlayerAccount | null>(() =>
    getSavedAccount()
  );
  const [guestProfile, setGuestProfile] = useState<GuestProfile>(() =>
    getGuestProfile()
  );
  const [authConfig, setAuthConfig] = useState<AuthConfig>({
    google_enabled: false,
    google_client_id: null,
  });
  const [activeRooms, setActiveRooms] = useState<RoomState[]>([]);

  const [setupMode, setSetupMode] = useState<MatchSetupMode>(null);
  const [openLobbyOpen, setOpenLobbyOpen] = useState(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState(false);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [avatarStudioOpen, setAvatarStudioOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authPromptBanner, setAuthPromptBanner] = useState<string | undefined>(
    undefined
  );
  const [audioAnchorEl, setAudioAnchorEl] = useState<HTMLElement | null>(null);
  const [audioLevels, setAudioLevels] = useState(() => ({
    music: isLobbyMusicPlaying() ? getMusicVolume() : 0,
    effects: getEffectsVolume(),
  }));

  const [hostName, setHostName] = useState(
    () =>
      getSavedAccount()?.display_name ||
      getGuestProfile().display_name ||
      localStorage.getItem("catan_player_name") ||
      "Anfitrião"
  );

  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isVictoryPreview = !isRepublica && searchParams.get("victoryPreview") === "1";

  const victoryPreviewState = useMemo<GameState | null>(() => {
    if (!isVictoryPreview) return null;
    const heroAvatar = resolveAvatarConfig(
      account?.avatar_config ?? guestProfile.avatar_config,
      hostName
    );
    const rolls: Array<[[Color, string, null], [number, number]]> = [
      [["RED", "ROLL", null], [1, 1]],
      [["BLUE", "ROLL", null], [1, 2]],
      [["ORANGE", "ROLL", null], [2, 1]],
      [["WHITE", "ROLL", null], [2, 2]],
      [["RED", "ROLL", null], [3, 1]],
      [["BLUE", "ROLL", null], [2, 2]],
      [["ORANGE", "ROLL", null], [2, 3]],
      [["WHITE", "ROLL", null], [3, 2]],
      [["RED", "ROLL", null], [4, 1]],
      [["BLUE", "ROLL", null], [1, 4]],
      [["ORANGE", "ROLL", null], [3, 3]],
      [["WHITE", "ROLL", null], [4, 2]],
      [["RED", "ROLL", null], [2, 4]],
      [["BLUE", "ROLL", null], [5, 1]],
      [["ORANGE", "ROLL", null], [3, 3]],
      [["WHITE", "ROLL", null], [4, 2]],
      [["RED", "ROLL", null], [5, 1]],
      [["BLUE", "ROLL", null], [3, 4]],
      [["ORANGE", "ROLL", null], [4, 3]],
      [["WHITE", "ROLL", null], [5, 2]],
      [["RED", "ROLL", null], [6, 1]],
      [["BLUE", "ROLL", null], [3, 4]],
      [["ORANGE", "ROLL", null], [4, 3]],
      [["WHITE", "ROLL", null], [2, 5]],
      [["RED", "ROLL", null], [5, 2]],
      [["BLUE", "ROLL", null], [4, 4]],
      [["ORANGE", "ROLL", null], [5, 3]],
      [["WHITE", "ROLL", null], [6, 2]],
      [["RED", "ROLL", null], [5, 3]],
      [["BLUE", "ROLL", null], [4, 4]],
      [["ORANGE", "ROLL", null], [6, 2]],
      [["WHITE", "ROLL", null], [5, 4]],
      [["RED", "ROLL", null], [6, 3]],
      [["BLUE", "ROLL", null], [4, 5]],
      [["ORANGE", "ROLL", null], [3, 6]],
      [["WHITE", "ROLL", null], [5, 5]],
      [["RED", "ROLL", null], [6, 4]],
      [["BLUE", "ROLL", null], [4, 6]],
      [["ORANGE", "ROLL", null], [6, 5]],
      [["WHITE", "ROLL", null], [5, 6]],
      [["RED", "ROLL", null], [6, 6]],
    ];
    return {
      tiles: [],
      adjacent_tiles: {},
      nodes: {},
      edges: [],
      bot_colors: ["BLUE", "WHITE", "ORANGE"],
      colors: ["RED", "BLUE", "WHITE", "ORANGE"],
      current_color: "RED",
      winning_color: "RED",
      current_prompt: "PLAY_TURN",
      is_initial_build_phase: false,
      robber_coordinate: [0, 0, 0],
      state_index: 999,
      seat_names: {
        RED: hostName || "Comandante Imperial",
        BLUE: "Duquesa Valéria",
        WHITE: "Almirante Kael",
        ORANGE: "Barão Thorne",
      },
      seat_avatars: {
        RED: {
          username: hostName || "Comandante Imperial",
          avatar_config: {
            ...heroAvatar,
            hat: "crown_gold",
            cape: "royal_mantle",
            outfit: "imperial_lord",
            handProp: "royal_scepter",
            aura: "sun_motes",
          },
        },
        BLUE: {
          username: "Duquesa Valéria",
          avatar_config: resolveAvatarConfig(
            {
              outfit: "captain",
              hat: "admiral_bicorne",
              cape: "navy_commander",
              handProp: "spyglass",
              hair: "royal_bun",
            },
            "Duquesa Valéria"
          ),
        },
        WHITE: {
          username: "Almirante Kael",
          avatar_config: resolveAvatarConfig(
            {
              outfit: "armor",
              hat: "helm",
              cape: "traveler_cloak",
              handProp: "cutlass",
              beard: "full",
            },
            "Almirante Kael"
          ),
        },
        ORANGE: {
          username: "Barão Thorne",
          avatar_config: resolveAvatarConfig(
            {
              outfit: "merchant",
              hat: "explorer",
              handProp: "trade_ledger",
              hair: "curly",
              pet: "parrot",
            },
            "Barão Thorne"
          ),
        },
      },
      player_state: {
        P0_ACTUAL_VICTORY_POINTS: 10,
        P0_VICTORY_POINTS: 10,
        P0_SETTLEMENTS_AVAILABLE: 2,
        P0_CITIES_AVAILABLE: 2,
        P0_ROADS_AVAILABLE: 6,
        P0_LONGEST_ROAD_LENGTH: 9,
        P0_PLAYED_KNIGHT: 2,
        P0_HAS_ROAD: true,
        P0_HAS_ARMY: false,
        P1_ACTUAL_VICTORY_POINTS: 8,
        P1_VICTORY_POINTS: 8,
        P1_SETTLEMENTS_AVAILABLE: 3,
        P1_CITIES_AVAILABLE: 2,
        P1_ROADS_AVAILABLE: 8,
        P1_LONGEST_ROAD_LENGTH: 6,
        P1_PLAYED_KNIGHT: 4,
        P1_HAS_ROAD: false,
        P1_HAS_ARMY: true,
        P2_ACTUAL_VICTORY_POINTS: 7,
        P2_VICTORY_POINTS: 7,
        P2_SETTLEMENTS_AVAILABLE: 2,
        P2_CITIES_AVAILABLE: 3,
        P2_ROADS_AVAILABLE: 9,
        P2_LONGEST_ROAD_LENGTH: 5,
        P2_PLAYED_KNIGHT: 2,
        P2_HAS_ROAD: false,
        P2_HAS_ARMY: false,
        P3_ACTUAL_VICTORY_POINTS: 6,
        P3_VICTORY_POINTS: 6,
        P3_SETTLEMENTS_AVAILABLE: 1,
        P3_CITIES_AVAILABLE: 3,
        P3_ROADS_AVAILABLE: 10,
        P3_LONGEST_ROAD_LENGTH: 4,
        P3_PLAYED_KNIGHT: 1,
        P3_HAS_ROAD: false,
        P3_HAS_ARMY: false,
      },
      action_records: rolls as any,
    } as unknown as GameState;
  }, [
    isVictoryPreview,
    account?.avatar_config,
    guestProfile.avatar_config,
    hostName,
  ]);

  const refreshRooms = useCallback(() => {
    if (isRepublica && !canAccessRepublica) return;
    const rooms = isRepublica
      ? listActiveRooms(account?.auth_token, "republica")
      : listActiveRooms(account?.auth_token);
    rooms.then(setActiveRooms).catch((error) => {
      if (isRepublica && [401, 403].includes(error?.response?.status)) {
        setCanAccessRepublica(false);
        setActiveRooms([]);
      }
    });
  }, [account?.auth_token, canAccessRepublica, isRepublica]);

  const handleCloseRoom = useCallback(
    async (roomCode: string) => {
      try {
        await closeRoom(roomCode);
      } catch (err: any) {
        if (err?.response?.status !== 404) {
          throw err;
        }
      }
      const clean = roomCode.trim().toUpperCase();
      setActiveRooms((prev) => prev.filter((r) => r.room_code !== clean));
      refreshRooms();
    },
    [refreshRooms]
  );

  const handleLeaveRoom = useCallback(
    async (roomCode: string) => {
      try {
        await leaveRoom(roomCode);
      } catch (err: any) {
        if (err?.response?.status !== 404) {
          throw err;
        }
      }
      refreshRooms();
    },
    [refreshRooms]
  );

  const refreshAccount = useCallback(async () => {
    try {
      const current = await (isRepublica
        ? fetchCurrentAccount({ requireOnline: true })
        : fetchCurrentAccount());
      setAccount(current);
      setCanAccessRepublica(current?.can_access_republica === true);
      if (current) setHostName(current.display_name);
    } catch {
      setCanAccessRepublica(false);
    }
  }, [isRepublica]);

  useEffect(() => {
    getPlayers()
      .then((list) => {
        if (list.length > 0) setAvailable(list);
      })
      .catch(() => setAvailable(DEFAULT_PLAYERS));

    getAuthConfig()
      .then(setAuthConfig)
      .catch(() => {});

    void refreshAccount();
  }, [refreshAccount]);

  useEffect(() => {
    if (!isRepublica || !canAccessRepublica) return;
    let cancelled = false;
    import("../config/republicaBotCatalog")
      .then((catalog) => {
        if (!cancelled) setRepublicaBots(catalog);
      })
      .catch(() => {
        if (!cancelled) setRepublicaBots("error");
      });
    return () => {
      cancelled = true;
    };
  }, [isRepublica, canAccessRepublica]);

  useEffect(() => {
    refreshRooms();
    const timer = setInterval(refreshRooms, 5000);
    return () => clearInterval(timer);
  }, [refreshRooms]);

  useEffect(() => {
    enterLobbyAudioMode();
  }, []);

  useEffect(() =>
    subscribeAudioPreferences(() =>
      setAudioLevels({
        music: isLobbyMusicPlaying() ? getMusicVolume() : 0,
        effects: getEffectsVolume(),
      })
    ), []);

  const handleLogout = async () => {
    setCanAccessRepublica(false);
    setActiveRooms([]);
    setFriendsOpen(false);
    setAvatarStudioOpen(false);
    await logoutAccount();
    setAccount(null);
    const gp = getGuestProfile();
    setGuestProfile(gp);
    setHostName(gp.display_name);
    if (isRepublica) navigate("/", { replace: true });
  };

  const handleOpenAuth = (banner?: string) => {
    setAuthPromptBanner(banner);
    setAuthModalOpen(true);
  };

  const handleOpenAvatarStudio = () => {
    setAvatarStudioOpen(true);
  };

  const handleAuthenticated = (logged: PlayerAccount) => {
    setAccount(logged);
    setHostName(logged.display_name);
    if (isRepublica) {
      setCanAccessRepublica(null);
      void refreshAccount();
    } else {
      setCanAccessRepublica(logged.can_access_republica === true);
    }
  };

  const accountAvatar = isRepublica
    ? account?.republica_avatar_config ?? account?.avatar_config
    : account?.avatar_config;
  const resolvedFrame = getProgressionFrame(account?.stats?.wins ?? 0);
  const frameLabel = getFrameLabel(resolvedFrame, language);
  const displayGuestName = localizeGuestDisplayName(
    guestProfile.display_name,
    language
  );
  const effectiveDefaultHostName = account
    ? hostName
    : localizeGuestDisplayName(hostName, language);
  const effectiveHeroUsername = account ? account.username : displayGuestName;
  const activeHeroConfig = useMemo(
    () =>
      resolveAvatarConfig(
        account
          ? accountAvatar
          : guestProfile.customized
            ? guestProfile.avatar_config
            : undefined,
        effectiveHeroUsername
      ),
    [accountAvatar, account, guestProfile, effectiveHeroUsername]
  );

  const authModal = (
    <AuthModal
      open={authModalOpen}
      onClose={() => setAuthModalOpen(false)}
      authConfig={authConfig}
      promptBanner={authPromptBanner}
      onAuthenticated={handleAuthenticated}
    />
  );

  if (isRepublica && (!canAccessRepublica || !republicaBots || republicaBots === "error")) {
    const pending = canAccessRepublica === null || (canAccessRepublica && !republicaBots);
    return (
      <main className="home-page home-page--stage home-republica-gate">
        <section className="home-republica-gate__panel">
          <h1>República privada</h1>
          <p role="status">
            {pending
              ? "Carregando a República…"
              : republicaBots === "error"
                ? "Não foi possível carregar a República. Atualize a página para tentar novamente."
                : "A República é reservada a contas convidadas."}
          </p>
          <div className="home-republica-gate__actions">
            {!pending && canAccessRepublica === false && !account && (
              <Button
                variant="contained"
                onClick={() => handleOpenAuth("Use a conta Google que recebeu o convite.")}
              >
                Entrar na conta
              </Button>
            )}
            <Link className="home-edition-link" to="/">Voltar para a Ilha</Link>
          </div>
        </section>
        {authModal}
      </main>
    );
  }

  const botCatalog = isRepublica && republicaBots !== "error"
    ? republicaBots ?? undefined
    : undefined;

  return (
    <div className="home-page home-page--stage">
      {/* Cabeçalho Simétrico em 3 Colunas (A2) */}
      <header className="home-topbar">
        <div className="home-topbar__left">
          {account ? (
            <div className="home-identity-pill">
              <button
                type="button"
                className="home-identity-pill__avatar-btn"
                onClick={handleOpenAvatarStudio}
                title={t("Personalizar seu avatar", "Customize your avatar")}
              >
                <PlayerAvatar
                  config={accountAvatar}
                  username={account.username}
                  size={56}
                />
              </button>
              <div className="home-identity-pill__meta">
                <strong>{account.display_name}</strong>
                <small>@{account.username}</small>
                <span className="home-identity-pill__frame">{frameLabel}</span>
              </div>
            </div>
          ) : (
            <div className="home-identity-pill home-identity-pill--guest">
              <button
                type="button"
                className="home-identity-pill__avatar-btn"
                onClick={handleOpenAvatarStudio}
                title={t(
                  "Personalizar avatar de visitante",
                  "Customize guest avatar"
                )}
              >
                <PlayerAvatar
                  config={
                    guestProfile.customized ? guestProfile.avatar_config : undefined
                  }
                  username={displayGuestName}
                  size={56}
                />
              </button>
              <div className="home-identity-pill__meta">
                <strong>{displayGuestName}</strong>
                <small>
                  {guestProfile.customized
                    ? t("Avatar personalizado (visitante)", "Custom avatar (guest)")
                    : t("Modo visitante", "Guest mode")}
                </small>
                <button
                  type="button"
                  className="home-identity-pill__inline-link"
                  onClick={() => handleOpenAuth()}
                >
                  {t("Entrar na conta →", "Sign in →")}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="home-topbar__center">
          <h1 className="logo">{isRepublica ? "Mesa da República" : "Rule the Isle"}</h1>
          {!isRepublica && <p className="home-hero-subtitle">
            {t(
              "Confrontos online entre amigos e offline com bots que não travam",
              "Online matches with friends & offline games with bots that never stall"
            )}
          </p>}
          {isRepublica ? (
            <Link className="home-edition-link" to="/">Voltar para a Ilha</Link>
          ) : canAccessRepublica ? (
            <Link className="home-edition-link" to="/republica">Entrar na República</Link>
          ) : null}
        </div>

        <div className="home-topbar__right">
          {account ? (
            <div className="home-rank-pill">
              <div className="home-rank-pill__stats">
                <span className="home-rank-pill__rank">
                  🏆{" "}
                  {isRepublica
                    ? "Ranking da República"
                    : typeof account.leaderboard_rank === "number"
                    ? `#${account.leaderboard_rank} ${t("no Ranking", "Ranked")}`
                    : t("Ranking Ativo", "Ranked Active")}
                </span>
              </div>
              <Button
                size="small"
                variant="outlined"
                className="home-logout-btn"
                onClick={handleLogout}
              >
                {t("Sair", "Sign Out")}
              </Button>
            </div>
          ) : (
            <div className="home-rank-pill home-rank-pill--guest">
              <div className="home-rank-pill__stats">
                <span className="home-rank-pill__rank">
                  🏆 {t("Ranking Global", "Global Ranking")}
                </span>
                <small>
                  {t(
                    "Salve vitórias e desbloqueie molduras",
                    "Save wins & unlock frames"
                  )}
                </small>
              </div>
              <Button
                size="small"
                variant="contained"
                className="home-login-cta-btn"
                onClick={() => handleOpenAuth()}
              >
                👤 {t("Entrar / Criar Conta", "Sign In / Sign Up")}
              </Button>
            </div>
          )}
          <div className="home-topbar__tools">
            <button
              type="button"
              className="home-audio-btn"
              onClick={(event) => setAudioAnchorEl(event.currentTarget)}
              title={t("Ajustar música e efeitos", "Adjust music and effects")}
              aria-label={t("Configurar áudio", "Configure audio")}
              aria-expanded={Boolean(audioAnchorEl)}
              aria-haspopup="dialog"
            >
              {audioLevels.music === 0 && audioLevels.effects === 0 ? (
                <VolumeOffIcon fontSize="small" />
              ) : Math.max(audioLevels.music, audioLevels.effects) <= 45 ? (
                <VolumeDownIcon fontSize="small" />
              ) : (
                <VolumeUpIcon fontSize="small" />
              )}
            </button>
            <LanguageToggle compact />
          </div>
          <AudioSettingsPopover
            open={Boolean(audioAnchorEl)}
            anchorEl={audioAnchorEl}
            onClose={() => setAudioAnchorEl(null)}
            language={language}
            context="lobby"
          />
        </div>
      </header>

      {/* Palco Central com o Herói 3D de corpo inteiro sobre lobby_hero.webp */}
      <main className="home-stage-window">
        <div className="home-hero-stage" data-testid="home-hero-stage">
          <div className="home-hero-stage__canvas">
            <Suspense
              fallback={
                <div className="home-hero-stage__suspense" aria-hidden="true">
                  <PlayerAvatar
                    config={activeHeroConfig}
                    username={effectiveHeroUsername}
                    size={204}
                    testId="home-hero-stage-suspense"
                  />
                </div>
              }
            >
              <LazyAvatar3DCanvas
                config={activeHeroConfig}
                username={effectiveHeroUsername}
                mode="hero"
                backgroundMode="transparent"
                cameraFocus="full"
                interactive={true}
                fallbackSize={204}
                fallbackTestId="home-hero-stage-fallback"
              />
            </Suspense>
          </div>
        </div>
      </main>

      {/* Doca Inferior Flutuante com os 5 Modos Dedicados + Rodapé Legal */}
      <section className="home-dock-wrap">
        <nav
          className="home-mode-dock"
          aria-label={t("Modos de jogo e perfil", "Game modes and profile")}
        >
          <Button
            variant="contained"
            className="home-dock-btn home-dock-btn--solo"
            onClick={() => setSetupMode("solo")}
          >
            ⚔️ {t("Partida Rápida (Solo/IA)", "Quick Match (Solo/AI)")}
          </Button>
          <Button
            variant="contained"
            className="home-dock-btn home-dock-btn--room"
            onClick={() => setSetupMode("room")}
          >
            🌐 {t("Criar Sala Online", "Create Online Room")}
          </Button>
          <Button
            variant="outlined"
            className="home-dock-btn home-dock-btn--lobby"
            onClick={() => {
              refreshRooms();
              setOpenLobbyOpen(true);
            }}
          >
            {activeRooms.length > 0
              ? t(
                  `🧭 Salas Abertas (${activeRooms.length})`,
                  `🧭 Open Lobbies (${activeRooms.length})`
                )
              : t("🧭 Salas Abertas", "🧭 Open Lobbies")}
          </Button>
          <Button
            variant="outlined"
            className="home-dock-btn home-dock-btn--ranking"
            onClick={() => setLeaderboardOpen(true)}
          >
            🏆 {t("Ranking & Histórico", "Ranking & History")}
          </Button>
          <Button
            variant="outlined"
            className="home-dock-btn home-dock-btn--avatar"
            onClick={handleOpenAvatarStudio}
          >
            🎨 {t("Personalizar Avatar", "Customize Avatar")}
          </Button>
          {!isRepublica && (
            <Button variant="outlined" className="home-dock-btn home-dock-btn--friends" startIcon={<Users size={19} />} onClick={() => setFriendsOpen(true)}>
              Amigos
            </Button>
          )}
        </nav>

        <footer className="home-page__legal-footer">
          <strong>Rule the Isle</strong> •{" "}
          {t(
            "Versão modificada em português baseada no motor",
            "Localized edition powered by the"
          )}{" "}
          <a
            href="https://github.com/bcollazo/catanatron"
            target="_blank"
            rel="noreferrer"
          >
            Catanatron
          </a>{" "}
          {t(
            "(Bryan Collazo) • Licença GNU GPL-3.0",
            "engine (Bryan Collazo) • GNU GPL-3.0 License"
          )}
        </footer>
      </section>

      {authModal}

      <MatchSetupModal
        edition={edition}
        republicaBots={botCatalog}
        mode={setupMode}
        onClose={() => setSetupMode(null)}
        availablePlayers={available}
        defaultHostName={effectiveDefaultHostName}
        account={account}
        onGameCreated={(gameId) => {
          setSetupMode(null);
          const seat = getSavedGameSeat(gameId);
          const query = seat ? `?seat=${seat}` : "";
          navigate(`/games/${gameId}${query}`);
        }}
        onRoomCreated={(roomCode) => {
          setSetupMode(null);
          navigate(`/rooms/${roomCode}`);
        }}
      />

      <OpenLobbyModal
        republicaBots={botCatalog}
        open={openLobbyOpen}
        onClose={() => setOpenLobbyOpen(false)}
        rooms={activeRooms}
        onJoinRoom={async (roomCode) => {
          if (isRepublica && !activeRooms.some((room) => room.room_code === roomCode)) {
            const room = await getRoom(roomCode);
            if (room.edition !== "republica") throw new Error("Use um código de sala da República.");
          }
          setOpenLobbyOpen(false);
          navigate(`/rooms/${roomCode}`);
        }}
        onOpenMatch={(gameId: string, myColor: Color | null) => {
          setOpenLobbyOpen(false);
          saveGameSeat(gameId, myColor);
          const matchedRoom = activeRooms.find((r) => r.game_id === gameId);
          if (matchedRoom?.room_code) {
            saveGameRoomCode(gameId, matchedRoom.room_code);
          }
          const q = myColor ? `?seat=${myColor}` : "";
          navigate(`/games/${gameId}${q}`);
        }}
        onCreateRoomClick={() => {
          setOpenLobbyOpen(false);
          setSetupMode("room");
        }}
        onRefresh={refreshRooms}
        onCloseRoom={handleCloseRoom}
        onLeaveRoom={handleLeaveRoom}
      />

      <LeaderboardModal
        edition={edition}
        open={leaderboardOpen}
        onClose={() => setLeaderboardOpen(false)}
        currentUsername={account?.username}
      />

      {friendsOpen && <FriendsModal
        key={account?.auth_token ?? "guest"}
        account={account}
        onClose={() => setFriendsOpen(false)}
        onLogin={() => { setFriendsOpen(false); handleOpenAuth("Entre na sua conta online para adicionar amigos."); }}
        onEditProfile={() => { setFriendsOpen(false); handleOpenAvatarStudio(); }}
      />}

      <AvatarStudioModal
        edition={edition}
        open={avatarStudioOpen}
        onClose={() => setAvatarStudioOpen(false)}
        account={account}
        guestProfile={guestProfile}
        onSaved={(updated) => {
          setAccount((prev) =>
            prev
              ? {
                  ...prev,
                  ...updated,
                  leaderboard_rank:
                    updated.leaderboard_rank ?? prev.leaderboard_rank ?? null,
                }
              : updated
          );
          setHostName(updated.display_name);
          refreshRooms();
        }}
        onGuestSaved={(saved) => {
          setGuestProfile(saved);
          setHostName(saved.display_name);
        }}
      />

      {victoryPreviewState && (
        <VictoryScreenOverlay
          gameState={victoryPreviewState}
          mySeatColor="RED"
          onReturnLobby={() => setSearchParams({})}
        />
      )}

    </div>
  );
}
