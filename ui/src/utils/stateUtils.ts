import type { Color, GameState } from "./api.types";

/**
 * Check if it's the local human player's turn.
 * If seated in a specific multiplayer perspective, checks that current_color matches their seat.
 */
export function isPlayersTurn(
  gameState: GameState,
  perspective?: Color | null
): boolean {
  if (gameState.bot_colors.includes(gameState.current_color)) {
    return false;
  }
  const isNativeBot =
    Boolean(
      perspective &&
      gameState.bot_colors.includes(perspective) &&
      !gameState.taken_over_colors?.includes(perspective) &&
      !gameState.seat_takeover?.[perspective]?.taken_over
    );
  if (perspective && !isNativeBot) {
    return gameState.current_color === perspective;
  }
  return true;
}

export function playerKey(gameState: GameState, color: Color): string {
  return `P${gameState.colors.indexOf(color)}`;
}

const RESOURCE_CARDS = ["WOOD", "BRICK", "SHEEP", "WHEAT", "ORE"] as const;
const DEV_CARDS = [
  "KNIGHT",
  "VICTORY_POINT",
  "MONOPOLY",
  "YEAR_OF_PLENTY",
  "ROAD_BUILDING",
] as const;

export function countPlayerResources(gameState: GameState, color: Color): number {
  const key = playerKey(gameState, color);
  const ps = gameState.player_state;
  const total = ps[`${key}_NUM_RESOURCES_IN_HAND`];
  if (typeof total === "number") return total;
  const counts = RESOURCE_CARDS.map((r) => ps[`${key}_${r}_IN_HAND`]);
  if (counts.some((n) => typeof n === "number")) {
    return counts.reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  }
  return 0;
}

export function countPlayerDevCards(gameState: GameState, color: Color): number {
  const key = playerKey(gameState, color);
  const ps = gameState.player_state;
  const total = ps[`${key}_NUM_DEVELOPMENT_CARDS_IN_HAND`];
  if (typeof total === "number") return total;
  const counts = DEV_CARDS.map((card) => ps[`${key}_${card}_IN_HAND`]);
  if (counts.some((n) => typeof n === "number")) {
    return counts.reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
  }
  return 0;
}

export function getPlayerRoadLength(gameState: GameState, color: Color): number {
  const key = playerKey(gameState, color);
  const fromState = gameState.player_state[`${key}_LONGEST_ROAD_LENGTH`];
  if (typeof fromState === "number") return fromState;
  const computed = gameState.longest_roads_by_player?.[color];
  return typeof computed === "number" ? computed : 0;
}

export function getHumanColor(
  gameState: GameState,
  perspective?: Color | null
): Color {
  if (perspective && !gameState.bot_colors.includes(perspective)) {
    return perspective;
  }
  if (
    gameState.current_color &&
    !gameState.bot_colors.includes(gameState.current_color)
  ) {
    return gameState.current_color;
  }
  return gameState.colors.find(
    (color) => !gameState.bot_colors.includes(color)
  ) as Color;
}
