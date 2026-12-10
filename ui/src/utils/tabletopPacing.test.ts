import { afterEach, describe, expect, test } from "vitest";
import {
  AWARD_CONQUEST_DURATION_MS,
  DISCARD_FX_DURATION_MS,
  INTRO_SPLASH_MS,
  ROBBER_NOTICE_DURATION_MS,
  TURN_TRANSITION_MS,
  VP_FX_DURATION_MS,
  YIELD_FX_DURATION_MS,
  buildActionSpotlightMeta,
  cycleGameSpeed,
  electBotCoordinator,
  extractBatchTransitionFX,
  extractTransitionVisuals,
  findLatestRollRecord,
  getActionDelayMs,
  getBotThinkDelayMs,
  getDiceOverlayDurationMs,
  getMultiplayerPollIntervalMs,
  getRollSpinDurationMs,
  getSavedGameSpeed,
  saveGameSpeed,
} from "./tabletopPacing";
import { makeGameState } from "../test/fixtures";

afterEach(() => {
  localStorage.clear();
});

describe("tabletopPacing", () => {
  test("persists normal (4x slower default), fast (Rápida), and turbo speeds and extended 10s intro, 3s turn banner, and 2x timings", () => {
    expect(INTRO_SPLASH_MS).toBe(10000);
    expect(TURN_TRANSITION_MS).toBe(3000);
    expect(getSavedGameSpeed()).toBe("normal");
    expect(getActionDelayMs([["RED", "ROLL", null], [3, 5]], "normal")).toBe(14400);
    expect(getRollSpinDurationMs("normal")).toBe(3300);
    expect(getDiceOverlayDurationMs("normal")).toBe(8400);
    expect(getActionDelayMs([["RED", "BUILD_SETTLEMENT", 4], null], "normal")).toBe(9600);
    expect(getActionDelayMs([["RED", "END_TURN", null], null], "normal")).toBe(5200);
    expect(getActionDelayMs([["RED", "DISCARD_RESOURCE", "WOOD"], "WOOD"], "normal")).toBe(3200);

    saveGameSpeed("fast");
    expect(getSavedGameSpeed()).toBe("fast");
    expect(getActionDelayMs([["RED", "ROLL", null], [3, 5]], "fast")).toBe(3600);
    expect(getRollSpinDurationMs("fast")).toBe(1700);
    expect(getDiceOverlayDurationMs("fast")).toBe(4800);
    expect(getActionDelayMs([["RED", "BUILD_SETTLEMENT", 4], null], "fast")).toBe(2400);

    saveGameSpeed("turbo");
    expect(getSavedGameSpeed()).toBe("turbo");
    expect(getActionDelayMs([["RED", "ROLL", null], [3, 5]], "turbo")).toBe(1800);
    expect(getRollSpinDurationMs("turbo")).toBe(840);
    expect(getDiceOverlayDurationMs("turbo")).toBe(2500);
    expect(getActionDelayMs([["RED", "BUILD_SETTLEMENT", 4], null], "turbo")).toBe(1200);

    expect(cycleGameSpeed("normal")).toBe("fast");
    expect(cycleGameSpeed("fast")).toBe("turbo");
    expect(cycleGameSpeed("turbo")).toBe("slow");
    expect(cycleGameSpeed("slow")).toBe("normal");
    saveGameSpeed("slow");
    expect(getSavedGameSpeed()).toBe("slow");
    expect(getActionDelayMs([["RED", "BUILD_SETTLEMENT", 4], null], "slow")).toBeGreaterThan(getActionDelayMs([["RED", "BUILD_SETTLEMENT", 4], null], "normal"));

    expect(
      getActionDelayMs([["RED", "OFFER_TRADE", [1,0,0,0,0,0,1,0,0,0]], null], "normal", {
        requiresLocalHumanPrompt: true,
      })
    ).toBeLessThanOrEqual(500);
  });

  test("extracts canonical recent node, edge, dev card and roll metadata", () => {
    expect(
      extractTransitionVisuals([["BLUE", "BUILD_ROAD", [9, 3]], null])
    ).toMatchObject({
      recentNodeId: null,
      recentEdgeId: "3,9",
      boughtDevColor: null,
    });
    expect(
      extractTransitionVisuals([["RED", "BUILD_CITY", 14], null])
    ).toMatchObject({
      recentNodeId: 14,
      recentEdgeId: null,
    });
    expect(
      extractTransitionVisuals([["ORANGE", "BUY_DEVELOPMENT_CARD", null], "KNIGHT"])
    ).toMatchObject({
      boughtDevColor: "ORANGE",
    });
    expect(
      extractTransitionVisuals([["RED", "ROLL", null], [2, 6]])
    ).toMatchObject({
      rollDice: [2, 6],
      rollColor: "RED",
    });
  });

  test("elects only first active non-bot human seat as multiplayer bot coordinator", () => {
    const mpState = makeGameState({
      room_code: "ROOM42",
      colors: ["RED", "BLUE", "ORANGE"],
      bot_colors: ["RED"],
    });
    expect(electBotCoordinator(mpState, "BLUE")).toBe(true);
    expect(electBotCoordinator(mpState, "ORANGE")).toBe(false);
    expect(electBotCoordinator(mpState, null)).toBe(false);

    const soloState = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: ["RED"],
    });
    expect(electBotCoordinator(soloState, "BLUE")).toBe(true);
    expect(electBotCoordinator(soloState, null)).toBe(true);
  });

  test("extracts discards, public non-robbed roll yields, VP deltas, robber event, and turn handoff", () => {
    const prev = makeGameState({
      state_index: 10,
      current_color: "RED",
      current_prompt: "PLAY_TURN",
      robber_coordinate: [2, -2, 0],
      seat_names: { RED: "Jaó", BLUE: "João" },
      action_records: [],
      player_state: {
        ...makeGameState().player_state,
        P0_ACTUAL_VICTORY_POINTS: 2,
        P1_ACTUAL_VICTORY_POINTS: 2,
      },
    });
    const next = makeGameState({
      state_index: 14,
      current_color: "BLUE",
      current_prompt: "PLAY_TURN",
      robber_coordinate: [2, -2, 0],
      seat_names: { RED: "Jaó", BLUE: "João" },
      action_records: [
        [["RED", "ROLL", null], [5, 6]],
        [["RED", "DISCARD_RESOURCE", "BRICK"], "BRICK"],
        [["RED", "DISCARD_RESOURCE", "WOOD"], "WOOD"],
        [["RED", "END_TURN", null], null],
      ] as any,
      player_state: {
        ...makeGameState().player_state,
        P0_ACTUAL_VICTORY_POINTS: 3,
        P1_ACTUAL_VICTORY_POINTS: 2,
      },
    });

    const fx = extractBatchTransitionFX(prev, next, "BLUE");
    expect(fx.discards).toEqual([
      { color: "RED", resource: "BRICK" },
      { color: "RED", resource: "WOOD" },
    ]);
    expect(fx.yields).toEqual([
      { color: "RED", resource: "WHEAT", amount: 1 },
    ]);
    expect(fx.vpDeltas).toEqual([{ color: "RED", delta: 1 }]);
    expect(fx.turnHandoff).toEqual({
      color: "BLUE",
      name: "João",
      isLocal: true,
    });

    const robberNext = makeGameState({
      state_index: 15,
      current_color: "RED",
      current_prompt: "PLAY_TURN",
      seat_names: { RED: "Creitu", BLUE: "João" },
      action_records: [
        ...next.action_records,
        [["RED", "MOVE_ROBBER", [[0, 0, 0], "WHITE"]], null],
      ] as any,
    });
    const robFx = extractBatchTransitionFX(next, robberNext, "BLUE");
    expect(robFx.robberEvent?.tone).toBe("safe");
    expect(robFx.robberEvent?.message).toMatch(/Você não foi roubado!/i);

    // Longest Road & Largest Army award events
    const awardState = makeGameState({
      state_index: 16,
      current_color: "BLUE",
      seat_names: { RED: "Creitu", BLUE: "João" },
      player_state: {
        ...robberNext.player_state,
        P1_HAS_ROAD: true,
        P1_LONGEST_ROAD_LENGTH: 6,
        P0_HAS_ARMY: true,
        P0_PLAYED_KNIGHT: 3,
      },
    });
    const initialAwardFx = extractBatchTransitionFX(null, awardState, "BLUE");
    expect(initialAwardFx.awardEvents).toEqual([]);
    expect(AWARD_CONQUEST_DURATION_MS).toBe(5300);

    const awardFx = extractBatchTransitionFX(robberNext, awardState, "BLUE");
    expect(awardFx.awardEvents).toEqual([
      {
        type: "ARMY",
        color: "RED",
        playerName: "Creitu",
        previousHolderName: null,
        metricCount: 3,
      },
      {
        type: "ROAD",
        color: "BLUE",
        playerName: "João",
        previousHolderName: null,
        metricCount: 6,
      },
    ]);
  });

  test("extracts stolenEvent for victim after Knight and infers redacted resource after 7 roll", () => {
    const preKnight = makeGameState({
      state_index: 20,
      current_color: "RED",
      seat_names: { RED: "Creitu", BLUE: "João" },
      player_state: {
        P1_ORE_IN_HAND: 2,
      },
      action_records: [[["RED", "PLAY_KNIGHT_CARD", null], null]],
    });
    const afterKnightRob = makeGameState({
      state_index: 21,
      current_color: "RED",
      seat_names: { RED: "Creitu", BLUE: "João" },
      player_state: {
        P1_ORE_IN_HAND: 1,
      },
      action_records: [
        ...preKnight.action_records,
        [["RED", "MOVE_ROBBER", [[0, 0, 0], "BLUE"]], "ORE"],
      ] as any,
    });

    const knightFx = extractBatchTransitionFX(preKnight, afterKnightRob, "BLUE");
    expect(knightFx.stolenEvent).toEqual({
      attackerColor: "RED",
      attackerName: "Creitu",
      victimColor: "BLUE",
      resource: "ORE",
      source: "KNIGHT",
    });

    const preSevenDiscard = makeGameState({
      state_index: 22,
      current_color: "RED",
      seat_names: { RED: "Creitu", BLUE: "João" },
      player_state: {
        P1_WHEAT_IN_HAND: 2,
        P1_WOOD_IN_HAND: 1,
      },
      action_records: [
        ...afterKnightRob.action_records,
        [["RED", "ROLL", null], [3, 4]],
      ] as any,
    });
    const afterRedactedRob = makeGameState({
      state_index: 24,
      current_color: "RED",
      seat_names: { RED: "Creitu", BLUE: "João" },
      player_state: {
        P1_WHEAT_IN_HAND: 0,
        P1_WOOD_IN_HAND: 1,
      },
      action_records: [
        ...preSevenDiscard.action_records,
        [["BLUE", "DISCARD_RESOURCE", "WHEAT"], "WHEAT"],
        [["RED", "MOVE_ROBBER", [[0, 0, 0], "BLUE"]], null],
      ] as any,
    });

    const sevenFx = extractBatchTransitionFX(
      preSevenDiscard,
      afterRedactedRob,
      "BLUE"
    );
    expect(sevenFx.stolenEvent).toEqual({
      attackerColor: "RED",
      attackerName: "Creitu",
      victimColor: "BLUE",
      resource: "WHEAT",
      source: "SEVEN",
    });
  });

  test("findLatestRollRecord detects ROLL even when followed by other actions in the same poll batch", () => {
    const batch = [
      [["RED", "ROLL", null], [3, 5]],
      [["RED", "BUILD_ROAD", [1, 2]], null],
      [["RED", "END_TURN", null], null],
    ] as any;
    expect(findLatestRollRecord(batch)).toEqual([["RED", "ROLL", null], [3, 5]]);
    expect(findLatestRollRecord([[["RED", "END_TURN", null], null]] as any)).toBeNull();
    expect(findLatestRollRecord([])).toBeNull();
  });

  test("keeps bot trade responses snappy and adapts multiplayer poll intervals", () => {
    const tradeTuple: [number, number, number, number, number, number, number, number, number, number] = [
      1, 0, 0, 0, 0, 0, 1, 0, 0, 0,
    ];
    expect(
      getActionDelayMs([["RED", "REJECT_TRADE", [...tradeTuple, 0]], null], "normal")
    ).toBeLessThanOrEqual(650);
    expect(
      getActionDelayMs([["RED", "ACCEPT_TRADE", [...tradeTuple, 0]], null], "slow")
    ).toBeLessThanOrEqual(650);
    expect(
      getActionDelayMs([["RED", "OFFER_TRADE", tradeTuple], null], "slow", {
        isTradeResolution: true,
      })
    ).toBeLessThanOrEqual(550);
    expect(getBotThinkDelayMs(12, "slow", { isTradeDecision: true })).toBe(0);
    expect(getBotThinkDelayMs(12, "slow")).toBeGreaterThan(0);

    const peerHumanTurn = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: [],
      current_color: "RED",
      current_prompt: "PLAY_TURN",
    });
    expect(getMultiplayerPollIntervalMs(peerHumanTurn, "BLUE", false)).toBe(900);
    expect(getMultiplayerPollIntervalMs(peerHumanTurn, "BLUE", true)).toBe(4000);

    const tradeResolving = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: ["RED"],
      current_color: "RED",
      current_prompt: "DECIDE_TRADE",
      is_resolving_trade: true,
    });
    expect(getMultiplayerPollIntervalMs(tradeResolving, "BLUE", false)).toBe(900);

    const botTurn = makeGameState({
      colors: ["RED", "BLUE"],
      bot_colors: ["RED"],
      current_color: "RED",
      current_prompt: "PLAY_TURN",
    });
    expect(getMultiplayerPollIntervalMs(botTurn, "BLUE", false)).toBe(1100);
  });

  test("builds structured scannable spotlights for dev cards, builds, and suppresses redundant END_TURN/MOVE_ROBBER", () => {
    const gs = makeGameState({
      seat_names: { RED: "Creitu", BLUE: "João" },
    });

    const devBuy = buildActionSpotlightMeta(
      gs,
      [["RED", "BUY_DEVELOPMENT_CARD", null], "KNIGHT"] as any,
      "pt"
    );
    expect(devBuy).toMatchObject({
      category: "dev-buy",
      badge: "CARTA DEV",
      icon: "📜",
      highPriority: true,
    });
    expect(devBuy!.durationMs).toBeGreaterThanOrEqual(5500);

    const mono = buildActionSpotlightMeta(
      gs,
      [["RED", "PLAY_MONOPOLY", "ORE"], null] as any,
      "pt"
    );
    expect(mono).toMatchObject({
      category: "dev-play",
      badge: "MONOPÓLIO",
      icon: "💎",
      highPriority: true,
      cardReveal: { card: "MONOPOLY", resource: "ORE" },
    });
    expect(mono!.durationMs).toBeGreaterThanOrEqual(6000);
    expect(buildActionSpotlightMeta(gs, [["RED", "PLAY_ROAD_BUILDING", null], null], "pt"))
      .toMatchObject({ badge: "CONSTRUÇÃO DE ESTRADAS", cardReveal: { card: "ROAD_BUILDING" } });

    const yop = buildActionSpotlightMeta(
      gs,
      [["RED", "PLAY_YEAR_OF_PLENTY", ["WOOD", "WHEAT"]], null] as any,
      "pt"
    );
    expect(yop).toMatchObject({
      category: "dev-play",
      badge: "ANO DA FARTURA",
      icon: "🌾",
      detail: "+1 Madeira  •  +1 Trigo",
    });

    // Redundant events return null so they never overwrite active high-impact alerts
    expect(
      buildActionSpotlightMeta(gs, [["RED", "END_TURN", null], null] as any, "pt")
    ).toBeNull();
    expect(
      buildActionSpotlightMeta(
        gs,
        [["RED", "MOVE_ROBBER", [[0, 0, 0], "BLUE"]], null] as any,
        "pt"
      )
    ).toBeNull();
    expect(
      buildActionSpotlightMeta(
        gs,
        [["RED", "DISCARD_RESOURCE", "WOOD"], "WOOD"] as any,
        "pt"
      )
    ).toBeNull();

    // Extended readable durations for per-player resource gains, discards, VP and robber banner
    expect(YIELD_FX_DURATION_MS).toBeGreaterThanOrEqual(4500);
    expect(DISCARD_FX_DURATION_MS).toBeGreaterThanOrEqual(4500);
    expect(VP_FX_DURATION_MS).toBeGreaterThanOrEqual(4200);
    expect(ROBBER_NOTICE_DURATION_MS).toBeGreaterThanOrEqual(7000);
  });
});
