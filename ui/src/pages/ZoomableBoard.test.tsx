import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import ZoomableBoard, { CONFIRM_PLACEMENT_STORAGE_KEY } from "./ZoomableBoard";
import { computeBoardLayout, isAnchoredDiceVisible } from "./Board";
import { StateProvider, store } from "../store";
import { makeGameState } from "../test/fixtures";
import { postAction } from "../utils/apiClient";
import ACTIONS from "../actions";
import { useContext, useEffect } from "react";
import type { GameState } from "../utils/api.types";

const snackbar = vi.hoisted(() => ({
  enqueueSnackbar: vi.fn(),
  closeSnackbar: vi.fn(),
}));

const zoomControls = vi.hoisted(() => ({
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  resetTransform: vi.fn(),
}));

vi.mock("../utils/apiClient", () => ({
  postAction: vi.fn(),
}));

vi.mock("notistack", () => ({
  useSnackbar: () => snackbar,
}));

vi.mock("react-zoom-pan-pinch", () => ({
  TransformWrapper: ({ children }: { children: any }) => (
    <div>
      {typeof children === "function"
        ? children(zoomControls)
        : children}
    </div>
  ),
  TransformComponent: ({ children }: { children: any }) => (
    <div>{children}</div>
  ),
}));

const theme = createTheme();

function SeedState({
  gameState,
  isRollingDice = false,
}: {
  gameState: GameState;
  isRollingDice?: boolean;
}) {
  const { state, dispatch } = useContext(store);
  useEffect(() => {
    dispatch({ type: ACTIONS.SET_GAME_STATE, data: gameState });
  }, [dispatch, gameState]);
  if (!state.gameState) return null;
  return <ZoomableBoard replayMode={false} isRollingDice={isRollingDice} />;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("ZoomableBoard robber victim selector", () => {
  test("displays seat_names instead of color labels (Creitu / Jaó instead of Azul / Laranja)", async () => {
    const gameState = makeGameState({
      colors: ["RED", "BLUE", "ORANGE", "WHITE"],
      bot_colors: ["BLUE", "ORANGE", "WHITE"],
      current_color: "RED",
      current_player_index: 0,
      current_turn_index: 0,
      current_prompt: "MOVE_ROBBER",
      robber_coordinate: [1, -1, 0],
      seat_names: {
        RED: "Anfitrião",
        BLUE: "Creitu",
        ORANGE: "Jaó",
        WHITE: "Guire",
      },
      player_state: {
        ...makeGameState().player_state,
        P1_NUM_RESOURCES_IN_HAND: 4,
        P2_NUM_RESOURCES_IN_HAND: 19,
        P3_NUM_RESOURCES_IN_HAND: 5,
      },
      tiles: [
        {
          coordinate: [0, 0, 0],
          tile: { id: 0, type: "RESOURCE_TILE", resource: "ORE", number: 6 },
        },
        {
          coordinate: [1, -1, 0],
          tile: { id: 1, type: "DESERT" },
        },
      ],
      current_playable_actions: [
        ["RED", "MOVE_ROBBER", [[0, 0, 0], "BLUE"]],
        ["RED", "MOVE_ROBBER", [[0, 0, 0], "ORANGE"]],
        ["RED", "MOVE_ROBBER", [[0, 0, 0], "WHITE"]],
      ],
    });

    vi.mocked(postAction).mockResolvedValue(
      makeGameState({ ...gameState, current_prompt: "PLAY_TURN" })
    );

    const { container } = render(
      <ThemeProvider theme={theme}>
        <StateProvider>
          <MemoryRouter initialEntries={["/games/game-123"]}>
            <Routes>
              <Route
                path="/games/:gameId"
                element={<SeedState gameState={gameState} />}
              />
            </Routes>
          </MemoryRouter>
        </StateProvider>
      </ThemeProvider>
    );

    const tileEl = container.querySelector(".tile");
    expect(tileEl).toBeTruthy();
    // 1st click previews robber on the hex when 2-click confirmation is active
    fireEvent.click(tileEl!);
    expect(
      screen.getByText(/Confirmar posicionamento do Ladrão\?/i)
    ).toBeInTheDocument();
    expect(container.querySelector(".robber--pending")).toBeTruthy();
    expect(postAction).not.toHaveBeenCalled();

    // 2nd click on the same hex opens the steal victim selector
    fireEvent.click(tileEl!);

    expect(
      await screen.findByText(/Escolha de Quem Roubar 1 Recurso/i)
    ).toBeInTheDocument();
    expect(screen.getByText("Creitu")).toBeInTheDocument();
    expect(screen.getByText("Jaó")).toBeInTheDocument();
    expect(screen.getByText("Guire")).toBeInTheDocument();
    expect(screen.getByText("19 carta(s) na mão")).toBeInTheDocument();
    expect(screen.queryByText("Azul")).not.toBeInTheDocument();
    expect(screen.queryByText("Laranja")).not.toBeInTheDocument();
    expect(screen.queryByText("Branco")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Jaó"));
    expect(postAction).toHaveBeenCalledWith("game-123", [
      "RED",
      "MOVE_ROBBER",
      [[0, 0, 0], "ORANGE"],
    ]);
  });

  test("requires confirmation before placement by default (Catan Universe style), and supports 1-click when toggled off", async () => {
    const buildableState = makeGameState({
      is_initial_build_phase: true,
      current_color: "BLUE",
      current_prompt: "BUILD_INITIAL_SETTLEMENT",
      nodes: {
        "0": {
          id: 0,
          tile_coordinate: [0, 0, 0],
          direction: "SOUTHWEST",
          building: null,
          color: null,
        },
      },
      current_playable_actions: [["BLUE", "BUILD_SETTLEMENT", 0]],
    });
    vi.mocked(postAction).mockResolvedValue(buildableState);

    const renderSeeded = () =>
      render(
        <ThemeProvider theme={theme}>
          <StateProvider>
            <MemoryRouter initialEntries={["/games/game-123"]}>
              <Routes>
                <Route
                  path="/games/:gameId"
                  element={<SeedState gameState={buildableState} />}
                />
              </Routes>
            </MemoryRouter>
          </StateProvider>
        </ThemeProvider>
      );

    const { container, unmount } = renderSeeded();

    const toggleBtn = await screen.findByRole("button", {
      name: /Confirmar jogada em 2 cliques/i,
    });
    // Default is now ENABLED for player safety (Catan Universe behavior)
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    const buildableNode = container.querySelector(".node--buildable") as HTMLElement;
    expect(buildableNode).toBeTruthy();

    // 1st click on node opens provisional ghost preview and confirmation dock without executing
    await act(async () => {
      fireEvent.click(buildableNode);
    });
    expect(postAction).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Confirmar construção de Aldeia\?/i)
    ).toBeInTheDocument();
    expect(container.querySelector(".node--pending")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Confirmar Construção/i })
    ).toBeInTheDocument();

    // Cancel clears confirmation bar and ghost preview
    fireEvent.click(screen.getByRole("button", { name: /✕ Cancelar/i }));
    expect(
      screen.queryByText(/Confirmar construção de Aldeia\?/i)
    ).not.toBeInTheDocument();
    expect(postAction).not.toHaveBeenCalled();

    // 1st click then Catan Universe green check button executes postAction
    fireEvent.click(buildableNode);
    expect(
      screen.getByText(/Confirmar construção de Aldeia\?/i)
    ).toBeInTheDocument();
    const cuConfirmBtn = screen.getByRole("button", { name: /Confirmar Construção/i });
    await act(async () => {
      fireEvent.click(cuConfirmBtn);
    });
    expect(postAction).toHaveBeenCalledTimes(1);
    expect(postAction).toHaveBeenCalledWith("game-123", [
      "BLUE",
      "BUILD_SETTLEMENT",
      0,
    ]);

    vi.clearAllMocks();

    // Toggle OFF to switch to instant 1-click
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(localStorage.getItem(CONFIRM_PLACEMENT_STORAGE_KEY)).toBe("0");

    await act(async () => {
      fireEvent.click(buildableNode);
    });
    expect(postAction).toHaveBeenCalledTimes(1);
    expect(postAction).toHaveBeenCalledWith("game-123", [
      "BLUE",
      "BUILD_SETTLEMENT",
      0,
    ]);

    unmount();
  });

  test("ZoomableBoard provides smooth zoom controls and reset camera buttons", () => {
    const gameState = makeGameState();

    render(
      <ThemeProvider theme={theme}>
        <StateProvider>
          <MemoryRouter initialEntries={["/games/game-123"]}>
            <Routes>
              <Route
                path="/games/:gameId"
                element={<SeedState gameState={gameState} />}
              />
            </Routes>
          </MemoryRouter>
        </StateProvider>
      </ThemeProvider>
    );

    const zoomInBtn = screen.getByLabelText(/Zoom \+/i);
    const zoomOutBtn = screen.getByLabelText(/Zoom -/i);
    const resetBtn = screen.getByLabelText(/Centralizar tabuleiro/i);

    expect(zoomInBtn).toBeInTheDocument();
    expect(zoomOutBtn).toBeInTheDocument();
    expect(resetBtn).toBeInTheDocument();

    fireEvent.click(zoomInBtn);
    expect(zoomControls.zoomIn).toHaveBeenCalledWith(0.25, 220, "easeOutCubic");

    fireEvent.click(zoomOutBtn);
    expect(zoomControls.zoomOut).toHaveBeenCalledWith(0.25, 220, "easeOutCubic");

    fireEvent.click(resetBtn);
    expect(zoomControls.resetTransform).toHaveBeenCalledWith(250, "easeOutCubic");
  });

  test("suppresses producing-number highlight and robber-placement flashing/clicks while isRollingDice is true", () => {
    const sevenRollState = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: ["RED"],
      current_color: "BLUE",
      current_player_index: 1,
      current_turn_index: 1,
      current_prompt: "MOVE_ROBBER",
      robber_coordinate: [1, -1, 0],
      tiles: [
        {
          coordinate: [0, 0, 0],
          tile: { id: 0, type: "RESOURCE_TILE", resource: "ORE", number: 6 },
        },
        {
          coordinate: [1, -1, 0],
          tile: { id: 1, type: "DESERT" },
        },
      ],
      current_playable_actions: [["BLUE", "MOVE_ROBBER", [[0, 0, 0], undefined]]],
      action_records: [[["BLUE", "ROLL", null], [3, 4]]],
    });

    const producingRollState = makeGameState({
      ...sevenRollState,
      current_prompt: "PLAY_TURN",
      current_playable_actions: [["BLUE", "END_TURN", null]],
      action_records: [[["BLUE", "ROLL", null], [3, 3]]],
    });

    const renderRolling = (gameState: GameState, isRollingDice: boolean) => (
      <ThemeProvider theme={theme}>
        <StateProvider>
          <MemoryRouter initialEntries={["/games/game-123?seat=BLUE"]}>
            <Routes>
              <Route
                path="/games/:gameId"
                element={
                  <SeedState
                    gameState={gameState}
                    isRollingDice={isRollingDice}
                  />
                }
              />
            </Routes>
          </MemoryRouter>
        </StateProvider>
      </ThemeProvider>
    );

    const { container, rerender } = render(renderRolling(sevenRollState, true));
    expect(container.querySelector(".tile--flashing")).toBeNull();
    expect(container.querySelector(".tile__robber-target-ring")).toBeNull();
    const firstTile = container.querySelector(".tile");
    expect(firstTile).toBeTruthy();
    fireEvent.click(firstTile!);
    expect(postAction).not.toHaveBeenCalled();

    rerender(renderRolling(sevenRollState, false));
    expect(container.querySelector(".tile--flashing")).not.toBeNull();
    expect(container.querySelector(".tile__robber-target-ring")).not.toBeNull();

    rerender(renderRolling(producingRollState, true));
    expect(container.querySelector(".tile--producing")).toBeNull();
    expect(container.querySelector(".number-token--producing")).toBeNull();

    rerender(renderRolling(producingRollState, false));
    expect(container.querySelector(".tile--producing")).not.toBeNull();
    expect(container.querySelector(".number-token--producing")).not.toBeNull();
  });

  test("applies 2-click confirmation toggle to MOVE_ROBBER (7 roll and Knight card) with pending robber preview and instant 1-click when off", async () => {
    const robberState = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: ["BLUE"],
      current_color: "RED",
      current_player_index: 0,
      current_turn_index: 0,
      current_prompt: "MOVE_ROBBER",
      robber_coordinate: [1, -1, 0],
      tiles: [
        {
          coordinate: [0, 0, 0],
          tile: { id: 0, type: "RESOURCE_TILE", resource: "WHEAT", number: 8 },
        },
        {
          coordinate: [1, -1, 0],
          tile: { id: 1, type: "DESERT" },
        },
      ],
      current_playable_actions: [["RED", "MOVE_ROBBER", [[0, 0, 0]]]],
    });
    vi.mocked(postAction).mockResolvedValue(robberState);

    const { container, unmount } = render(
      <ThemeProvider theme={theme}>
        <StateProvider>
          <MemoryRouter initialEntries={["/games/game-rob-confirm"]}>
            <Routes>
              <Route
                path="/games/:gameId"
                element={<SeedState gameState={robberState} />}
              />
            </Routes>
          </MemoryRouter>
        </StateProvider>
      </ThemeProvider>
    );

    const toggleBtn = await screen.findByRole("button", {
      name: /Confirmar jogada em 2 cliques/i,
    });
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    const tileEl = container.querySelector(".tile") as HTMLElement;
    expect(tileEl).toBeTruthy();

    // 1st click opens robber preview & confirmation dock without posting
    fireEvent.click(tileEl);
    expect(postAction).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Confirmar posicionamento do Ladrão\?/i)
    ).toBeInTheDocument();
    expect(container.querySelector(".robber--pending")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Confirmar Ladrão/i })
    ).toBeInTheDocument();

    // Cancel clears pending robber preview
    fireEvent.click(screen.getByRole("button", { name: /✕ Cancelar/i }));
    expect(
      screen.queryByText(/Confirmar posicionamento do Ladrão\?/i)
    ).not.toBeInTheDocument();
    expect(container.querySelector(".robber--pending")).toBeNull();
    expect(postAction).not.toHaveBeenCalled();

    // 1st click + confirm dock button executes MOVE_ROBBER
    fireEvent.click(tileEl);
    expect(
      screen.getByText(/Confirmar posicionamento do Ladrão\?/i)
    ).toBeInTheDocument();
    const confirmRobberBtn = screen.getByRole("button", {
      name: /Confirmar Ladrão/i,
    });
    await act(async () => {
      fireEvent.click(confirmRobberBtn);
    });
    expect(postAction).toHaveBeenCalledTimes(1);
    expect(postAction).toHaveBeenCalledWith("game-rob-confirm", [
      "RED",
      "MOVE_ROBBER",
      [[0, 0, 0]],
    ]);

    vi.clearAllMocks();

    // Turning off confirmation makes a single click execute immediately
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    await act(async () => {
      fireEvent.click(tileEl);
    });
    expect(postAction).toHaveBeenCalledTimes(1);
    expect(postAction).toHaveBeenCalledWith("game-rob-confirm", [
      "RED",
      "MOVE_ROBBER",
      [[0, 0, 0]],
    ]);

    unmount();
  });

  test("isAnchoredDiceVisible allows table-box dice on wide 16:9 at 1x and falls back when narrow or zoomed", () => {
    const wide = computeBoardLayout({
      width: 1920,
      height: 980,
      containerWidth: 1920,
      containerHeight: 980,
      isMobile: false,
    });
    expect(isAnchoredDiceVisible(wide, { scale: 1, positionX: 0, positionY: 0 })).toBe(true);
    expect(isAnchoredDiceVisible(wide, { scale: 1.35, positionX: -300, positionY: -150 })).toBe(false);

    const narrow = computeBoardLayout({
      width: 1100,
      height: 850,
      containerWidth: 1100,
      containerHeight: 850,
      isMobile: false,
    });
    expect(isAnchoredDiceVisible(narrow, { scale: 1, positionX: 0, positionY: 0 })).toBe(false);
  });

  test("cancelling Road Building before confirming 1st free road does not post PLAY_ROAD_BUILDING; confirming commits both actions", async () => {
    const mockState = makeGameState({
      current_color: "RED",
      bot_colors: ["BLUE"],
      current_prompt: "PLAY_TURN",
      is_initial_build_phase: false,
      is_road_building: false,
      free_roads_available: 0,
      edges: [
        {
          id: [0, 1],
          tile_coordinate: [0, 0, 0],
          direction: "NORTHEAST",
          color: null,
        },
      ],
      road_building_edges: [[0, 1]],
      current_playable_actions: [["RED", "PLAY_ROAD_BUILDING", null]],
    });
    vi.mocked(postAction).mockResolvedValue({
      ...mockState,
      is_road_building: true,
      free_roads_available: 1,
      state_index: mockState.state_index + 1,
    });

    function RoadBuildingHarness({ initialGs }: { initialGs: GameState }) {
      const { state, dispatch } = useContext(store);
      useEffect(() => {
        dispatch({ type: ACTIONS.SET_GAME_STATE, data: initialGs });
        dispatch({ type: ACTIONS.PLAY_ROAD_BUILDING });
      }, [dispatch, initialGs]);
      if (!state.gameState) return null;
      return (
        <>
          <button
            type="button"
            onClick={() => dispatch({ type: ACTIONS.CANCEL_ROAD_BUILDING })}
          >
            cancel-card
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: ACTIONS.PLAY_ROAD_BUILDING })}
          >
            reopen-card
          </button>
          <ZoomableBoard replayMode={false} />
        </>
      );
    }

    const { container, unmount } = render(
      <ThemeProvider theme={theme}>
        <StateProvider>
          <MemoryRouter initialEntries={["/games/game-rb-cancel"]}>
            <Routes>
              <Route
                path="/games/:gameId"
                element={<RoadBuildingHarness initialGs={mockState} />}
              />
            </Routes>
          </MemoryRouter>
        </StateProvider>
      </ThemeProvider>
    );

    const edgeEl = container.querySelector(".edge--buildable") as HTMLElement;
    expect(edgeEl).toBeTruthy();

    // 1) Click edge -> opens preview without calling server at all
    fireEvent.click(edgeEl);
    expect(postAction).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Confirmar 1ª Estrada Grátis/i)
    ).toBeInTheDocument();

    // 2) Cancel preview & cancel the card -> ZERO server calls, card preserved!
    fireEvent.click(screen.getByRole("button", { name: /✕ Cancelar/i }));
    fireEvent.click(screen.getByRole("button", { name: "cancel-card" }));
    expect(postAction).not.toHaveBeenCalled();
    expect(container.querySelector(".edge--buildable")).toBeNull();

    // 3) Reopen card, select edge, and confirm -> posts PLAY_ROAD_BUILDING then BUILD_ROAD
    fireEvent.click(screen.getByRole("button", { name: "reopen-card" }));
    const edgeAgain = container.querySelector(".edge--buildable") as HTMLElement;
    expect(edgeAgain).toBeTruthy();
    fireEvent.click(edgeAgain);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /✓ Confirmar/i }));
    });
    expect(postAction).toHaveBeenCalledTimes(2);
    expect(postAction).toHaveBeenNthCalledWith(1, "game-rb-cancel", [
      "RED",
      "PLAY_ROAD_BUILDING",
      null,
    ]);
    expect(postAction).toHaveBeenNthCalledWith(2, "game-rb-cancel", [
      "RED",
      "BUILD_ROAD",
      [0, 1],
    ]);

    unmount();
  });
});
