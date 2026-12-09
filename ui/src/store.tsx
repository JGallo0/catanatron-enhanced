import React, { createContext, useReducer } from "react";
import ACTIONS from "./actions";
import { type Color, type GameState } from "./utils/api.types";

export type CatanState = {
  gameState: GameState | null; // TODO
  /** Whose eyes to see the table through. null watches as a spectator, with
   * every hand face up. */
  perspective: Color | null;
  freeRoadsAvailable: number;
  isBuildingRoad: boolean;
  isBuildingSettlement: boolean;
  isBuildingCity: boolean;
  isLeftDrawerOpen: boolean;
  isRightDrawerOpen: boolean;
  isPlayingMonopoly: boolean;
  isPlayingYearOfPlenty: boolean;
  isPlanningRoadBuilding: boolean;
  isRoadBuilding: boolean;
  isMovingRobber: boolean;
};
type ReducerAction = {
  type: keyof typeof ACTIONS;
  data?: any; // TODO find exact types
};

const initialState: CatanState = {
  gameState: null,
  perspective: null,
  // UI
  isBuildingRoad: false,
  isBuildingSettlement: false,
  isBuildingCity: false,
  isLeftDrawerOpen: false,
  isRightDrawerOpen: false,
  isPlayingMonopoly: false,
  isPlayingYearOfPlenty: false,
  isPlanningRoadBuilding: false,
  isRoadBuilding: false,
  freeRoadsAvailable: 0,
  isMovingRobber: false,
} as const;

const store = createContext<{
  state: CatanState;
  dispatch: React.ActionDispatch<[action: ReducerAction]>;
}>({ state: initialState, dispatch: () => {} });
const { Provider } = store;

const StateProvider = ({ children }: { children: React.ReactNode }) => {
  const [state, dispatch] = useReducer(
    (state: CatanState, action: ReducerAction) => {
      switch (action.type) {
        case ACTIONS.SET_PERSPECTIVE:
          return { ...state, perspective: action.data };
        case ACTIONS.SET_LEFT_DRAWER_OPENED:
          return { ...state, isLeftDrawerOpen: action.data };
        case ACTIONS.SET_RIGHT_DRAWER_OPENED:
          return { ...state, isRightDrawerOpen: action.data };
        case ACTIONS.SET_GAME_STATE: {
          const nextState = action.data as GameState | null;
          const prevState = state.gameState;
          const isSameStatePoll =
            Boolean(prevState && nextState) &&
            prevState!.state_index === nextState!.state_index &&
            prevState!.current_color === nextState!.current_color &&
            prevState!.current_prompt === nextState!.current_prompt &&
            Boolean(prevState!.is_road_building) ===
              Boolean(nextState!.is_road_building);
          const serverRoadBuilding = Boolean(nextState?.is_road_building);
          const serverFreeRoads = serverRoadBuilding
            ? Number(nextState?.free_roads_available ?? 1)
            : 0;
          if (isSameStatePoll) {
            return {
              ...state,
              gameState: nextState,
              isRoadBuilding: serverRoadBuilding,
              freeRoadsAvailable: serverFreeRoads,
            };
          }
          return {
            ...state,
            gameState: nextState,
            isBuildingRoad: false,
            isBuildingSettlement: false,
            isBuildingCity: false,
            isPlanningRoadBuilding: false,
            isRoadBuilding: serverRoadBuilding,
            freeRoadsAvailable: serverFreeRoads,
            isPlayingMonopoly: false,
            isPlayingYearOfPlenty: false,
            isMovingRobber: false,
          };
        }
        case ACTIONS.TOGGLE_BUILDING_ROAD:
          return {
            ...state,
            isBuildingRoad: !state.isBuildingRoad,
            isBuildingSettlement: false,
            isBuildingCity: false,
          };
        case ACTIONS.SET_IS_BUILDING_SETTLEMENT:
          return {
            ...state,
            isBuildingRoad: false,
            isBuildingSettlement: !state.isBuildingSettlement,
            isBuildingCity: false,
          };
        case ACTIONS.SET_IS_BUILDING_CITY:
          return {
            ...state,
            isBuildingRoad: false,
            isBuildingSettlement: false,
            isBuildingCity: !state.isBuildingCity,
          };
        case ACTIONS.SET_IS_PLAYING_MONOPOLY:
          return { ...state, isPlayingMonopoly: true };
        case ACTIONS.CANCEL_MONOPOLY:
          return { ...state, isPlayingMonopoly: false };
        case ACTIONS.SET_IS_PLAYING_YEAR_OF_PLENTY:
          return { ...state, isPlayingYearOfPlenty: true };
        case ACTIONS.CANCEL_YEAR_OF_PLENTY:
          return { ...state, isPlayingYearOfPlenty: false };
        case ACTIONS.PLAY_ROAD_BUILDING:
          return {
            ...state,
            isBuildingRoad: false,
            isBuildingSettlement: false,
            isBuildingCity: false,
            isPlayingMonopoly: false,
            isPlayingYearOfPlenty: false,
            isPlanningRoadBuilding: true,
          };
        case ACTIONS.CANCEL_ROAD_BUILDING:
          return {
            ...state,
            isPlanningRoadBuilding: false,
          };
        case ACTIONS.SET_IS_MOVING_ROBBER:
          return { ...state, isMovingRobber: true };
        default:
          throw new Error("Unknown Reducer Action: " + action.type);
      }
    },
    initialState
  );

  return <Provider value={{ state, dispatch }}>{children}</Provider>;
};

export { store, StateProvider };
