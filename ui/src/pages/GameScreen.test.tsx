import { useContext } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { StateProvider, store } from "../store";
import type { ConfirmTradeAction, GameState, OfferTradeAction, TradeOfferTuple } from "../utils/api.types";
import {
  abandonGame,
  getGameMessages,
  getState,
  pauseGame,
  postAction,
  reclaimGame,
  sendGameHeartbeat,
  sendGameMessage,
  setPerspective,
  setTradeAutoDecline,
} from "../utils/apiClient";
import { dispatchSnackbar } from "../components/Snackbar";
import { setLanguage } from "../i18n";
import { makeGameState } from "../test/fixtures";
import GameScreen from "./GameScreen";

const snackbar = vi.hoisted(() => ({
  enqueueSnackbar: vi.fn(),
  closeSnackbar: vi.fn(),
}));
const gameAudio = vi.hoisted(() => ({
  music: 25,
  musicMuted: false,
  effects: 80,
  unlockAndPlayMusic: vi.fn().mockResolvedValue(true),
  stopGameMusic: vi.fn(),
}));

vi.mock("../utils/gameAudio", () => ({
  DEFAULT_MUSIC_VOLUME: 25,
  DEFAULT_EFFECTS_VOLUME: 80,
  getMusicVolume: () => gameAudio.music,
  isMusicMuted: () => gameAudio.musicMuted || gameAudio.music === 0,
  isLobbyMusicPlaying: () => false,
  enterLobbyAudioMode: vi.fn(),
  setLobbyMusicPlaying: vi.fn().mockResolvedValue(true),
  getEffectsVolume: () => gameAudio.effects,
  setMusicVolume: (value: number) => {
    gameAudio.music = value;
    gameAudio.musicMuted = value === 0;
  },
  setMusicMuted: (muted: boolean) => { gameAudio.musicMuted = muted; },
  setEffectsVolume: (value: number) => { gameAudio.effects = value; },
  subscribeAudioPreferences: () => () => {},
  unlockAndPlayMusic: gameAudio.unlockAndPlayMusic,
  stopGameMusic: gameAudio.stopGameMusic,
}));

vi.mock("../utils/apiClient", () => ({
  getBoardReadiness: vi.fn().mockResolvedValue({
    room: { status: "PAUSED", my_color: "RED", seats: [] },
    ready_colors: [],
  }),
  getState: vi.fn(),
  postAction: vi.fn(),
  getMctsAnalysis: vi.fn(),
  setPerspective: vi.fn(),
  setTradeAutoDecline: vi.fn(),
  getGameMessages: vi.fn().mockResolvedValue([]),
  sendGameMessage: vi.fn(),
  sendGameHeartbeat: vi.fn().mockResolvedValue({
    ok: true,
    bot_colors: [],
    taken_over_colors: [],
    my_seat_taken_over: false,
  }),
  abandonGame: vi.fn(),
  pauseGame: vi.fn(),
  reclaimGame: vi.fn(),
  getSavedAccount: vi.fn().mockReturnValue(null),
}));
vi.mock("../components/Snackbar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/Snackbar")>();
  return { ...actual, dispatchSnackbar: vi.fn(actual.dispatchSnackbar) };
});
vi.mock("notistack", () => ({
  useSnackbar: () => snackbar,
}));
vi.mock("./ZoomableBoard", () => ({
  default: ({
    isRollingDice,
    diceStage,
  }: {
    isRollingDice: boolean;
    diceStage?: {
      open: boolean;
      rolling: boolean;
      dice: [number, number] | null;
    } | null;
  }) => (
    <div data-testid="board" data-rolling={isRollingDice} className="board-container">
      Board
      {diceStage?.open && diceStage?.dice && (
        <div>
          {diceStage.rolling
            ? "🎲 Rolando..."
            : diceStage.dice[0] + diceStage.dice[1] === 7
              ? "⚡ Total 7 — Ladrão! ⚡"
              : `✦ Total ${diceStage.dice[0] + diceStage.dice[1]} ✦`}
        </div>
      )}
    </div>
  ),
}));

const theme = createTheme();
const baseState = makeGameState();

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function StateIndexProbe() {
  const { state } = useContext(store);
  return (
    <output data-testid="state-index">{state.gameState?.state_index}</output>
  );
}

function renderGameScreen({
  initialEntry = "/games/game-123",
  routePath = "/games/:gameId",
  replayMode = false,
}: {
  initialEntry?: string;
  routePath?: string;
  replayMode?: boolean;
} = {}) {
  return render(
    <ThemeProvider theme={theme}>
      <StateProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route
              path={routePath}
              element={<GameScreen replayMode={replayMode} />}
            />
          </Routes>
        </MemoryRouter>
        <StateIndexProbe />
      </StateProvider>
    </ThemeProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  setLanguage("pt");
  vi.useRealTimers();
});

test("loads a persisted API state into the real gameplay controls", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "ROLAR DADOS" })).toBeEnabled();
  expect(screen.getAllByTitle("Pontos de Vitória").length).toBeGreaterThan(0);
  expect(screen.getByTestId("state-index")).toHaveTextContent("12");
  expect(getState).toHaveBeenCalledWith("game-123", undefined);
  expect(setPerspective).toHaveBeenCalledWith(null);
  expect(postAction).not.toHaveBeenCalled();
});

test("advances a persisted bot turn and publishes the returned state", async () => {
  const botTurn = makeGameState({ current_color: "RED" });
  const humanTurn: GameState = makeGameState({
    state_index: 13,
    action_records: [
      [["RED", "END_TURN", null], null],
    ] as GameState["action_records"],
  });
  const actionResponse = deferred<GameState>();
  vi.mocked(getState).mockResolvedValue(botTurn);
  vi.mocked(postAction).mockReturnValue(actionResponse.promise);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(postAction).toHaveBeenCalledWith("game-123", undefined, {
    botOnly: true,
  });

  vi.useFakeTimers();
  await act(async () => {
    actionResponse.resolve(humanTurn);
    await actionResponse.promise;
  });

  await act(async () => {
    await vi.runAllTimersAsync();
  });

  expect(screen.getByTestId("state-index")).toHaveTextContent("13");
  expect(screen.getByRole("button", { name: "ROLAR DADOS" })).toBeEnabled();
  expect(dispatchSnackbar).toHaveBeenCalledOnce();
});

test("loads a historical state without advancing bots in replay mode", async () => {
  vi.mocked(getState).mockResolvedValue(makeGameState({ state_index: 7 }));

  renderGameScreen({
    initialEntry: "/games/game-123/states/7",
    routePath: "/games/:gameId/states/:stateIndex",
    replayMode: true,
  });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(screen.getByTestId("state-index")).toHaveTextContent("7");
  expect(getState).toHaveBeenCalledWith("game-123", "7");
  expect(postAction).not.toHaveBeenCalled();
  expect(
    screen.queryByRole("button", { name: "ROLAR DADOS" })
  ).not.toBeInTheDocument();
});

test("renders original SVG PlayerAvatar for all seats (USER and BOT) with official bot names", async () => {
  const mixedState = makeGameState({
    seat_names: { RED: "Creitu", BLUE: "João" },
    seat_avatars: {
      RED: { seat_kind: "BOT", username: null, avatar_config: {} },
      BLUE: {
        seat_kind: "USER",
        username: "joao",
        avatar_config: { hat: "captain", background: "ocean", frame: "gold" },
      },
    },
  });
  vi.mocked(getState).mockResolvedValue(mixedState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(screen.getByText("Creitu")).toBeInTheDocument();
  expect(screen.getByText("João")).toBeInTheDocument();
  const avatars = screen.getAllByTestId("player-avatar");
  expect(avatars).toHaveLength(2);
  expect(avatars[1]).toHaveAttribute("data-frame", "gold");
});

test("renders custom guest SVG PlayerAvatar on GUEST seat when configured", async () => {
  localStorage.setItem(
    "catan_guest_profile_v1",
    JSON.stringify({
      display_name: "Navegante",
      customized: true,
      avatar_config: { hat: "explorer", background: "sunset", frame: "wood" },
    })
  );
  const guestState = makeGameState({
    seat_names: { RED: "Felire", BLUE: "Navegante" },
    seat_avatars: {
      RED: { seat_kind: "BOT", username: null, avatar_config: {} },
      BLUE: { seat_kind: "GUEST", username: null, avatar_config: {} },
    },
  });
  vi.mocked(getState).mockResolvedValue(guestState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(screen.getByText("Felire")).toBeInTheDocument();
  const avatars = screen.getAllByTestId("player-avatar");
  expect(avatars).toHaveLength(2);
  localStorage.clear();
});

test("enables Trocar post-roll without maritime 4:1 cards and opens TradeOfferDecisionDialog on DECIDE_TRADE", async () => {
  const postRollState = makeGameState({
    current_color: "BLUE",
    current_prompt: "PLAY_TURN",
    seat_names: { RED: "Creitu", BLUE: "João" },
    player_state: {
      ...baseState.player_state,
      P0_NUM_RESOURCES_IN_HAND: 1,
      P1_HAS_ROLLED: true,
      P1_WOOD_IN_HAND: 1,
    },
    current_playable_actions: [["BLUE", "END_TURN", null]],
  });
  vi.mocked(getState).mockResolvedValue(postRollState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const tradeBtn = screen.getByRole("button", { name: /Trocar/i });
  expect(tradeBtn).toBeEnabled();

  fireEvent.click(tradeBtn);
  expect(
    await screen.findByRole("tab", { name: /Entre Jogadores/i })
  ).toBeInTheDocument();

  cleanup();

  const decideState = makeGameState({
    current_color: "BLUE",
    current_turn_index: 0,
    current_prompt: "DECIDE_TRADE",
    is_resolving_trade: true,
    current_trade: [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0],
    seat_names: { RED: "Creitu", BLUE: "João" },
    player_state: {
      ...baseState.player_state,
      P1_WHEAT_IN_HAND: 1,
    },
    current_playable_actions: [
      ["BLUE", "REJECT_TRADE", [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]],
      ["BLUE", "ACCEPT_TRADE", [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0]],
    ],
  });
  vi.mocked(getState).mockResolvedValue(decideState);

  renderGameScreen();

  expect(
    await screen.findByText(/Proposta de Troca Recebida/i)
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Aceitar Troca/i })
  ).toBeEnabled();
});

test("keeps the trade center open from the offer through confirmation with a chosen partner", async () => {
  const bundle: TradeOfferTuple = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
  const offer: OfferTradeAction = ["BLUE", "OFFER_TRADE", bundle];
  const confirm: ConfirmTradeAction = ["BLUE", "CONFIRM_TRADE", [...bundle, "ORANGE"]];
  const before = makeGameState({
    colors: ["RED", "BLUE", "ORANGE", "WHITE"],
    bot_colors: [],
    seat_names: { RED: "Ana", BLUE: "João", ORANGE: "Beto", WHITE: "Lia" },
    player_state: { ...baseState.player_state, P1_HAS_ROLLED: true },
    current_playable_actions: [["BLUE", "END_TURN", null]],
  });
  const waiting: GameState = {
    ...before,
    state_index: 13,
    current_color: "WHITE",
    current_player_index: 3,
    current_prompt: "DECIDE_TRADE",
    is_resolving_trade: true,
    current_trade: [...bundle, 1],
    current_playable_actions: [["WHITE", "REJECT_TRADE", [...bundle, 1]]],
    action_records: [
      [offer, null],
      [["RED", "ACCEPT_TRADE", [...bundle, 1]], null],
      [["ORANGE", "ACCEPT_TRADE", [...bundle, 1]], null],
    ],
  };
  const ready: GameState = {
    ...waiting,
    state_index: 14,
    current_color: "BLUE",
    current_player_index: 1,
    current_prompt: "DECIDE_ACCEPTEES",
    current_playable_actions: [
      ["BLUE", "CANCEL_TRADE", null],
      ["BLUE", "CONFIRM_TRADE", [...bundle, "RED"]],
      confirm,
    ],
    action_records: [...waiting.action_records, [["WHITE", "REJECT_TRADE", [...bundle, 1]], null]],
  };
  const completed: GameState = {
    ...before,
    state_index: 15,
    action_records: [...ready.action_records, [confirm, null]],
  };
  vi.mocked(getState).mockResolvedValue(before);
  vi.mocked(postAction).mockResolvedValueOnce(waiting).mockResolvedValueOnce(completed);
  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  fireEvent.click(await screen.findByRole("button", { name: "Trocar" }));
  const center = within(screen.getByRole("dialog", { name: /Central de Negociação/i }));
  fireEvent.click(center.getByRole("button", { name: "Adicionar oferta de Madeira" }));
  fireEvent.click(center.getByRole("button", { name: "Adicionar pedido de Trigo" }));
  fireEvent.click(center.getByRole("button", { name: /Enviar Proposta à Mesa/i }));
  expect(await center.findByText(/Ana.*aceitou/i)).toBeInTheDocument();
  expect(center.getByText(/Lia.*aguardando/i)).toBeInTheDocument();

  vi.mocked(getState).mockResolvedValue(ready);
  expect(await center.findByText(/Lia.*recusou/i, {}, { timeout: 5000 })).toBeInTheDocument();
  const confirmButton = center.getByRole("button", { name: "Confirmar troca" });
  expect(confirmButton).toBeDisabled();
  fireEvent.click(center.getByRole("radio", { name: /Beto/i }));
  expect(postAction).toHaveBeenCalledTimes(1);
  fireEvent.click(confirmButton);
  await waitFor(() => expect(postAction).toHaveBeenLastCalledWith("game-123", confirm));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Central de Negociação/i })).not.toBeInTheDocument());
}, 15000);

test("keeps the table offer and both replies visible after turning on automatic refusal", async () => {
  const bundle: TradeOfferTuple = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
  const offer: OfferTradeAction = ["RED", "OFFER_TRADE", bundle];
  const reply = [...bundle, 0] as const;
  const before = makeGameState({
    colors: ["RED", "BLUE", "ORANGE"],
    bot_colors: [],
    seat_names: { RED: "Ana", BLUE: "João", ORANGE: "Beto" },
    current_color: "BLUE",
    current_turn_index: 0,
    current_prompt: "DECIDE_TRADE",
    current_trade: [...reply],
    is_resolving_trade: true,
    action_records: [[offer, null]],
    current_playable_actions: [["BLUE", "REJECT_TRADE", [...reply]]],
  });
  const after = makeGameState({
    ...before,
    state_index: before.state_index + 2,
    current_color: "RED",
    current_prompt: "DECIDE_ACCEPTEES",
    trade_auto_decline_colors: ["BLUE"],
    action_records: [...before.action_records, [["BLUE", "REJECT_TRADE", [...reply]], null], [["ORANGE", "ACCEPT_TRADE", [...reply]], null]],
  });
  vi.mocked(getState).mockResolvedValue(before);
  vi.mocked(setTradeAutoDecline).mockResolvedValue(after);
  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  const toggle = await screen.findByRole("switch", { name: "Recusar trocas automaticamente" });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
  expect(setTradeAutoDecline).toHaveBeenCalledWith("game-123", "BLUE", true);
  expect(postAction).not.toHaveBeenCalled();
  const offerStatus = screen.getByRole("status", { name: "Proposta da mesa" });
  expect(offerStatus).toHaveTextContent("Madeira");
  expect(offerStatus).toHaveTextContent("Trigo");
  expect(screen.getByLabelText("João recusou a troca")).toHaveTextContent("Recusou");
  expect(screen.getByLabelText("Beto aceitou a troca")).toHaveTextContent("Aceitou");
  expect(screen.queryByRole("dialog", { name: /Proposta de Troca Recebida/i })).not.toBeInTheDocument();
});

test("shows trade replies together below the corresponding player cards", async () => {
  const bundle: TradeOfferTuple = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0];
  const before = makeGameState({
    colors: ["RED", "BLUE", "ORANGE", "WHITE"],
    bot_colors: ["ORANGE", "WHITE"],
    seat_names: { RED: "Ana", BLUE: "João", ORANGE: "Felire", WHITE: "Guiri" },
    current_color: "RED",
    current_turn_index: 0,
    current_player_index: 0,
    action_records: [],
  });
  const waiting = makeGameState({
    ...before,
    state_index: 14,
    current_prompt: "DECIDE_TRADE",
    is_resolving_trade: true,
    action_records: [
      [["RED", "OFFER_TRADE", bundle], null],
      [["ORANGE", "REJECT_TRADE", [...bundle, 0]], null],
    ],
  });
  const completed = makeGameState({
    ...before,
    state_index: 16,
    action_records: [
      ...waiting.action_records,
      [["WHITE", "ACCEPT_TRADE", [...bundle, 0]], null],
      [["RED", "CONFIRM_TRADE", [...bundle, "WHITE"]], null],
    ],
  });
  vi.mocked(getState).mockResolvedValue(before);
  vi.useFakeTimers();
  const { container } = renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });
  await act(async () => vi.advanceTimersByTimeAsync(20));
  expect(screen.getByTestId("board")).toBeInTheDocument();

  const botSlot = (color: string) => within(
    container.querySelector(`.cu-player-card.${color}`)!.parentElement!
  );

  vi.mocked(getState).mockResolvedValue(waiting);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByTestId("state-index")).toHaveTextContent("14");
  expect(botSlot("ORANGE").getByText("Recusou")).toBeInTheDocument();
  expect(botSlot("WHITE").queryByText("Aceitou")).not.toBeInTheDocument();
  expect(container.querySelector(".action-spotlight-toast")?.textContent ?? "").not.toMatch(/Felire.*recus/i);
  expect(snackbar.enqueueSnackbar).not.toHaveBeenCalledWith(
    expect.stringMatching(/Felire.*recus/i), expect.anything()
  );

  vi.mocked(getState).mockResolvedValue(completed);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(botSlot("ORANGE").getByText("Recusou")).toBeInTheDocument();
  expect(botSlot("WHITE").getByText("Aceitou")).toBeInTheDocument();

  const nextOffer: OfferTradeAction = ["RED", "OFFER_TRADE", bundle];
  vi.mocked(getState).mockResolvedValue({
    ...waiting,
    state_index: 17,
    action_records: [...completed.action_records, [nextOffer, null]],
  });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(botSlot("ORANGE").queryByText("Recusou")).not.toBeInTheDocument();
  expect(botSlot("WHITE").queryByText("Aceitou")).not.toBeInTheDocument();

  vi.mocked(getState).mockResolvedValue({
    ...before,
    state_index: 20,
    action_records: [
      ...completed.action_records,
      [nextOffer, null],
      [["BLUE", "REJECT_TRADE", [...bundle, 0]], null],
      [["ORANGE", "REJECT_TRADE", [...bundle, 0]], null],
      [["WHITE", "REJECT_TRADE", [...bundle, 0]], null],
    ],
  });
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getAllByText("Recusou")).toHaveLength(3);
  await act(async () => vi.advanceTimersByTimeAsync(4500));
  expect(screen.queryByText("Recusou")).not.toBeInTheDocument();
});

test("cycles pacing speed across Normal, Rápida, and Turbo and persists catan_game_speed_v1", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const normalBtn = screen.getByRole("button", { name: /Velocidade: Normal/i });
  expect(normalBtn).toBeInTheDocument();
  expect(localStorage.getItem("catan_game_speed_v1")).toBeNull();

  fireEvent.click(normalBtn);
  const fastBtn = screen.getByRole("button", { name: /Velocidade: Rápida/i });
  expect(fastBtn).toBeInTheDocument();
  expect(localStorage.getItem("catan_game_speed_v1")).toBe("fast");

  fireEvent.click(fastBtn);
  const turboBtn = screen.getByRole("button", { name: /Velocidade: Turbo/i });
  expect(turboBtn).toBeInTheDocument();
  expect(localStorage.getItem("catan_game_speed_v1")).toBe("turbo");

  fireEvent.click(turboBtn);
  const slowBtn = screen.getByRole("button", { name: /Velocidade: Lenta/i });
  expect(localStorage.getItem("catan_game_speed_v1")).toBe("slow");
  fireEvent.click(slowBtn);
  expect(
    screen.getByRole("button", { name: /Velocidade: Normal/i })
  ).toBeInTheDocument();
  expect(localStorage.getItem("catan_game_speed_v1")).toBe("normal");
});

test("announces the randomized starting player at state_index === 0", async () => {
  const openingState = makeGameState({
    state_index: 0,
    colors: ["ORANGE", "BLUE", "RED", "WHITE"],
    bot_colors: ["RED", "WHITE"],
    current_color: "ORANGE",
    seat_names: {
      ORANGE: "Ana",
      BLUE: "Beto",
      RED: "Creitu",
      WHITE: "Felire",
    },
  });
  vi.mocked(getState).mockResolvedValue(openingState);

  const { container } = renderGameScreen({
    initialEntry: "/games/game-123?seat=BLUE",
  });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const toast = container.querySelector(".action-spotlight-toast");
  expect(toast).toBeTruthy();
  expect(toast?.textContent).toMatch(/Ordem sorteada: Ana inicia a partida!/i);
});

test("shows animated DiceRollOverlay (Total 8) and .action-spotlight-toast on ROLL transition and clears after delay", async () => {
  const botWait = makeGameState({
    state_index: 12,
    current_color: "RED",
    bot_colors: ["RED"],
    seat_names: { RED: "Creitu", BLUE: "João" },
  });
  const rollState = makeGameState({
    state_index: 13,
    current_color: "RED",
    bot_colors: ["RED"],
    seat_names: { RED: "Creitu", BLUE: "João" },
    action_records: [
      [["RED", "ROLL", null], [3, 5]],
    ] as GameState["action_records"],
  });
  const firstAction = deferred<GameState>();
  const nextBotAction = deferred<GameState>();

  vi.mocked(getState).mockResolvedValue(botWait);
  vi.mocked(postAction)
    .mockReturnValueOnce(firstAction.promise)
    .mockReturnValue(nextBotAction.promise);

  const { container } = renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(container.querySelector(".ocean-panorama-backdrop")).toBeInTheDocument();
  expect(postAction).toHaveBeenCalledWith("game-123", undefined, {
    botOnly: true,
  });

  vi.useFakeTimers();
  await act(async () => {
    firstAction.resolve(rollState);
    await firstAction.promise;
  });

  const toast = container.querySelector(".action-spotlight-toast");
  expect(toast).toBeTruthy();
  expect(toast?.textContent).toMatch(/Rolando os dados/i);
  expect(screen.getByText(/Rolando\.\.\./i)).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(3350);
  });

  expect(screen.getByText(/Total 8/i)).toBeInTheDocument();
  expect(toast?.textContent).toMatch(/Creitu rolou 8 \(3\+5\)/i);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5200);
  });

  expect(screen.queryByText(/Total 8/i)).not.toBeInTheDocument();
  expect(container.querySelector(".action-spotlight-toast")).toBeNull();
});

test("reveals Roubar only when the dice animation shows the rolled seven", async () => {
  const rollState = makeGameState({
    state_index: 13,
    current_prompt: "MOVE_ROBBER",
    player_state: { ...baseState.player_state, P1_HAS_ROLLED: true },
    current_playable_actions: [["BLUE", "MOVE_ROBBER", [[0, 0, 0]]]],
    action_records: [[["BLUE", "ROLL", null], [3, 4]]],
  });
  vi.mocked(getState).mockResolvedValue(baseState);
  vi.mocked(postAction).mockResolvedValueOnce(rollState);

  renderGameScreen();
  const rollButton = await screen.findByRole("button", { name: "ROLAR DADOS" });

  vi.useFakeTimers();
  await act(async () => fireEvent.click(rollButton));
  expect(screen.getByText(/Rolando\.\.\./i)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ROUBAR" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Ladrão Ativo/i)).not.toBeInTheDocument();

  await act(async () => vi.advanceTimersByTimeAsync(3299));
  expect(screen.queryByText(/Total 7/i)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "ROUBAR" })).not.toBeInTheDocument();
  expect(screen.queryByText(/Ladrão Ativo/i)).not.toBeInTheDocument();

  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByText(/Total 7 — Ladrão!/i)).toBeInTheDocument();
  expect(screen.getByText(/Ladrão Ativo/i)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "ROUBAR" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "ROUBAR" })).toHaveClass("cu-cta-orb--robber");
});

test("reveals gained cards and increases resource counters only after dice stop, showing all gained cards side by side at once", async () => {
  const rollState = makeGameState({ state_index: 13,
    player_state: {
      ...baseState.player_state,
      P0_ORE_IN_HAND: 2,
      P1_HAS_ROLLED: true,
      P1_SHEEP_IN_HAND: 2,
      P1_WHEAT_IN_HAND: 1,
    },
    current_playable_actions: [["BLUE", "END_TURN", null]],
    action_records: [[["BLUE", "ROLL", null], [3, 3]]],
  });
  vi.mocked(getState).mockResolvedValue(baseState);
  vi.mocked(postAction).mockResolvedValueOnce(rollState);
  renderGameScreen();
  const roll = await screen.findByRole("button", { name: "ROLAR DADOS" });
  expect(screen.queryByLabelText(/Você recebeu/)).not.toBeInTheDocument();
  expect(screen.getByText("2/7")).toBeInTheDocument();
  expect(screen.getAllByTitle("Cartas de Recurso na mão")[0]).toHaveTextContent(/^0Recursos$/);
  vi.useFakeTimers();
  await act(async () => fireEvent.click(roll));
  expect(screen.queryByLabelText(/Você recebeu/)).not.toBeInTheDocument();
  expect(screen.getByText("2/7")).toBeInTheDocument();
  expect(screen.getAllByTitle("Cartas de Recurso na mão")[0]).toHaveTextContent(/^0Recursos$/);
  await act(async () => vi.advanceTimersByTimeAsync(3299));
  expect(screen.getByText("2/7")).toBeInTheDocument();
  expect(screen.getAllByTitle("Cartas de Recurso na mão")[0]).toHaveTextContent(/^0Recursos$/);
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(screen.getByTestId("board")).toHaveAttribute("data-rolling", "false");
  expect(screen.getByText("5/7")).toBeInTheDocument();
  expect(screen.getAllByTitle("Cartas de Recurso na mão")[0]).toHaveTextContent(/^2Recursos$/);
  expect(screen.getAllByLabelText(/Você recebeu/)).toHaveLength(3);
  expect(screen.getAllByLabelText("Você recebeu: Ovelha")).toHaveLength(2);
  expect(screen.getByLabelText("Você recebeu: Trigo")).toBeInTheDocument();
  await act(async () => vi.advanceTimersByTimeAsync(1800));
  expect(screen.getAllByLabelText(/Você recebeu/)).toHaveLength(3);
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByLabelText(/Você recebeu/)).not.toBeInTheDocument();
});

test("slow mode shows thinking and waits before the first bot action", async () => {
  localStorage.setItem("catan_game_speed_v1", "slow");
  vi.mocked(getState).mockResolvedValue(makeGameState({ current_color: "RED" }));
  vi.mocked(postAction).mockReturnValue(new Promise(() => {}));
  vi.useFakeTimers();
  await act(async () => { renderGameScreen(); });
  expect(screen.getByRole("button", { name: "Velocidade: Lenta" })).toBeInTheDocument();
  expect(postAction).not.toHaveBeenCalled();
  expect(screen.getAllByText(/pensando|calculando/i).length).toBeGreaterThan(0);
  await act(async () => vi.advanceTimersByTimeAsync(2249));
  expect(postAction).not.toHaveBeenCalled();
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(postAction).toHaveBeenCalledOnce();
});

test("supports multiplayer Sair (Bot Assume) dialog, abandonGame, Retomar Meu Assento banner, and reclaimGame", async () => {
  const mpState = makeGameState({
    room_code: "ABCD12",
    colors: ["RED", "BLUE"],
    bot_colors: [],
    current_color: "BLUE",
    seat_names: { RED: "Ana", BLUE: "João" },
    seat_avatars: {
      RED: { seat_kind: "USER", username: "ana", avatar_config: {} },
      BLUE: { seat_kind: "USER", username: "joao", avatar_config: {} },
    },
    seat_takeover: {
      RED: {
        taken_over: false,
        reason: null,
        original_username: "ana",
        original_display_name: "Ana",
      },
      BLUE: {
        taken_over: false,
        reason: null,
        original_username: "joao",
        original_display_name: "João",
      },
    },
  });
  const abandonedState = makeGameState({
    ...mpState,
    bot_colors: ["BLUE"],
    taken_over_colors: ["BLUE"],
    seat_names: { RED: "Ana", BLUE: "João (Bot)" },
    seat_takeover: {
      RED: {
        taken_over: false,
        reason: null,
        original_username: "ana",
        original_display_name: "Ana",
      },
      BLUE: {
        taken_over: true,
        reason: "ABANDONED",
        original_username: "joao",
        original_display_name: "João",
      },
    },
  });

  vi.mocked(getState).mockResolvedValue(mpState);
  vi.mocked(abandonGame).mockResolvedValue(abandonedState);
  vi.mocked(reclaimGame).mockResolvedValue(mpState);
  vi.mocked(sendGameHeartbeat).mockResolvedValue({
    ok: true,
    bot_colors: [],
    taken_over_colors: [],
    my_seat_taken_over: false,
  });

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const abandonBtn = screen.getByRole("button", {
    name: /Sair \(Bot Assume\)/i,
  });
  fireEvent.click(abandonBtn);

  expect(
    await screen.findByText(/Deseja sair e deixar um Bot jogar/i)
  ).toBeInTheDocument();

  const confirmBtn = screen.getByRole("button", {
    name: /Confirmar Saída/i,
  });
  await act(async () => {
    fireEvent.click(confirmBtn);
  });

  expect(abandonGame).toHaveBeenCalledWith("game-123", "BLUE");

  const reclaimBtn = await screen.findByRole("button", {
    name: /Retomar Meu Assento/i,
  });
  expect(reclaimBtn).toBeInTheDocument();

  await act(async () => {
    fireEvent.click(reclaimBtn);
  });

  expect(reclaimGame).toHaveBeenCalledWith("game-123", "BLUE");
  expect(
    screen.queryByRole("button", { name: /Retomar Meu Assento/i })
  ).not.toBeInTheDocument();
});

test("supports in-match chat sending and incoming peer unread badge notifications", async () => {
  vi.useFakeTimers();
  const mpState = makeGameState({
    room_code: "CHAT99",
    colors: ["RED", "BLUE"],
    bot_colors: [],
    current_color: "BLUE",
    seat_names: { RED: "Ana", BLUE: "João" },
  });

  vi.mocked(getState).mockResolvedValue(mpState);
  vi.mocked(getGameMessages).mockResolvedValue([]);
  vi.mocked(sendGameMessage).mockResolvedValue({
    id: 1,
    game_id: "game-123",
    color: "BLUE",
    sender_name: "João",
    kind: "CHAT",
    body: "Troco tijolo!",
    created_at: 1700000100,
  });

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(screen.getByTestId("board")).toBeInTheDocument();

  const chatBtn = screen.getByRole("button", { name: /^Bate-papo$/i });
  await act(async () => {
    fireEvent.click(chatBtn);
    await vi.advanceTimersByTimeAsync(10);
  });

  const input = screen.getByLabelText("Mensagem de bate-papo");
  fireEvent.change(input, { target: { value: "Troco tijolo!" } });
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });

  expect(sendGameMessage).toHaveBeenCalledWith("game-123", {
    body: "Troco tijolo!",
    color: "BLUE",
    senderName: "João",
  });
  expect(screen.getByText("Troco tijolo!")).toBeInTheDocument();

  // Close chat and simulate peer message arriving on poll
  fireEvent.click(screen.getByRole("button", { name: "Fechar bate-papo" }));

  vi.mocked(getGameMessages).mockResolvedValueOnce([
    {
      id: 2,
      game_id: "game-123",
      color: "RED",
      sender_name: "Ana",
      kind: "CHAT",
      body: "Fechado!",
      created_at: 1700000120,
    },
  ]);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });

  expect(
    screen.getByRole("button", { name: /Bate-papo \(1 não lidas\)/i })
  ).toBeInTheDocument();
  expect(screen.getByText("Fechado!")).toBeInTheDocument();
});

test("shows 10s 'Boa Guerra' splash at state_index === 0 while gating bots until elapsed and supports Zarpar early dismiss", async () => {
  vi.useFakeTimers();
  const introBotState = makeGameState({
    state_index: 0,
    colors: ["RED", "BLUE"],
    bot_colors: ["RED"],
    current_color: "RED",
    seat_names: { RED: "Creitu", BLUE: "João" },
  });
  vi.mocked(getState).mockResolvedValue(introBotState);
  vi.mocked(postAction).mockResolvedValue(introBotState);

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });

  expect(screen.getByText("Boa Guerra")).toBeInTheDocument();
  expect(postAction).not.toHaveBeenCalled();
  expect(gameAudio.unlockAndPlayMusic).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(9800);
  });
  expect(screen.getByText("Boa Guerra")).toBeInTheDocument();
  expect(postAction).not.toHaveBeenCalled();
  expect(gameAudio.unlockAndPlayMusic).not.toHaveBeenCalled();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });

  expect(screen.queryByText("Boa Guerra")).not.toBeInTheDocument();
  expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalled();
  expect(postAction).toHaveBeenCalledWith("game-123", undefined, {
    botOnly: true,
  });

  cleanup();
  vi.clearAllMocks();
  vi.mocked(getState).mockResolvedValue(introBotState);
  vi.mocked(postAction).mockResolvedValue(introBotState);

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(screen.getByText("Boa Guerra")).toBeInTheDocument();
  expect(gameAudio.unlockAndPlayMusic).not.toHaveBeenCalled();
  const zarparBtn = screen.getByRole("button", { name: /Zarpar para a Ilha/i });
  await act(async () => {
    fireEvent.click(zarparBtn);
  });
  expect(screen.queryByText("Boa Guerra")).not.toBeInTheDocument();
  expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalled();
  expect(postAction).toHaveBeenCalledWith("game-123", undefined, {
    botOnly: true,
  });
});

test("shows 3s 'Vez de ...' turn transition banner and visible discarded resource drops", async () => {
  const botTurn = makeGameState({
    state_index: 12,
    current_color: "RED",
    bot_colors: ["RED"],
    seat_names: { RED: "Jaó", BLUE: "João" },
    action_records: [],
  });
  const afterTurn = makeGameState({
    state_index: 15,
    current_color: "BLUE",
    bot_colors: ["RED"],
    seat_names: { RED: "Jaó", BLUE: "João" },
    action_records: [
      [["RED", "DISCARD_RESOURCE", "BRICK"], "BRICK"],
      [["RED", "DISCARD_RESOURCE", "WOOD"], "WOOD"],
      [["RED", "END_TURN", null], null],
    ] as GameState["action_records"],
  });
  const firstAction = deferred<GameState>();
  vi.mocked(getState).mockResolvedValue(botTurn);
  vi.mocked(postAction).mockReturnValue(firstAction.promise);

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  vi.useFakeTimers();

  await act(async () => {
    firstAction.resolve(afterTurn);
    await firstAction.promise;
  });

  expect(screen.getByText(/Vez de João — Sua vez!/i)).toBeInTheDocument();
  expect(screen.getByText("−Argila")).toBeInTheDocument();
  expect(screen.getByText("−Madeira")).toBeInTheDocument();
  expect(
    screen.getByRole("complementary", { name: /Últimas jogadas na mesa/i })
  ).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });
  expect(screen.getByText(/Vez de João — Sua vez!/i)).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1550);
  });

  expect(screen.queryByText(/Vez de João — Sua vez!/i)).not.toBeInTheDocument();
});

test("sends animated portrait taunt with TAUNT kind, shows cooldown, and animates incoming peer taunt", async () => {
  vi.useFakeTimers();
  const mpState = makeGameState({
    room_code: "TAUNT1",
    colors: ["RED", "BLUE"],
    bot_colors: [],
    current_color: "BLUE",
    seat_names: { RED: "Ana", BLUE: "João" },
  });

  vi.mocked(getState).mockResolvedValue(mpState);
  vi.mocked(getGameMessages).mockResolvedValue([]);
  vi.mocked(sendGameMessage).mockResolvedValue({
    id: 10,
    game_id: "game-123",
    color: "BLUE",
    sender_name: "João",
    kind: "TAUNT",
    body: "[TAUNT:olho_vivo] 🧐 De olho nessa sua estrada!",
    created_at: 1700000200,
  });

  renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(screen.getByTestId("board")).toBeInTheDocument();

  const tauntBtn = screen.getByRole("button", { name: /^Provocações$/i });
  fireEvent.click(tauntBtn);

  const paiaItem = screen.getByRole("button", { name: /Olho Vivo!/i });
  await act(async () => {
    fireEvent.click(paiaItem);
  });

  expect(sendGameMessage).toHaveBeenCalledWith("game-123", {
    body: "[TAUNT:olho_vivo] 🧐 De olho nessa sua estrada!",
    color: "BLUE",
    senderName: "João",
    kind: "TAUNT",
  });
  expect(screen.getByText(/De olho nessa sua estrada!/i)).toBeInTheDocument();
  expect(tauntBtn).toBeDisabled();

  // Cooldown clears after 3s
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3100);
  });
  expect(tauntBtn).toBeEnabled();
  expect(screen.queryByText(/De olho nessa sua estrada!/i)).not.toBeInTheDocument();

  // Incoming peer TAUNT animates without adding unread chat count
  vi.mocked(getGameMessages).mockResolvedValueOnce([
    {
      id: 11,
      game_id: "game-123",
      color: "RED",
      sender_name: "Ana",
      kind: "TAUNT",
      body: "[TAUNT:brinde] 🍻 Um brinde à ilha!",
      created_at: 1700000210,
    },
  ]);

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1600);
  });

  expect(screen.getByText(/Um brinde à ilha!/i)).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Bate-papo \(1 não lidas\)/i })
  ).not.toBeInTheDocument();
});

test("renders left vertical quick dock shortcuts for AlmanacModal and RightDrawer DiceHistogram", async () => {
  const rollRichState = makeGameState({
    game: {
      id: "game-123",
      vps_to_win: 10,
      discard_limit: 7,
      friendly_robber: false,
      dice_mode: "balanced",
    },
    dice_deck_remaining: 34,
    action_records: [
      [["RED", "ROLL", null], [2, 6]],
      [["BLUE", "ROLL", null], [3, 4]],
    ] as GameState["action_records"],
  });
  vi.mocked(getState).mockResolvedValue(rollRichState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  fireEvent.pointerDown(document.body);
  expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalledOnce();
  const dock = screen.getByRole("navigation", { name: /Atalhos da partida/i });
  expect(dock).toBeInTheDocument();

  const almanacBtn = screen.getByRole("button", { name: /^Almanaque$/i });
  fireEvent.click(almanacBtn);
  expect(
    await screen.findByText(/Almanaque & Regras — Rule the Isle/i)
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Fechar almanaque/i }));
  await waitFor(() => {
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  const historyBtn = screen.getByRole("button", { name: /^Histórico$/i });
  fireEvent.click(historyBtn);
  expect(await screen.findByText(/Histórico de Jogadas/i)).toBeInTheDocument();
  fireEvent.keyDown(document.activeElement || document.body, { key: "Escape" });

  const soundBtn = screen.getByRole("button", { name: /^Configurar áudio$/i });
  fireEvent.click(soundBtn);
  expect(screen.getByRole("heading", { name: "Áudio do Jogo" })).toBeInTheDocument();
  expect(screen.getByRole("slider", { name: "Música" })).toHaveValue("25");
  expect(screen.getByRole("slider", { name: "Efeitos" })).toHaveValue("80");
  expect(screen.getByRole("button", { name: "Mutar música" })).toBeInTheDocument();
  fireEvent.click(
    document.querySelector(".MuiPopover-root .MuiBackdrop-root") as HTMLElement
  );
  await waitFor(() => {
    expect(screen.queryByRole("heading", { name: "Áudio do Jogo" })).not.toBeInTheDocument();
  });

  const analysisBtn = screen.getByRole("button", { name: /^Chances \(IA\)$/i });
  fireEvent.click(analysisBtn);
  expect(
    await screen.findByRole("region", {
      name: /Estatísticas e distribuição dos dados/i,
    })
  ).toBeInTheDocument();
  expect(screen.getByText(/2 rolagem\(ns\) · Último: 7/i)).toBeInTheDocument();
  expect(screen.getByText(/Equilibrados · 34\/36/i)).toBeInTheDocument();
}, 15000);

test("retries music unlock after a blocked interaction and stops after success", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);
  gameAudio.unlockAndPlayMusic
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  renderGameScreen();
  expect(await screen.findByTestId("board")).toBeInTheDocument();

  await waitFor(() => expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalledTimes(1));
  fireEvent.pointerDown(document.body);
  await waitFor(() => expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalledTimes(2));
  fireEvent.keyDown(document.body, { key: "Enter" });

  expect(gameAudio.unlockAndPlayMusic).toHaveBeenCalledTimes(2);
});

test("locks dock speed to room bot_speed in online matches while keeping offline solo speed editable", async () => {
  localStorage.setItem("catan_game_speed_v1", "normal");
  const onlineTurboRoomState = makeGameState({
    state_index: 5,
    room_code: "RM9988",
    bot_speed: "turbo",
    colors: ["RED", "BLUE", "ORANGE"],
    bot_colors: ["ORANGE"],
    current_color: "RED",
    seat_names: { RED: "João", BLUE: "Maria", ORANGE: "Creitu" },
    current_playable_actions: [["RED", "END_TURN", null]],
  });
  vi.mocked(getState).mockResolvedValue(onlineTurboRoomState);

  renderGameScreen({ initialEntry: "/games/game-online?seat=RED" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const lockedBtn = screen.getByRole("button", {
    name: /Velocidade: Turbo \(Travada pela sala\)/i,
  });
  expect(lockedBtn).toBeDisabled();
  expect(lockedBtn).toHaveClass("is-locked", "is-turbo");

  fireEvent.click(lockedBtn);
  expect(localStorage.getItem("catan_game_speed_v1")).toBe("normal");
});

test("switches active match HUD, actions toolbar, and top bar cleanly to English when EN toggle is clicked", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);

  renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "ROLAR DADOS" })).toBeInTheDocument();

  const enBtn = screen.getByRole("button", { name: "EN" });
  fireEvent.click(enBtn);

  expect(localStorage.getItem("catan_language_v1")).toBe("en");
  expect(screen.getByRole("button", { name: "ROLL DICE" })).toBeInTheDocument();
  expect(screen.getAllByTitle("Victory Points").length).toBeGreaterThan(0);
  expect(
    screen.getByRole("navigation", { name: /Match shortcuts/i })
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "PT" }));
  expect(screen.getByRole("button", { name: "ROLAR DADOS" })).toBeInTheDocument();
});

test("solo match automatically binds perspective to human player and heals bot perspective", async () => {
  const soloState = makeGameState({
    state_index: 2,
    colors: ["ORANGE", "RED", "BLUE", "WHITE"],
    bot_colors: ["ORANGE", "BLUE", "WHITE"],
    current_color: "RED",
    current_prompt: "BUILD_INITIAL_SETTLEMENT",
    is_initial_build_phase: true,
    seat_names: {
      ORANGE: "Felire",
      RED: "Explorador da ilha",
      BLUE: "Creltu",
      WHITE: "Gulri",
    },
    current_playable_actions: [["RED", "BUILD_SETTLEMENT", 12]],
  });
  vi.mocked(getState).mockResolvedValue(soloState);

  // Render WITHOUT ?seat in url and without existing saved seat
  renderGameScreen({ initialEntry: "/games/local-solo-test" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  await waitFor(() => {
    expect(localStorage.getItem("catan_game_seat_local-solo-test")).toBe("RED");
  });
  expect(
    screen.getByText(/Fase Inicial — Explorador da ilha: Escolha um vértice para fundar sua Aldeia/i)
  ).toBeInTheDocument();
});

test("standardizes board visual and renders left dock without obsolete board skin button", async () => {
  const state = makeGameState();
  vi.mocked(getState).mockResolvedValue(state);

  renderGameScreen({ initialEntry: "/games/123" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const skinBtn = screen.queryByRole("button", {
    name: /Alternar estilo do tabuleiro/i,
  });
  expect(skinBtn).not.toBeInTheDocument();
});

test("toggles piece skin between contrast and cottage from left dock", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);

  renderGameScreen({ initialEntry: "/games/123" });

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const pieceSkinBtn = screen.getByRole("button", {
    name: /Alternar estilo das peças/i,
  });
  expect(pieceSkinBtn).toBeInTheDocument();
  expect(localStorage.getItem("catan_piece_skin_v1") ?? "contrast").toBe("contrast");

  fireEvent.click(pieceSkinBtn);
  expect(localStorage.getItem("catan_piece_skin_v1")).toBe("cottage");

  fireEvent.click(pieceSkinBtn);
  expect(localStorage.getItem("catan_piece_skin_v1")).toBe("contrast");
});

test("offers all three board styles independently of the pieces during a match", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);
  renderGameScreen();

  fireEvent.click(await screen.findByRole("button", { name: "Estilo do tabuleiro" }));
  const menu = within(screen.getByRole("menu", { name: "Estilo do tabuleiro" }));
  expect(menu.getByRole("menuitemradio", { name: "Diorama 3D" })).toBeChecked();
  expect(menu.getByRole("menuitemradio", { name: "Pintura Clássica" })).toBeInTheDocument();
  fireEvent.click(menu.getByRole("menuitemradio", { name: "Vetorial Simplificado" }));
  expect(localStorage.getItem("catan_board_skin_v1")).toBe("vector");
  expect(localStorage.getItem("catan_piece_skin_v1")).toBeNull();
});

test("renders game-top-hud-container enclosing top hud and player top bar, with full-bleed board-container", async () => {
  vi.mocked(getState).mockResolvedValue(baseState);

  const { container } = renderGameScreen();

  expect(await screen.findByTestId("board")).toBeInTheDocument();
  const hudContainer = container.querySelector(".game-top-hud-container");
  expect(hudContainer).toBeInTheDocument();
  expect(hudContainer?.querySelector(".game-top-hud")).toBeInTheDocument();
  expect(
    hudContainer?.querySelector(".cu-player-top-bar, .player-top-bar")
  ).toBeInTheDocument();
  expect(container.querySelector(".board-container")).toBeInTheDocument();
});

test("displays RobbedOverlay with crossed swords and lost card when the local player is robbed", async () => {
  const beforeRob = makeGameState({
    state_index: 10,
    current_color: "RED",
    bot_colors: [],
    current_prompt: "MOVE_ROBBER",
    seat_names: { RED: "Creitu", BLUE: "João" },
    player_state: {
      ...baseState.player_state,
      P1_ORE_IN_HAND: 1,
      P1_NUM_RESOURCES_IN_HAND: 1,
    },
    action_records: [
      [["RED", "PLAY_KNIGHT_CARD", null], null],
    ] as GameState["action_records"],
  });
  const afterRob = makeGameState({
    state_index: 11,
    current_color: "RED",
    bot_colors: [],
    current_prompt: "PLAY_TURN",
    seat_names: { RED: "Creitu", BLUE: "João" },
    player_state: {
      ...baseState.player_state,
      P1_ORE_IN_HAND: 0,
      P1_NUM_RESOURCES_IN_HAND: 0,
    },
    action_records: [
      [["RED", "PLAY_KNIGHT_CARD", null], null],
      [["RED", "MOVE_ROBBER", [[0, 0, 0], "BLUE"]], null],
    ] as GameState["action_records"],
  });

  vi.mocked(getState)
    .mockResolvedValueOnce(beforeRob)
    .mockResolvedValue(afterRob);

  renderGameScreen({ initialEntry: "/games/game-rob?seat=BLUE" });
  expect(await screen.findByTestId("board")).toBeInTheDocument();

  const overlay = await screen.findByTestId(
    "robbed-overlay",
    {},
    { timeout: 6000 }
  );
  expect(overlay).toHaveTextContent(/Você foi roubado/i);
  expect(overlay).toHaveTextContent(/Creitu.*Cavaleiro/i);
  expect(overlay).toHaveTextContent(/Minério/i);
  expect(overlay.querySelector(".robbed-overlay__swords")).toBeInTheDocument();
});

test("queues simultaneous award conquests FIFO with cinematic overlay and cleans up timer on unmount", async () => {
  vi.useFakeTimers();
  const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

  const preAward = makeGameState({
    state_index: 15,
    room_code: "AWD1",
    colors: ["RED", "BLUE"],
    current_color: "RED",
    bot_colors: [],
    seat_names: { RED: "Creitu", BLUE: "João" },
  });
  const dualAward = makeGameState({
    state_index: 16,
    room_code: "AWD1",
    colors: ["RED", "BLUE"],
    current_color: "RED",
    bot_colors: [],
    seat_names: { RED: "Creitu", BLUE: "João" },
    player_state: {
      ...preAward.player_state,
      P0_HAS_ARMY: true,
      P0_PLAYED_KNIGHT: 3,
      P1_HAS_ROAD: true,
      P1_LONGEST_ROAD_LENGTH: 6,
    },
  });

  vi.mocked(getState)
    .mockResolvedValueOnce(preAward)
    .mockResolvedValue(dualAward);

  const { container, unmount } = renderGameScreen({
    initialEntry: "/games/game-award-fifo?seat=BLUE",
  });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(screen.getByTestId("board")).toBeInTheDocument();

  // Trigger multiplayer poll for dualAward state
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1200);
  });

  const firstOverlay = screen.getByTestId("award-conquest-overlay");
  expect(firstOverlay).toHaveTextContent("Creitu");
  expect(screen.queryByTestId("award-conquest-banner")).toBeNull();
  expect(container.querySelector(".award-conquest-banner__rays")).toBeNull();

  // Advance full duration of first award (5300ms) -> FIFO advances to second award
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5300);
  });

  const secondOverlay = screen.getByTestId("award-conquest-overlay");
  expect(secondOverlay).toHaveTextContent("João");

  // Unmount while second timer is active and advance past timeout
  unmount();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(6000);
  });

  expect(consoleErrorSpy).not.toHaveBeenCalled();
  consoleErrorSpy.mockRestore();
});

test("shows DiceRollOverlay in multiplayer polling even when ROLL is followed by another action in the same state jump", async () => {
  vi.useFakeTimers();
  const base = makeGameState({
    state_index: 20,
    room_code: "DICE1",
    colors: ["RED", "BLUE"],
    current_color: "RED",
    bot_colors: [],
    seat_names: { RED: "João", BLUE: "Angelim" },
    action_records: [],
  });
  const jumpedAfterRoll = makeGameState({
    state_index: 22,
    room_code: "DICE1",
    colors: ["RED", "BLUE"],
    current_color: "BLUE",
    bot_colors: [],
    seat_names: { RED: "João", BLUE: "Angelim" },
    action_records: [
      [["RED", "ROLL", null], [2, 6]],
      [["RED", "END_TURN", null], null],
    ] as any,
  });

  vi.mocked(getState)
    .mockResolvedValueOnce(base)
    .mockResolvedValue(jumpedAfterRoll);

  const { container } = renderGameScreen({
    initialEntry: "/games/game-batch-roll?seat=BLUE",
  });

  await act(async () => {
    await vi.advanceTimersByTimeAsync(20);
  });
  expect(screen.getByTestId("board")).toBeInTheDocument();

  // Multiplayer poll (900ms) catches the jumped state [ROLL(2,6), END_TURN]
  await act(async () => {
    await vi.advanceTimersByTimeAsync(950);
  });

  // DiceRollOverlay MUST open with João as roller even though END_TURN was the last record
  const diceStageEl = container.querySelector(".tabletop-dice-stage");
  expect(diceStageEl).toBeInTheDocument();
  expect(within(diceStageEl as HTMLElement).getByText("João")).toBeInTheDocument();
  expect(within(diceStageEl as HTMLElement).getByText(/Rolando\.\.\./i)).toBeInTheDocument();

  // Advance past normal roll spin duration (3300ms) -> settles to Total 8
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3400);
  });
  expect(within(diceStageEl as HTMLElement).getByText(/Total 8/i)).toBeInTheDocument();
});

test("allows any seated human in a multiplayer room to save and pause the match and shows the paused overlay", async () => {
  const activeState = makeGameState({
    state_index: 15,
    num_turns: 12,
    room_code: "SAVE99",
    colors: ["RED", "BLUE", "ORANGE"],
    current_color: "RED",
    bot_colors: ["ORANGE"],
    seat_names: { RED: "Ana", BLUE: "Bruno", ORANGE: "Creitu" },
    is_paused: false,
  });
  const pausedState = {
    ...activeState,
    is_paused: true,
    paused_by: "Bruno",
    paused_at: 1796515000,
  };

  let currentMockState = activeState;
  vi.mocked(getState).mockImplementation(async () => currentMockState as any);
  vi.mocked(pauseGame).mockImplementationOnce(async () => {
    currentMockState = pausedState;
    return {
      ok: true,
      room_code: "SAVE99",
      game_id: "game-save-1",
      state: pausedState,
      room: {
        room_code: "SAVE99",
        status: "PAUSED",
        game_id: "game-save-1",
        is_host: false,
        my_color: "BLUE",
        config: {
          map_template: "BASE",
          vps_to_win: 10,
          discard_limit: 7,
          friendly_robber: false,
        },
        seats: [],
      },
    };
  });

  renderGameScreen({
    initialEntry: "/games/game-save-1?seat=BLUE",
  });

  const saveBtn = await screen.findByTestId("game-save-pause-btn");
  fireEvent.click(saveBtn);

  const confirmBtn = await screen.findByTestId("confirm-save-pause-btn");
  fireEvent.click(confirmBtn);

  await waitFor(() => {
    expect(pauseGame).toHaveBeenCalledWith("game-save-1", "BLUE");
    expect(screen.getByTestId("game-paused-overlay")).toBeInTheDocument();
  });
  expect(screen.getByTestId("game-paused-overlay")).toHaveTextContent(
    /Salva por Bruno no turno 12/i
  );
  expect(await screen.findByRole("button", { name: "Pronto para continuar" })).toBeEnabled();
  expect(
    await screen.findByRole("button", { name: /Ir para Sala de Retomada/i })
  ).toBeInTheDocument();
});

test.each([
  { action: ["RED", "PLAY_MONOPOLY", "ORE"], badge: "MONOPÓLIO", resource: true },
  { action: ["RED", "PLAY_ROAD_BUILDING", null], badge: "CONSTRUÇÃO DE ESTRADAS", resource: false },
] as const)("reveals $badge over the board when it is played", async ({ action, badge, resource }) => {
  const before = makeGameState({
    state_index: 5, current_color: "RED", bot_colors: ["RED"], action_records: [],
  });
  const after = makeGameState({
    ...before, state_index: 6,
    action_records: [[action, null]] as GameState["action_records"],
  });
  const step = deferred<GameState>();
  vi.mocked(getState).mockResolvedValue(before);
  vi.mocked(postAction).mockReturnValue(step.promise);
  const { container } = renderGameScreen({ initialEntry: "/games/game-123?seat=BLUE" });
  await screen.findByTestId("board");
  await act(async () => {
    step.resolve(after);
    await step.promise;
  });
  await waitFor(() => expect(container.querySelector(".game-dev-reveal")).toHaveTextContent(badge));
  expect(Boolean(container.querySelector(".game-dev-reveal__resource"))).toBe(resource);
});

test("renders at most one top-of-map alert at a time (never stacks turn banner and action spotlight)", async () => {
  const beforeRoad = makeGameState({
    state_index: 5,
    current_color: "RED",
    bot_colors: ["RED"],
    is_initial_build_phase: true,
    current_prompt: "BUILD_INITIAL_ROAD",
    seat_names: { RED: "Guire", BLUE: "pomba" },
    action_records: [],
  });
  const afterRoadAndTurnSwitch = makeGameState({
    state_index: 6,
    current_color: "BLUE",
    bot_colors: ["RED"],
    is_initial_build_phase: true,
    current_prompt: "BUILD_INITIAL_SETTLEMENT",
    seat_names: { RED: "Guire", BLUE: "pomba" },
    action_records: [[["RED", "BUILD_ROAD", [1, 2]], null]] as GameState["action_records"],
  });

  const step = deferred<GameState>();
  vi.mocked(getState).mockResolvedValue(beforeRoad);
  vi.mocked(postAction).mockReturnValue(step.promise);

  const { container } = renderGameScreen({
    initialEntry: "/games/game-123?seat=BLUE",
  });
  expect(await screen.findByTestId("board")).toBeInTheDocument();

  await act(async () => {
    step.resolve(afterRoadAndTurnSwitch);
    await step.promise;
  });

  const stage = container.querySelector(".game-alert-stage");
  expect(stage).toBeTruthy();
  expect(stage?.children.length).toBe(1);
  expect(container.querySelector(".turn-transition-banner")).toBeTruthy();
  expect(container.querySelector(".action-spotlight-toast")).toBeNull();
});
