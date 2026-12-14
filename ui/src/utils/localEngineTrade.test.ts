import { afterEach, describe, expect, test, vi } from "vitest";
import {
  localCreateGame,
  localGetState,
  localPostAction,
  localSetTradeAutoDecline,
} from "./localEngine";
import type { Color, GameActionRecord, GameState } from "./api.types";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

test("records a human's automatic refusal and resumes manual responses after disabling it", () => {
  const id = localCreateGame({ players: ["HUMAN", "HUMAN", "HUMAN"], mapTemplate: "BASE", vpsToWin: 10, discardLimit: 7, friendlyRobber: true });
  advanceToPostRollHumanTurn(id);
  const start = setHandsInLocalGame(id, { RED: [2, 0, 0, 0, 0], BLUE: [0, 2, 0, 0, 0], ORANGE: [0, 2, 0, 0, 0] });
  const [first, second] = start.colors.filter((color) => color !== "RED");
  localSetTradeAutoDecline(id, first, true);
  const waiting = localPostAction(id, ["RED", "OFFER_TRADE", [1, 0, 0, 0, 0, 0, 1, 0, 0, 0]]);
  expect(waiting.current_color).toBe(second);
  expect(waiting.action_records[waiting.action_records.length - 1][0].slice(0, 2)).toEqual([first, "REJECT_TRADE"]);
  expect(waiting.trade_auto_decline_colors).toEqual([first]);

  const closed = localSetTradeAutoDecline(id, second, true);
  expect(closed.current_prompt).toBe("PLAY_TURN");
  expect(closed.action_records[closed.action_records.length - 1][0].slice(0, 2)).toEqual([second, "REJECT_TRADE"]);

  localSetTradeAutoDecline(id, first, false);
  const next = localPostAction(id, ["RED", "OFFER_TRADE", [1, 0, 0, 0, 0, 0, 1, 0, 0, 0]]);
  expect(next.current_color).toBe(first);
  expect(next.current_playable_actions.some((action) => action[1] === "ACCEPT_TRADE")).toBe(true);
});

test("proposer cancels during responses; neither another player nor a stale acceptance can change it", () => {
  const id = localCreateGame({ players: ["HUMAN", "CATANATRON", "CATANATRON"], mapTemplate: "BASE", vpsToWin: 10, discardLimit: 7, friendlyRobber: true });
  advanceToPostRollHumanTurn(id);
  setHandsInLocalGame(id, { RED: [2, 0, 0, 0, 0], BLUE: [0, 2, 0, 0, 0], ORANGE: [0, 2, 0, 0, 0] });
  const waiting = localPostAction(id, ["RED", "OFFER_TRADE", [1, 0, 0, 0, 0, 0, 1, 0, 0, 0]]);
  const stale = waiting.current_playable_actions[0];
  expect(() => localPostAction(id, [waiting.current_color, "CANCEL_TRADE", null])).toThrow();
  const cancelled = localPostAction(id, ["RED", "CANCEL_TRADE", null]);
  expect(cancelled.current_prompt).toBe("PLAY_TURN");
  expect(cancelled.current_color).toBe("RED");
  expect(cancelled.is_resolving_trade).toBe(false);
  expect(() => localPostAction(id, stale)).toThrow();
});

test.each(["SETTLEMENT", "CITY"] as const)("robber blocks only its tile for a %s, even when adjacent tiles have the same resource and number", (building) => {
  const id = localCreateGame({ players: ["HUMAN", "CATANATRON"], mapTemplate: "BASE", vpsToWin: 10, discardLimit: 7, friendlyRobber: false });
  advanceToPostRollHumanTurn(id);
  setHandsInLocalGame(id, { RED: [0, 0, 0, 0, 0], BLUE: [0, 0, 0, 0, 0] });
  const raw = JSON.parse(localStorage.getItem("catan_local_games_v1")!);
  const st: GameState = raw[id].state;
  st.tiles = [
    { coordinate: [0, 0, 0], tile: { id: 0, type: "RESOURCE_TILE", resource: "WOOD", number: 6 } },
    { coordinate: [1, -1, 0], tile: { id: 1, type: "RESOURCE_TILE", resource: "WOOD", number: 6 } },
    { coordinate: [0, -1, 1], tile: { id: 2, type: "RESOURCE_TILE", resource: "WHEAT", number: 6 } },
  ];
  st.robber_coordinate = [0, 0, 0];
  st.resource_freqdeck = [19, 19, 19, 19, 19];
  st.game.dice_mode = "random";
  st.player_state[`P${st.colors.indexOf("RED")}_HAS_ROLLED`] = false;
  st.nodes = { "0": { id: 0, color: "RED", building, tile_coordinate: [0, 0, 0], direction: "SOUTHWEST" } };
  st.adjacent_tiles = { "0": st.tiles.map((pt) => pt.tile) };
  localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));
  vi.spyOn(Math, "random").mockReturnValue(.4); // 3 + 3
  const next = localPostAction(id, ["RED", "ROLL", null]);
  const key = `P${next.colors.indexOf("RED")}`;
  const amount = building === "CITY" ? 2 : 1;
  expect(next.player_state[`${key}_WOOD_IN_HAND`]).toBe(amount);
  expect(next.player_state[`${key}_WHEAT_IN_HAND`]).toBe(amount);
});

function setHandsInLocalGame(
  gameId: string,
  hands: Partial<Record<Color, [number, number, number, number, number]>>
): GameState {
  const raw = JSON.parse(localStorage.getItem("catan_local_games_v1") || "{}");
  const entry = raw[gameId];
  const st: GameState = entry.state;
  for (const [col, counts] of Object.entries(hands)) {
    const idx = st.colors.indexOf(col as Color);
    const k = `P${idx}`;
    const [wood, brick, sheep, wheat, ore] = counts!;
    st.player_state[`${k}_WOOD_IN_HAND`] = wood;
    st.player_state[`${k}_BRICK_IN_HAND`] = brick;
    st.player_state[`${k}_SHEEP_IN_HAND`] = sheep;
    st.player_state[`${k}_WHEAT_IN_HAND`] = wheat;
    st.player_state[`${k}_ORE_IN_HAND`] = ore;
    st.player_state[`${k}_NUM_RESOURCES_IN_HAND`] =
      wood + brick + sheep + wheat + ore;
  }
  localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));
  return localGetState(gameId);
}

function advanceToPostRollHumanTurn(gameId: string): GameState {
  let state = localGetState(gameId);
  while (state.is_initial_build_phase) {
    state = state.bot_colors.includes(state.current_color)
      ? localPostAction(gameId)
      : localPostAction(gameId, state.current_playable_actions[0]);
  }
  let guard = 0;
  while (
    (state.current_color !== "RED" || state.current_prompt !== "PLAY_TURN") &&
    guard < 80
  ) {
    guard += 1;
    if (state.bot_colors.includes(state.current_color)) {
      state = localPostAction(gameId);
      continue;
    }
    const k = `P${state.colors.indexOf(state.current_color)}`;
    if (
      state.current_prompt === "PLAY_TURN" &&
      !state.player_state[`${k}_HAS_ROLLED`]
    ) {
      state = localPostAction(gameId, [state.current_color, "ROLL", null]);
    } else if (state.current_prompt === "MOVE_ROBBER") {
      state = localPostAction(gameId, state.current_playable_actions[0]);
    } else if (state.current_prompt === "DISCARD") {
      state = localPostAction(gameId, state.current_playable_actions[0]);
    } else {
      state = localPostAction(gameId, [state.current_color, "END_TURN", null]);
    }
  }
  const k = `P${state.colors.indexOf("RED")}`;
  if (
    state.current_prompt === "PLAY_TURN" &&
    !state.player_state[`${k}_HAS_ROLLED`]
  ) {
    state = localPostAction(gameId, ["RED", "ROLL", null]);
  }
  while (
    state.current_prompt === "DISCARD" ||
    state.current_prompt === "MOVE_ROBBER"
  ) {
    state = state.bot_colors.includes(state.current_color)
      ? localPostAction(gameId)
      : localPostAction(gameId, state.current_playable_actions[0]);
  }
  return state;
}

describe("localEngine domestic P2P trade", () => {
  test("hard robber chooses a productive tile and the closest plausible winner on it", () => {
    const gameId = localCreateGame({
      players: ["CATANATRON", "HUMAN", "HUMAN"],
      mapTemplate: "BASE", vpsToWin: 10, discardLimit: 7, friendlyRobber: false,
    });
    setHandsInLocalGame(gameId, { BLUE: [4, 1, 1, 1, 1], ORANGE: [1, 0, 0, 0, 0] });
    const raw = JSON.parse(localStorage.getItem("catan_local_games_v1")!);
    const state: GameState = raw[gameId].state;
    const blue = `P${state.colors.indexOf("BLUE")}`;
    const orange = `P${state.colors.indexOf("ORANGE")}`;
    state.player_state[`${blue}_VICTORY_POINTS`] = 9;
    state.player_state[`${orange}_VICTORY_POINTS`] = 8;
    state.current_color = "RED";
    state.current_player_index = state.colors.indexOf("RED");
    state.current_turn_index = state.current_player_index;
    state.current_prompt = "MOVE_ROBBER";
    state.is_initial_build_phase = false;
    const [weak, strong] = state.tiles.filter(({ tile }) => tile.type === "RESOURCE_TILE");
    if (weak.tile.type !== "RESOURCE_TILE" || strong.tile.type !== "RESOURCE_TILE") {
      throw new Error("Expected resource tiles");
    }
    weak.tile.number = 2;
    strong.tile.number = 8;
    const weakId = weak.tile.id;
    const strongId = strong.tile.id;
    const weakNode = Object.values(state.nodes).find(({ id }) =>
      state.adjacent_tiles[id].some((tile) => "id" in tile && tile.id === weakId) &&
      !state.adjacent_tiles[id].some((tile) => "id" in tile && tile.id === strongId)
    )!;
    const strongNodes = Object.values(state.nodes).filter(({ id }) =>
      state.adjacent_tiles[id].some((tile) => "id" in tile && tile.id === strongId)
    );
    weakNode.color = "BLUE";
    weakNode.building = "SETTLEMENT";
    strongNodes[0].color = "ORANGE";
    strongNodes[0].building = "CITY";
    strongNodes[1].color = "BLUE";
    strongNodes[1].building = "SETTLEMENT";
    state.action_records.push([["ORANGE", "BUY_DEVELOPMENT_CARD", null], "KNIGHT"]);
    for (let turn = 0; turn < 3; turn++) {
      state.action_records.push([["ORANGE", "END_TURN", null], null]);
    }
    state.current_playable_actions = [
      ["RED", "MOVE_ROBBER", [weak.coordinate, "BLUE"]],
      ["RED", "MOVE_ROBBER", [strong.coordinate, "BLUE"]],
      ["RED", "MOVE_ROBBER", [strong.coordinate, "ORANGE"]],
    ];
    localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));

    const next = localPostAction(gameId);
    expect(next.action_records[next.action_records.length - 1][0]).toEqual(
      ["RED", "MOVE_ROBBER", [strong.coordinate, "ORANGE"]]
    );
  });

  test.each(["KNIGHT", "VICTORY_POINT"] as const)(
    "hard bot refuses a potentially winning development draw regardless of the hidden %s",
    (keptCard) => {
      const gameId = localCreateGame({
        players: ["HUMAN", "CATANATRON", "CATANATRON"],
        mapTemplate: "BASE", vpsToWin: 10, discardLimit: 7, friendlyRobber: false,
      });
      advanceToPostRollHumanTurn(gameId);
      setHandsInLocalGame(gameId, { RED: [0, 0, 1, 3, 0], BLUE: [0, 0, 0, 0, 4], ORANGE: [0, 0, 0, 0, 0] });
      const raw = JSON.parse(localStorage.getItem("catan_local_games_v1")!);
      const state: GameState = raw[gameId].state;
      Object.values(state.nodes).forEach((node, index) => {
        node.color = index < 4 ? "RED" : index < 9 ? "ORANGE" : index === 9 ? "BLUE" : null;
        node.building = index < 8 ? "CITY" : node.color ? "SETTLEMENT" : null;
      });
      state.edges.forEach((edge) => { edge.color = null; });
      state.player_state[`P${state.colors.indexOf("RED")}_${keptCard}_IN_HAND`] = 1;
      state.action_records.push([["RED", "BUY_DEVELOPMENT_CARD", null], keptCard] as GameActionRecord);
      for (let turn = 0; turn < 5; turn++) {
        state.action_records.push([["RED", "END_TURN", null], null]);
      }
      localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));

      let next = localPostAction(gameId, ["RED", "OFFER_TRADE", [0, 0, 0, 2, 0, 0, 0, 0, 0, 1]]);
      while (next.current_color !== "BLUE") next = localPostAction(gameId);
      next = localPostAction(gameId);
      const [action] = next.action_records[next.action_records.length - 1];
      expect(action.slice(0, 2)).toEqual(["BLUE", "REJECT_TRADE"]);
    }
  );

  test.each([
    { botPoints: 7, turns: 1, hiddenCard: "KNIGHT", request: "ORE", expected: "ACCEPT_TRADE" },
    { botPoints: 7, turns: 2, hiddenCard: "KNIGHT", request: "ORE", expected: "REJECT_TRADE" },
    { botPoints: 7, turns: 2, hiddenCard: "VICTORY_POINT", request: "ORE", expected: "REJECT_TRADE" },
    { botPoints: 3, turns: 0, hiddenCard: "KNIGHT", request: "ORE", expected: "REJECT_TRADE" },
    { botPoints: 3, turns: 0, hiddenCard: "KNIGHT", request: "BRICK", expected: "ACCEPT_TRADE" },
  ] as const)(
    "hard bot considers public position (bot points=$botPoints, card age=$turns, asks=$request)",
    ({ botPoints, turns, hiddenCard, request, expected }) => {
      const gameId = localCreateGame({
        players: ["HUMAN", "CATANATRON"],
        mapTemplate: "BASE",
        vpsToWin: 10,
        discardLimit: 7,
        friendlyRobber: false,
      });
      advanceToPostRollHumanTurn(gameId);
      setHandsInLocalGame(gameId, {
        RED: turns && hiddenCard === "VICTORY_POINT" ? [0, 0, 0, 3, 2] : [2, 0, 0, 3, 0],
        BLUE: request === "ORE" ? [0, 0, 1, 0, 2] : [0, 2, 1, 0, 1],
      });
      const raw = JSON.parse(localStorage.getItem("catan_local_games_v1")!);
      const state: GameState = raw[gameId].state;
      const nodes = Object.values(state.nodes);
      nodes.forEach((node, index) => {
        node.color = index < 4 ? "RED" : index < (botPoints === 7 ? 8 : 6) ? "BLUE" : null;
        node.building = index < 3 || (index >= 4 && index < (botPoints === 7 ? 7 : 5))
          ? "CITY" : node.color ? "SETTLEMENT" : null;
      });
      state.edges.forEach((edge) => { edge.color = null; });
      if (turns) {
        const redKey = `P${state.colors.indexOf("RED")}`;
        state.player_state[`${redKey}_${hiddenCard}_IN_HAND`] = 2;
        for (let index = 0; index < 2; index++) {
          state.action_records.push(
            [["RED", "BUY_DEVELOPMENT_CARD", null], hiddenCard] as GameActionRecord
          );
        }
        for (let index = 0; index < turns; index++) {
          state.action_records.push([["RED", "END_TURN", null], null]);
        }
      }
      localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));
      const waiting = localPostAction(gameId, ["RED", "OFFER_TRADE", request === "ORE"
        ? [0, 0, 0, 1, 0, 0, 0, 0, 0, 1]
        : [0, 0, 0, 1, 0, 0, 1, 0, 0, 0]]);
      expect(waiting.current_prompt).toBe("DECIDE_TRADE");
      const next = localPostAction(gameId);
      expect(next.action_records[next.action_records.length - 1][0][1]).toBe(expected);
    }
  );

  test.each([
    { points: 9, route: 0, knights: 0, trade: "road", expected: "REJECT_TRADE" },
    { points: 8, route: 4, knights: 0, trade: "road", expected: "REJECT_TRADE" },
    { points: 8, route: 0, knights: 0, trade: "road", expected: "ACCEPT_TRADE" },
    { points: 8, route: 0, knights: 2, trade: "knight", expected: "REJECT_TRADE" },
    { points: 8, route: 0, knights: 1, trade: "knight", expected: "ACCEPT_TRADE" },
  ] as const)(
    "hard bot chooses $expected with $points points, $route connected roads and $knights knights ($trade)",
    ({ points, route, knights, trade, expected }) => {
      const gameId = localCreateGame({
        players: ["HUMAN", "CATANATRON"],
        mapTemplate: "BASE",
        vpsToWin: 10,
        discardLimit: 7,
        friendlyRobber: false,
      });
      advanceToPostRollHumanTurn(gameId);
      setHandsInLocalGame(gameId, trade === "road"
        ? { RED: [1, 0, 0, 2, 1], BLUE: [0, 1, 0, 0, 3] }
        : { RED: [0, 0, 1, 2, 0], BLUE: [0, 0, 0, 1, 4] });

      const raw = JSON.parse(localStorage.getItem("catan_local_games_v1")!);
      const state: GameState = raw[gameId].state;
      const redKey = `P${state.colors.indexOf("RED")}`;
      const redBuildings = Object.values(state.nodes).filter((node) => node.color !== "BLUE");
      for (const node of redBuildings) {
        node.color = null;
        node.building = null;
      }
      redBuildings.slice(0, 4).forEach((node) => {
        node.color = "RED";
        node.building = "CITY";
      });
      if (points === 9) {
        redBuildings[4].color = "RED";
        redBuildings[4].building = "SETTLEMENT";
      }

      state.player_state[`${redKey}_PLAYED_KNIGHT`] = knights;
      for (const edge of state.edges) edge.color = null;
      if (route > 0) {
        const findPath = (nodes: number[]): GameState["edges"] | undefined => {
          if (nodes.length === 6) return [];
          const tip = nodes[nodes.length - 1];
          for (const edge of state.edges) {
            if (!edge.id.includes(tip)) continue;
            const next = edge.id[0] === tip ? edge.id[1] : edge.id[0];
            if (nodes.includes(next) || state.nodes[next]?.color === "BLUE") continue;
            const rest = findPath([...nodes, next]);
            if (rest) return [edge, ...rest];
          }
        };
        const path = findPath([redBuildings[0].id]);
        expect(path).toHaveLength(5);
        path!.slice(0, route).forEach((edge) => { edge.color = "RED"; });
      }
      localStorage.setItem("catan_local_games_v1", JSON.stringify(raw));

      const waiting = localPostAction(gameId, ["RED", "OFFER_TRADE", trade === "road"
        ? [0, 0, 0, 2, 0, 0, 1, 0, 0, 0]
        : [0, 0, 0, 1, 0, 0, 0, 0, 0, 1]]);
      expect(waiting.player_state[`${redKey}_VICTORY_POINTS`]).toBe(points);
      expect(waiting.player_state[`${redKey}_LONGEST_ROAD_LENGTH`]).toBe(route);

      const next = localPostAction(gameId);
      expect(next.action_records[next.action_records.length - 1][0][1]).toBe(expected);
      expect(next.current_prompt).toBe(expected === "REJECT_TRADE" ? "PLAY_TURN" : "DECIDE_ACCEPTEES");
    }
  );

  test("completes 3-step domestic trade roundtrip against smart offline bot", () => {
    const gameId = localCreateGame({
      players: ["HUMAN", "CATANATRON", "CATANATRON"],
      mapTemplate: "BASE",
      vpsToWin: 10,
      discardLimit: 7,
      friendlyRobber: true,
    });

    let state = advanceToPostRollHumanTurn(gameId);
    expect(state.current_color).toBe("RED");
    expect(state.current_prompt).toBe("PLAY_TURN");

    // RED offers 1 Wheat and asks 1 Brick.
    // BLUE holds [1 Wood, 2 Brick, 1 Sheep, 0 Wheat, 0 Ore] -> gaining Wheat unlocks Settlement!
    // ORANGE holds [0, 0, 0, 0, 2] -> lacks Brick, can only REJECT_TRADE.
    state = setHandsInLocalGame(gameId, {
      RED: [1, 0, 1, 2, 0],
      BLUE: [1, 2, 1, 0, 0],
      ORANGE: [0, 0, 0, 0, 2],
    });

    // Reject overlapping resource offer
    expect(() =>
      localPostAction(gameId, [
        "RED",
        "OFFER_TRADE",
        [1, 0, 0, 0, 0, 1, 0, 0, 0, 0],
      ])
    ).toThrow();

    const responders = state.colors.filter((c) => c !== "RED");
    const redIdx = state.colors.indexOf("RED");
    const blueIdx = state.colors.indexOf("BLUE");

    // Valid offer
    state = localPostAction(gameId, [
      "RED",
      "OFFER_TRADE",
      [0, 0, 0, 1, 0, 0, 1, 0, 0, 0],
    ]);
    expect(state.is_resolving_trade).toBe(true);
    expect(state.current_prompt).toBe("DECIDE_TRADE");
    expect(state.current_color).toBe(responders[0]);

    // First responder bot evaluates (BLUE accepts, ORANGE lacks Brick and rejects)
    state = localPostAction(gameId);
    expect(state.current_prompt).toBe("DECIDE_TRADE");
    expect(state.current_color).toBe(responders[1]);

    // Second responder bot evaluates -> transitions to DECIDE_ACCEPTEES
    state = localPostAction(gameId);
    expect(state.current_prompt).toBe("DECIDE_ACCEPTEES");
    expect(state.current_color).toBe("RED");
    expect(state.acceptees?.[blueIdx]).toBe(true);
    expect(state.acceptees).toEqual(state.colors.map((c) => c === "BLUE"));

    // Human confirms trade with BLUE
    const confirmAction = state.current_playable_actions.find(
      (a) => a[1] === "CONFIRM_TRADE" && a[2][10] === "BLUE"
    );
    expect(confirmAction).toBeDefined();

    state = localPostAction(gameId, confirmAction);
    expect(state.is_resolving_trade).toBe(false);
    expect(state.current_prompt).toBe("PLAY_TURN");
    expect(state.player_state[`P${redIdx}_BRICK_IN_HAND`]).toBe(1);
    expect(state.player_state[`P${redIdx}_WHEAT_IN_HAND`]).toBe(1);
    expect(state.player_state[`P${blueIdx}_BRICK_IN_HAND`]).toBe(1);
    expect(state.player_state[`P${blueIdx}_WHEAT_IN_HAND`]).toBe(1);
  });

  test("smart offline bot rejects unfavorable giveaway offer and resumes PLAY_TURN", () => {
    const gameId = localCreateGame({
      players: ["HUMAN", "CATANATRON"],
      mapTemplate: "BASE",
      vpsToWin: 10,
      discardLimit: 7,
      friendlyRobber: true,
    });

    let state = advanceToPostRollHumanTurn(gameId);
    const blueIdx = state.colors.indexOf("BLUE");
    // Bot BLUE has [1,1,1,1,3] (City+Settlement ready), scam offer asks 1 Wheat + 2 Ore for 1 Wood!
    state = setHandsInLocalGame(gameId, {
      RED: [2, 0, 0, 0, 0],
      BLUE: [1, 1, 1, 1, 3],
    });

    state = localPostAction(gameId, [
      "RED",
      "OFFER_TRADE",
      [1, 0, 0, 0, 0, 0, 0, 0, 1, 2],
    ]);
    expect(state.current_prompt).toBe("DECIDE_TRADE");

    // Bot BLUE evaluates and rejects!
    state = localPostAction(gameId);
    expect(state.is_resolving_trade).toBe(false);
    expect(state.current_prompt).toBe("PLAY_TURN");
    expect(state.current_color).toBe("RED");
    expect(state.player_state[`P${blueIdx}_ORE_IN_HAND`]).toBe(3);
  });
});
