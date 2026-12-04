import React, { useMemo } from "react";
import classnames from "classnames";

import { SQRT3 } from "../utils/coordinates";
import type {
  Building as BuildingType,
  Color,
  GameAction,
  GameState,
  TileCoordinate,
} from "../utils/api.types";
import Tile from "./Tile";
import Node from "./Node";
import Edge, { toEdgeId, type EdgeId } from "./Edge";
import Robber from "./Robber";
import OceanBackdrop from "../components/OceanBackdrop";
import DiceRollOverlay, { type DiceRollOverlayProps } from "../components/DiceRollOverlay";

import "./Board.scss";

/**
 * Computes optimal hex size based on available canvas dimensions.
 */
function computeDefaultSize(divWidth: number, divHeight: number): number {
  const numLevels = 6.7; // 3 land rings + outer illustrated harbor ring (calibrated to Print 2 framing)
  const maxSizeThatRespectsHeight = (4 * divHeight) / (3 * numLevels + 1) / 2;
  const correspondingWidth = SQRT3 * maxSizeThatRespectsHeight;
  if (numLevels * correspondingWidth < divWidth) {
    return maxSizeThatRespectsHeight;
  }
  return divWidth / numLevels / SQRT3;
}

export type BoardLayoutMetrics = {
  canvasWidth: number;
  canvasHeight: number;
  topHudClearance: number;
  bottomConsoleClearance: number;
  size: number;
  center: [number, number];
};

export function computeBoardLayout(params: {
  width: number;
  height: number;
  containerWidth?: number;
  containerHeight?: number;
  hudClearance?: { top: number; bottom: number };
  isMobile: boolean;
}): BoardLayoutMetrics {
  const { width, height, containerWidth, containerHeight, hudClearance, isMobile } = params;
  const isCompactHeight = height <= 520;
  const hasMeasuredContainer =
    typeof containerWidth === "number" &&
    containerWidth > 0 &&
    typeof containerHeight === "number" &&
    containerHeight > 0;
  const fallbackCanvasWidth = Math.max(280, width);

  const topHudClearance =
    hudClearance?.top ?? (isCompactHeight ? 56 : isMobile ? 84 : 108);
  const bottomConsoleClearance =
    hudClearance?.bottom ?? (isCompactHeight ? 64 : isMobile ? 100 : 128);
  const verticalSafetyMargin = topHudClearance + bottomConsoleClearance;

  const canvasWidth = hasMeasuredContainer ? containerWidth : fallbackCanvasWidth;
  const canvasHeight = hasMeasuredContainer
    ? Math.max(200, containerHeight)
    : height;

  const availableCanvasWidth = Math.max(280, canvasWidth);
  const availableCanvasHeight = Math.max(
    isCompactHeight ? 220 : 300,
    canvasHeight - verticalSafetyMargin
  );
  const margin = isMobile ? 8 : 12;

  const size = computeDefaultSize(
    availableCanvasWidth - margin,
    availableCanvasHeight - margin
  );

  const verticalOffset = hudClearance ? 0 : isCompactHeight ? 4 : isMobile ? 8 : 22;
  const center: [number, number] = [
    canvasWidth / 2,
    topHudClearance + availableCanvasHeight / 2 + verticalOffset,
  ];

  return {
    canvasWidth,
    canvasHeight,
    topHudClearance,
    bottomConsoleClearance,
    size,
    center,
  };
}

/**
 * Checks whether the board-anchored dice box (center[0] + size * 10.5) stays
 * cleanly inside the visible viewport under the current pan/zoom transform.
 * When clipped (narrow window, high DPI, mobile, or zoomed-in), callers fall back
 * to the fixed viewport DiceRollOverlay so rolls are never cut off.
 */
export function isAnchoredDiceVisible(
  metrics: BoardLayoutMetrics,
  transform: { scale: number; positionX: number; positionY: number } = {
    scale: 1,
    positionX: 0,
    positionY: 0,
  }
): boolean {
  if (!metrics.size || !metrics.canvasWidth || !metrics.canvasHeight) {
    return false;
  }
  const anchoredX = metrics.center[0] + metrics.size * 10.5;
  const anchoredY = metrics.center[1] + metrics.size * 0.3;
  const screenX = transform.positionX + anchoredX * transform.scale;
  const screenY = transform.positionY + anchoredY * transform.scale;
  const effectiveScale = Math.max(0.48, metrics.size / 70) * transform.scale;
  const halfW = 92 * effectiveScale;
  const halfH = 74 * effectiveScale;

  return (
    screenX - halfW >= 8 &&
    screenX + halfW <= metrics.canvasWidth - 8 &&
    screenY - halfH >= metrics.topHudClearance &&
    screenY + halfH <= metrics.canvasHeight - metrics.bottomConsoleClearance
  );
}

function getLastRolledSum(gameState: GameState): number | null {
  const records = gameState.action_records || [];
  for (let i = records.length - 1; i >= 0; i--) {
    const [action, result] = records[i];
    if (action[1] === "ROLL" && Array.isArray(result) && result.length === 2) {
      return Number(result[0]) + Number(result[1]);
    }
    if (action[1] === "END_TURN") {
      break;
    }
  }
  return null;
}

type BoardProps = {
  isRollingDice?: boolean;
  width: number;
  height: number;
  containerWidth?: number;
  containerHeight?: number;
  hudClearance?: { top: number; bottom: number };
  buildOnNodeClick: (
    id: number,
    action?: GameAction
  ) => React.MouseEventHandler<HTMLDivElement>;
  buildOnEdgeClick: (
    id: [number, number],
    action?: GameAction
  ) => React.MouseEventHandler<HTMLDivElement>;
  handleTileClick: (coordinate: TileCoordinate) => void;
  nodeActions?: Record<number, GameAction>;
  edgeActions?: Record<EdgeId, GameAction>;
  replayMode: boolean;
  gameState: GameState;
  isMobile: boolean;
  show: boolean;
  isMovingRobber: boolean;
  robberCoordinates?: Set<string>;
  recentNodeId?: number | null;
  recentEdgeId?: string | null;
  pendingNodeId?: number | null;
  pendingEdgeId?: string | null;
  pendingColor?: Color | null;
  pendingBuilding?: BuildingType | null;
  diceStage?: Omit<DiceRollOverlayProps, "center" | "size"> | null;
  pendingRobberCoordinate?: TileCoordinate | null;
};

export default function Board({
  isRollingDice = false,
  width,
  height,
  containerWidth,
  containerHeight,
  hudClearance,
  buildOnNodeClick,
  buildOnEdgeClick,
  handleTileClick,
  nodeActions,
  edgeActions,
  replayMode,
  gameState,
  isMobile,
  show,
  isMovingRobber,
  robberCoordinates,
  recentNodeId = null,
  recentEdgeId = null,
  pendingNodeId = null,
  pendingEdgeId = null,
  pendingColor = null,
  pendingBuilding = null,
  diceStage = null,
  pendingRobberCoordinate = null,
}: BoardProps) {
  const { canvasWidth, canvasHeight, size, center } = computeBoardLayout({
    width,
    height,
    containerWidth,
    containerHeight,
    hudClearance,
    isMobile,
  });

  const lastRolledSum = useMemo(() => getLastRolledSum(gameState), [gameState]);
  const robberCoordKey = `${gameState.robber_coordinate}`;

  if (!size) {
    return null;
  }

  const tiles = gameState.tiles.map(({ coordinate, tile }) => {
    const coordKey = `${coordinate}`;
    const hasRobber = coordKey === robberCoordKey;
    const isProducing =
      tile.type === "RESOURCE_TILE" &&
      !isRollingDice && lastRolledSum !== null &&
      tile.number === lastRolledSum;

    return (
      <Tile
        key={coordKey}
        center={center}
        coordinate={coordinate}
        tile={tile}
        size={size}
        flashing={!!robberCoordinates?.has(coordKey)}
        isProducing={isProducing}
        hasRobber={hasRobber}
        onClick={
          !isMovingRobber || robberCoordinates?.has(coordKey)
            ? () => handleTileClick(coordinate)
            : undefined
        }
      />
    );
  });

  const nodes = Object.values(gameState.nodes).map(
    ({ color, building, direction, tile_coordinate, id }) => (
      <Node
        key={id}
        center={center}
        size={size}
        coordinate={tile_coordinate}
        direction={direction}
        building={building}
        color={color}
        flashing={!replayMode && !!nodeActions && id in nodeActions}
        isRecent={recentNodeId === id}
        isPending={pendingNodeId === id}
        pendingColor={pendingColor}
        pendingBuilding={pendingBuilding}
        onClick={buildOnNodeClick(
          id,
          nodeActions ? nodeActions[id] : undefined
        )}
      />
    )
  );

  const edges = Object.values(gameState.edges).map(
    ({ color, direction, tile_coordinate, id }) => {
      const action =
        edgeActions?.[toEdgeId(id)] ??
        edgeActions?.[`${id[1]},${id[0]}` as EdgeId];
      const normalizedEdgeId = `${Math.min(id[0], id[1])},${Math.max(
        id[0],
        id[1]
      )}`;
      return (
        <Edge
          id={`${id[0]},${id[1]}`}
          key={`${id}`}
          center={center}
          size={size}
          coordinate={tile_coordinate}
          direction={direction}
          color={color}
          flashing={!!action}
          isRecent={recentEdgeId === normalizedEdgeId}
          isPending={pendingEdgeId === normalizedEdgeId}
          pendingColor={pendingColor}
          onClick={buildOnEdgeClick(id, action)}
        />
      );
    }
  );

  return (
    <div
      className={classnames("board", { show })}
      style={{
        width: canvasWidth,
        height: canvasHeight,
      }}
    >
      {/* Tabletop scene rendered inside Board so Zoom In / Zoom Out scales both the wooden table and the board together */}
      <OceanBackdrop center={center} size={size} />

      <div
        className="board__seascape-underlay"
        style={{
          left: center[0],
          top: center[1],
          width: 0,
          height: 0,
        }}
        aria-hidden="true"
      />
      {tiles}
      {edges}
      {nodes}
      <Robber
        center={center}
        size={size}
        coordinate={pendingRobberCoordinate ?? gameState.robber_coordinate}
        isPending={Boolean(pendingRobberCoordinate)}
      />
      {diceStage && (
        <DiceRollOverlay
          {...diceStage}
          center={center}
          size={size}
        />
      )}
    </div>
  );
}
