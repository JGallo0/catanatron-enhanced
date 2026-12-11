import { Suspense, lazy } from "react";
import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import { SnackbarProvider } from "notistack";
import { createTheme, ThemeProvider } from "@mui/material/styles";
import { blue, green } from "@mui/material/colors";
import Fade from "@mui/material/Fade";

import HomePage from "./pages/HomePage";
import { StateProvider } from "./store";
import { I18nProvider, useLanguage } from "./i18n";

import "./App.scss";

const GameScreen = lazy(() => import("./pages/GameScreen"));
const RoomLobbyPage = lazy(() => import("./pages/RoomLobbyPage"));
const ReplayScreen = lazy(() => import("./pages/ReplayScreen"));

const RouteFallback = () => {
  const { t } = useLanguage();
  return (
    <div className="route-loading-fallback" role="status" aria-live="polite">
      {t("Carregando ilha...", "Loading island...")}
    </div>
  );
};

const theme = createTheme({
  palette: {
    primary: {
      main: blue[900],
    },
    secondary: {
      main: green[900],
    },
  },
});

function App() {
  return (
    <I18nProvider>
      <ThemeProvider theme={theme}>
      <StateProvider>
        <SnackbarProvider
          classes={{ containerRoot: "snackbar-container" }}
          maxSnack={1}
          autoHideDuration={1000}
          TransitionComponent={Fade}
          TransitionProps={{ timeout: 100 }}
        >
          <Router>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/rooms/:roomCode" element={<RoomLobbyPage />} />
                <Route
                  path="/games/:gameId/states/:stateIndex"
                  element={<GameScreen replayMode={true} />}
                />
                <Route path="/replays/:gameId" element={<ReplayScreen />} />
                <Route
                  path="/games/:gameId"
                  element={<GameScreen replayMode={false} />}
                />
                <Route path="/" element={<HomePage key="ilha" />} />
                <Route
                  path="/republica"
                  element={<HomePage key="republica" edition="republica" />}
                />
              </Routes>
            </Suspense>
          </Router>
        </SnackbarProvider>
      </StateProvider>
    </ThemeProvider>
    </I18nProvider>
  );
}

export default App;
