import { useEffect, useContext, useState } from "react";
import { useParams } from "react-router-dom";
import { GridLoader } from "react-spinners";

import ZoomableBoard from "./ZoomableBoard";

import "./ReplayScreen.scss";
import LeftDrawer from "../components/LeftDrawer";
import RightDrawer from "../components/RightDrawer";
import { store } from "../store";
import ACTIONS from "../actions";
import { getState } from "../utils/apiClient";
import AnalysisBox from "../components/AnalysisBox";
import { Divider } from "@mui/material";
import ReplayBox from "../components/ReplayBox";
import LanguageToggle from "../components/LanguageToggle";

function replayError(error: unknown): string {
  const description = (error as { response?: { data?: { description?: unknown } } })
    ?.response?.data?.description;
  return typeof description === "string" && description
    ? description
    : "Não foi possível carregar esta partida.";
}

function ReplayForGame({ gameId }: { gameId: string }) {
  const { state, dispatch } = useContext(store);
  const [latestStateIndex, setLatestStateIndex] = useState<number>(0);
  const [stateIndex, setStateIndex] = useState<number>(0);
  const [hasLoadedState, setHasLoadedState] = useState(false);
  const [error, setError] = useState("");

  const handlePrevState = () => setStateIndex((prev) => Math.max(prev - 1, 0));
  const handleNextState = () => setStateIndex((prev) => Math.min(prev + 1, latestStateIndex));

  useEffect(() => {
    let cancelled = false;
    getState(gameId, "latest")
      .then((latestState) => {
        if (!cancelled) setLatestStateIndex(latestState.state_index);
      })
      .catch((loadError) => {
        if (!cancelled) setError(replayError(loadError));
      });
    return () => { cancelled = true; };
  }, [gameId]);

  useEffect(() => {
    let cancelled = false;
    getState(gameId, stateIndex)
      .then((gameState) => {
        if (cancelled) return;
        dispatch({ type: ACTIONS.SET_GAME_STATE, data: gameState });
        setHasLoadedState(true);
      })
      .catch((loadError) => {
        if (!cancelled) setError(replayError(loadError));
      });
    return () => { cancelled = true; };
  }, [gameId, stateIndex, dispatch]);

  if (error) {
    return <main className="catan-replay-screen"><p role="alert">{error}</p></main>;
  }

  if (!hasLoadedState || !state.gameState) {
    return (
      <main className="catan-replay-screen">
        <GridLoader
          className="loader"
          color="#000000"
          size={100}
        />
      </main>
    );
  }

  return (
    <main className="catan-replay-screen">
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "6px 16px 0",
          gap: 12,
        }}
      >
        <h1 className="logo" style={{ margin: 0 }}>
          {state.gameState.edition === "republica" ? "Mesa da República" : "Rule the Isle"}
        </h1>
        <LanguageToggle compact />
      </div>
      <ZoomableBoard replayMode={true} />
      <LeftDrawer />
      <RightDrawer>
        <AnalysisBox stateIndex={stateIndex}/>
        <Divider />
        <ReplayBox
          stateIndex={stateIndex}
          latestStateIndex={latestStateIndex}
          onNextMove={handleNextState}
          onPrevMove={handlePrevState}
          onSeekMove={(index) => setStateIndex(index)}
        />
      </RightDrawer>
    </main>
  );
}

export default function ReplayScreen() {
  const { gameId } = useParams();
  return gameId ? <ReplayForGame key={gameId} gameId={gameId} /> : null;
}
