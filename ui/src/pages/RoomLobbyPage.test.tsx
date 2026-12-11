import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import RoomLobbyPage from "./RoomLobbyPage";
import { OPEN_SEAT_LABEL } from "../config/botCatalog";
import {
  closeRoom,
  fetchCurrentAccount,
  getRoom,
  getSavedAccount,
  joinRoom,
  leaveResumeRoom,
  leaveRoom,
  resumeRoomGame,
  startRoomGame,
} from "../utils/apiClient";
import type { RoomState } from "../utils/api.types";

vi.mock("../utils/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../utils/apiClient")>();
  return {
    ...actual,
    closeRoom: vi.fn(),
    fetchCurrentAccount: vi.fn(),
    getRoom: vi.fn(),
    getSavedAccount: vi.fn(),
    joinRoom: vi.fn(),
    leaveResumeRoom: vi.fn(),
    leaveRoom: vi.fn(),
    resumeRoomGame: vi.fn(),
    startRoomGame: vi.fn(),
  };
});

const hostRoom: RoomState = {
  room_code: "RM9988",
  status: "WAITING",
  game_id: null,
  is_host: true,
  my_color: "RED",
  config: {
    map_template: "TOURNAMENT",
    vps_to_win: 10,
    discard_limit: 7,
    friendly_robber: false,
    bot_difficulty: "medium",
  },
  seats: [
    {
      color: "RED",
      player_key: "HUMAN",
      player_name: "Anfitrião",
      is_bot: false,
      claimed: true,
      is_me: true,
      seat_kind: "USER",
      username: "joao",
      avatar_config: {},
    },
    {
      color: "BLUE",
      player_key: "HUMAN",
      player_name: OPEN_SEAT_LABEL,
      is_bot: false,
      claimed: false,
      is_me: false,
      seat_kind: "GUEST",
      username: null,
      avatar_config: {},
    },
    {
      color: "ORANGE",
      player_key: "F",
      player_name: "Creitu",
      is_bot: true,
      claimed: true,
      is_me: false,
      seat_kind: "BOT",
      username: null,
      avatar_config: {},
    },
  ],
};

function renderLobby(code = "RM9988") {
  return render(
    <MemoryRouter initialEntries={[`/rooms/${code}`]}>
      <Routes>
        <Route path="/" element={<div>Página Inicial</div>} />
        <Route path="/rooms/:roomCode" element={<RoomLobbyPage />} />
        <Route path="/games/:gameId" element={<div>Mesa da Partida</div>} />
      </Routes>
    </MemoryRouter>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  vi.mocked(getSavedAccount).mockReturnValue(null);
  vi.mocked(fetchCurrentAccount).mockResolvedValue(null);
});

describe("RoomLobbyPage", () => {
  test("identifica a sala da República e mostra o bot escolhido nessa edição", async () => {
    vi.mocked(getRoom).mockResolvedValue({
      ...hostRoom,
      edition: "republica",
      seats: [
        ...hostRoom.seats.slice(0, 2),
        { ...hostRoom.seats[2], player_name: "Cassão" },
      ],
    });
    renderLobby();

    expect(await screen.findByText("Mesa da República")).toBeInTheDocument();
    expect(within(screen.getByTestId("lobby-hero-card-ORANGE")).getByText("Cassão"))
      .toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Voltar/ })).toHaveAttribute("href", "/republica");
  });

  test("renders scenic stage lineup without duplicate match configuration panels or home menu buttons", async () => {
    localStorage.setItem("catan_room_token_RM9988", "tok_host_99");
    vi.mocked(getRoom).mockResolvedValue(hostRoom);

    renderLobby("RM9988");

    expect(await screen.findByTestId("room-lobby-stage")).toBeInTheDocument();
    expect(screen.getByText(/Sala #RM9988/i)).toBeInTheDocument();
    expect(screen.getByTestId("lobby-hero-card-RED")).toBeInTheDocument();
    expect(screen.getByTestId("lobby-hero-card-BLUE")).toBeInTheDocument();
    expect(screen.getByTestId("lobby-hero-card-ORANGE")).toBeInTheDocument();

    // No duplicate pre-match configuration controls
    expect(screen.queryByText(/Dificuldade dos Bots/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Velocidade dos Bots/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Modo dos Dados/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Assentos da Partida/i)).not.toBeInTheDocument();

    // No Home menu dock buttons
    expect(screen.queryByRole("button", { name: /Partida Rápida/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Criar Sala Online/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Salas Abertas/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Ranking & Histórico/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Personalizar Avatar/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Almanaque/i })).not.toBeInTheDocument();

    // Streamlined lobby CTA controls for host
    expect(screen.getByRole("button", { name: /Copiar Link/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Iniciar Partida/i })).toBeInTheDocument();
  }, 15000);

  test("incoming player sees open slot pedestal, claims seat with avatar, and starts when host triggers match", async () => {
    const user = userEvent.setup();
    const unseatedRoom: RoomState = {
      ...hostRoom,
      is_host: false,
      my_color: null,
      seats: [
        { ...hostRoom.seats[0], is_me: false },
        hostRoom.seats[1],
        hostRoom.seats[2],
      ],
    };
    const claimedRoom: RoomState = {
      ...unseatedRoom,
      my_color: "BLUE",
      seats: [
        { ...hostRoom.seats[0], is_me: false },
        {
          color: "BLUE",
          player_key: "HUMAN",
          player_name: "Marina",
          is_bot: false,
          claimed: true,
          is_me: true,
          seat_kind: "GUEST",
          username: null,
          avatar_config: {},
        },
        hostRoom.seats[2],
      ],
    };

    vi.mocked(getRoom).mockResolvedValue(unseatedRoom);
    vi.mocked(joinRoom).mockResolvedValueOnce({
      seat_token: "tok_marina_2",
      seat_color: "BLUE",
      room: claimedRoom,
    });

    renderLobby("RM9988");

    const blueCard = await screen.findByTestId("lobby-hero-card-BLUE");
    expect(within(blueCard).getByText(/Vaga Aberta/i)).toBeInTheDocument();

    const nameInput = screen.getByLabelText(/Seu Nome/i);
    await user.clear(nameInput);
    await user.type(nameInput, "Marina");

    await user.click(within(blueCard).getByRole("button", { name: /Sentar Aqui/i }));

    await waitFor(() => {
      expect(joinRoom).toHaveBeenCalledWith("RM9988", {
        playerName: "Marina",
        preferredColor: "BLUE",
        token: null,
      });
    });

    const updatedBlueCard = await screen.findByTestId("lobby-hero-card-BLUE");
    expect(within(updatedBlueCard).getByText("Marina")).toBeInTheDocument();
    expect(
      within(updatedBlueCard).getByTestId("lobby-seat-fallback-1")
    ).toBeInTheDocument();
  }, 15000);

  test("host starts match from lobby dock and navigates into active game", async () => {
    const user = userEvent.setup();
    localStorage.setItem("catan_room_token_RM9988", "tok_host_99");
    vi.mocked(getRoom).mockResolvedValue(hostRoom);
    vi.mocked(startRoomGame).mockResolvedValueOnce({
      game_id: "GAME77",
      room: { ...hostRoom, status: "IN_PROGRESS", game_id: "GAME77" },
    });

    renderLobby("RM9988");

    await user.click(await screen.findByRole("button", { name: /Iniciar Partida/i }));

    await waitFor(() => {
      expect(startRoomGame).toHaveBeenCalledWith("RM9988", "tok_host_99");
      expect(screen.getByText("Mesa da Partida")).toBeInTheDocument();
    });
  }, 15000);

  test("host sees Encerrar Sala, confirms close, calls closeRoom and returns home", async () => {
    const user = userEvent.setup();
    localStorage.setItem("catan_room_token_RM9988", "tok_host_99");
    vi.mocked(getRoom).mockResolvedValue(hostRoom);
    vi.mocked(closeRoom).mockResolvedValueOnce({
      closed: true,
      room_code: "RM9988",
      game_id: null,
    });

    renderLobby("RM9988");

    expect(await screen.findByText(/Sala #RM9988/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Encerrar Sala/i }));
    await user.click(screen.getByRole("button", { name: /^Cancelar$/i }));
    expect(closeRoom).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Encerrar Sala/i }));
    await user.click(screen.getByRole("button", { name: /^Confirmar$/i }));

    await waitFor(() => {
      expect(closeRoom).toHaveBeenCalledWith("RM9988", "tok_host_99");
      expect(screen.getByText("Página Inicial")).toBeInTheDocument();
    });
  }, 15000);

  test("non-host WAITING guest sees Sair da Sala, cannot start match, and returns home after leaving", async () => {
    const user = userEvent.setup();
    const guestRoom: RoomState = {
      ...hostRoom,
      is_host: false,
      my_color: "BLUE",
      seats: [
        { ...hostRoom.seats[0], is_me: false },
        {
          ...hostRoom.seats[1],
          claimed: true,
          is_me: true,
          player_name: "Convidada",
        },
        hostRoom.seats[2],
      ],
    };
    localStorage.setItem("catan_room_token_RM9988", "tok_guest_1");
    vi.mocked(getRoom).mockResolvedValue(guestRoom);
    vi.mocked(leaveRoom).mockResolvedValueOnce({ left: true, room: guestRoom });

    renderLobby("RM9988");

    expect(
      await screen.findByRole("button", { name: /Sair da Sala/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Encerrar Sala/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Iniciar Partida/i })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Aguardando quem criou a sala iniciar a partida/i)
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Sair da Sala/i }));
    await waitFor(() => {
      expect(leaveRoom).toHaveBeenCalledWith("RM9988", "tok_guest_1");
      expect(screen.getByText("Página Inicial")).toBeInTheDocument();
    });
  }, 15000);

  test("shows clear error and Voltar link when room returns 404", async () => {
    vi.mocked(getRoom).mockRejectedValue({
      response: {
        status: 404,
        data: { description: "Sala encerrada pelo anfitrião." },
      },
    });

    renderLobby("GONE44");

    expect(
      await screen.findByText(/Sala encerrada pelo anfitrião/i)
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /Voltar/i }).length).toBeGreaterThanOrEqual(1);
  }, 15000);

  test("renders side-by-side 3D hero slots and opens AvatarStudioModal from local seat card", async () => {
    const user = userEvent.setup();
    localStorage.setItem("catan_room_token_RM9988", "tok_host_99");
    vi.mocked(getRoom).mockResolvedValue(hostRoom);

    renderLobby("RM9988");

    const redCard = await screen.findByTestId("lobby-hero-card-RED");
    const blueCard = screen.getByTestId("lobby-hero-card-BLUE");
    const orangeCard = screen.getByTestId("lobby-hero-card-ORANGE");

    expect(redCard).toBeInTheDocument();
    expect(within(redCard).getByTestId("lobby-seat-fallback-0")).toBeInTheDocument();
    expect(within(blueCard).getByText(/Vaga Aberta/i)).toBeInTheDocument();
    expect(within(orangeCard).getByTestId("lobby-seat-fallback-2")).toBeInTheDocument();

    await user.click(within(redCard).getByRole("button", { name: /Editar Avatar/i }));
    expect(
      await screen.findByText(/Estúdio 3D — Personalizar Avatar & Perfil/i)
    ).toBeInTheDocument();
  }, 15000);

  test("PAUSED resume room disables Continuar Partida until all humans are present, then resumes match", async () => {
    const user = userEvent.setup();
    const pausedWaiting: RoomState = {
      ...hostRoom,
      status: "PAUSED",
      game_id: "game-saved-1",
      all_humans_present: false,
      saved_info: {
        saved_at: 1796515000,
        saved_by_name: "Bruno",
        saved_by_color: "BLUE",
        num_turns: 24,
        vps_by_color: { RED: 6, BLUE: 5, ORANGE: 4 },
      },
      seats: [
        {
          ...hostRoom.seats[0],
          resume_present: true,
          victory_points: 6,
        },
        {
          ...hostRoom.seats[1],
          claimed: true,
          player_name: "Bruno",
          resume_present: false,
          victory_points: 5,
        },
        {
          ...hostRoom.seats[2],
          resume_present: true,
          victory_points: 4,
        },
      ],
    };

    localStorage.setItem("catan_room_token_RM9988", "tok_host_99");
    vi.mocked(getRoom).mockResolvedValueOnce(pausedWaiting);

    const { unmount } = renderLobby("RM9988");

    expect(await screen.findByTestId("lobby-resume-banner")).toHaveTextContent(
      /Partida salva por Bruno \(Turno 24\)/i
    );
    expect(screen.getByTestId("lobby-resume-presence-RED")).toHaveTextContent(/Na sala/i);
    expect(screen.getByTestId("lobby-resume-presence-BLUE")).toHaveTextContent(/Aguardando/i);
    expect(screen.getByTestId("resume-room-btn")).toBeDisabled();

    unmount();
    expect(leaveResumeRoom).toHaveBeenCalledWith("RM9988", "tok_host_99");

    // Now all humans are present
    const pausedReady: RoomState = {
      ...pausedWaiting,
      all_humans_present: true,
      seats: pausedWaiting.seats.map((s) => ({ ...s, resume_present: true })),
    };
    vi.mocked(getRoom).mockResolvedValue(pausedReady);
    vi.mocked(resumeRoomGame).mockResolvedValueOnce({
      game_id: "game-saved-1",
      room: { ...pausedReady, status: "IN_PROGRESS" },
    });

    renderLobby("RM9988");

    const resumeBtn = await screen.findByTestId("resume-room-btn");
    expect(resumeBtn).toBeEnabled();
    await user.click(resumeBtn);

    await waitFor(() => {
      expect(resumeRoomGame).toHaveBeenCalledWith("RM9988", "tok_host_99");
      expect(screen.getByText("Mesa da Partida")).toBeInTheDocument();
    });
  }, 15000);

  test("shows League roster banner and blocks starting until all league members are seated", async () => {
    localStorage.setItem("catan_room_token_LG7777", "tok_host_lg");

    const waitingLeagueRoom: RoomState = {
      room_code: "LG7777",
      status: "WAITING",
      game_id: null,
      is_host: true,
      my_color: "RED",
      league_info: {
        id: "league-founders",
        name: "Liga João & Angelin",
        invite_code: "LG-112233",
        member_count: 2,
        seated_count: 1,
        members: [
          { username: "joao", display_name: "João", seated: true },
          { username: "angelin", display_name: "Angelin", seated: false },
        ],
        missing_members: ["Angelin"],
        outsiders: [],
        has_guest_or_open: true,
        all_members_seated: false,
      },
      config: {
        map_template: "BASE",
        vps_to_win: 10,
        discard_limit: 7,
        friendly_robber: false,
        league_id: "league-founders",
        league_name: "Liga João & Angelin",
        is_friendly: false,
      },
      seats: [
        {
          color: "RED",
          player_key: "HUMAN",
          player_name: "João",
          is_bot: false,
          claimed: true,
          is_me: true,
          seat_kind: "USER",
          username: "joao",
        },
        {
          color: "BLUE",
          player_key: "HUMAN",
          player_name: "Assento livre",
          is_bot: false,
          claimed: false,
          is_me: false,
          seat_kind: "GUEST",
          username: null,
        },
      ],
    };

    vi.mocked(getRoom).mockResolvedValue(waitingLeagueRoom);
    renderLobby("LG7777");

    const banner = await screen.findByTestId("lobby-league-banner");
    expect(banner).toHaveTextContent(/Liga João & Angelin/i);
    expect(banner).toHaveTextContent(/Angelin/i);
    expect(
      screen.getByRole("button", { name: /Aguardando Liga \(1\/2\)/i })
    ).toBeDisabled();
  }, 15000);
});
