import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import MatchSetupModal from "./MatchSetupModal";
import { OFFICIAL_BOT_NAMES, OPEN_SEAT_LABEL } from "../../config/botCatalog";
import * as republicaBots from "../../config/republicaBotCatalog";
import {
  createGame,
  createRoom,
  DEFAULT_PLAYERS,
  listLeagues,
} from "../../utils/apiClient";

vi.mock("../../utils/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../utils/apiClient")>();
  return {
    ...actual,
    createGame: vi.fn(),
    createRoom: vi.fn(),
    listLeagues: vi.fn().mockResolvedValue([]),
  };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("MatchSetupModal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(listLeagues).mockResolvedValue([]);
  });

  test("limita o seletor aos bots da República e cria a sala na edição privada", async () => {
    const user = userEvent.setup();
    vi.mocked(createRoom).mockResolvedValueOnce({
      room_code: "REP123",
      seat_token: "seat-republica",
      room: {
        room_code: "REP123",
        status: "WAITING",
        game_id: null,
        is_host: true,
        my_color: "RED",
        config: {
          map_template: "BASE",
          vps_to_win: 10,
          discard_limit: 7,
          friendly_robber: false,
        },
        seats: [],
      },
    });

    render(
      <MatchSetupModal
        edition="republica"
        republicaBots={republicaBots}
        mode="room"
        onClose={() => {}}
        defaultHostName="João"
        account={{ username: "joao", display_name: "João", auth_token: "sess_joao" }}
        onGameCreated={() => {}}
        onRoomCreated={() => {}}
      />
    );

    await user.click(screen.getByRole("combobox", { name: /Jogador 3/i }));
    const roster = await screen.findByRole("listbox");
    expect(within(roster).queryByRole("option", { name: /Guiri/i })).not.toBeInTheDocument();
    await user.click(within(roster).getByRole("option", { name: /Cassão/ }));
    expect(screen.queryByTestId("room-mode-league")).not.toBeInTheDocument();
    expect(listLeagues).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /Criar Sala e Gerar Link/i }));
    expect(createRoom).toHaveBeenCalledWith(expect.objectContaining({
      edition: "republica",
      seats: expect.arrayContaining([expect.objectContaining({ player_name: "Cassão" })]),
    }));
  });

  test("renders updated map labels, single difficulty selector, and creates solo match with chosen bots", async () => {
    const user = userEvent.setup();
    const onGameCreated = vi.fn();
    vi.mocked(createGame).mockResolvedValueOnce("game-abc");

    render(
      <MatchSetupModal
        mode="solo"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={onGameCreated}
        onRoomCreated={vi.fn()}
      />
    );

    expect(screen.getByText(/Modelo do Mapa/i)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Padrão (Mapa aleatório)" })
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mini" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Torneio (Mapa fixo)" })
    ).toBeInTheDocument();

    const diffGroup = screen.getByRole("group", {
      name: /Dificuldade dos Bots/i,
    });
    expect(within(diffGroup).getByRole("button", { name: "Fácil" })).toBeInTheDocument();
    expect(
      within(diffGroup).getByRole("button", { name: "Moderado" })
    ).toHaveAttribute("aria-pressed", "true");
    expect(within(diffGroup).getByRole("button", { name: "Difícil" })).toBeInTheDocument();

    // Lista os 5 perfis oficiais ao abrir o seletor do Jogador 2 (Guiri -> Angeleri)
    // e bloqueia bots já usados em outros assentos (Creitu no Vermelho e Felire no Verde claro)
    const seat2Select = screen.getByRole("combobox", { name: /Jogador 2/i });
    await user.click(seat2Select);
    const listbox = await screen.findByRole("listbox");
    for (const bot of OFFICIAL_BOT_NAMES) {
      expect(within(listbox).getByText(bot)).toBeInTheDocument();
    }
    const creituOption = within(listbox).getByRole("option", { name: /Creitu/i });
    expect(creituOption).toHaveAttribute("aria-disabled", "true");
    await user.click(within(listbox).getByRole("option", { name: /Angeleri/i }));

    await user.click(screen.getByRole("button", { name: /^Mini$/i }));
    await user.click(within(diffGroup).getByRole("button", { name: /^Difícil$/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar Partida/i }));

    expect(createGame).toHaveBeenCalledWith({
      players: ["CATANATRON", "CATANATRON", "CATANATRON", "HUMAN"],
      mapTemplate: "MINI",
      vpsToWin: 10,
      discardLimit: 7,
      friendlyRobber: false,
      diceMode: "random",
      seatNamesList: ["Creitu", "Angeleri", "Felire", "Anfitrião"],
      hostName: "Anfitrião",
      hostSeatIndex: 3,
    });
    expect(onGameCreated).toHaveBeenCalledWith("game-abc");
  }, 15000);

  test("creates online room with explicit Assento livre seat, official bots, and single bot difficulty", async () => {
    const user = userEvent.setup();
    const onRoomCreated = vi.fn();
    vi.mocked(createRoom).mockResolvedValueOnce({
      room_code: "K7M4P9",
      seat_token: "seat-tok-1",
      room: {
        room_code: "K7M4P9",
        status: "WAITING",
        game_id: null,
        is_host: true,
        my_color: "WHITE",
        config: {
          map_template: "TOURNAMENT",
          vps_to_win: 10,
          discard_limit: 7,
          friendly_robber: true,
          bot_difficulty: "easy",
        },
        seats: [],
      },
    });

    render(
      <MatchSetupModal
        mode="room"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="João"
        account={{
          username: "barrosgallo",
          display_name: "João",
          auth_token: "sess_joao",
        }}
        onGameCreated={vi.fn()}
        onRoomCreated={onRoomCreated}
      />
    );

    expect(screen.getByLabelText(/Seu Apelido na Mesa/i)).toHaveValue("João");

    // Padrão em sala online: Vermelho=Creitu, Azul=Assento livre, Verde claro=Felire, Branco=Host (João)
    expect(screen.getByRole("combobox", { name: /Jogador 1/i })).toHaveTextContent("Creitu");
    expect(screen.getByRole("combobox", { name: /Jogador 2/i })).toHaveTextContent(
      OPEN_SEAT_LABEL
    );
    expect(screen.getByRole("combobox", { name: /Jogador 3/i })).toHaveTextContent("Felire");
    expect(screen.getByRole("combobox", { name: /Jogador 4/i })).toHaveTextContent(/João/i);
    expect(screen.getByText("VERDE CLARO")).toBeInTheDocument();

    // Move "Assento livre" para o Jogador 3 e coloca Jaó no Jogador 2
    await user.click(screen.getByRole("combobox", { name: /Jogador 2/i }));
    let listbox = await screen.findByRole("listbox");
    await user.click(within(listbox).getByRole("option", { name: /Jaó/i }));

    await user.click(screen.getByRole("combobox", { name: /Jogador 3/i }));
    listbox = await screen.findByRole("listbox");
    await user.click(
      within(listbox).getByRole("option", { name: new RegExp(OPEN_SEAT_LABEL, "i") })
    );

    await user.click(screen.getByRole("button", { name: "Torneio (Mapa fixo)" }));
    const diffGroup = screen.getByRole("group", {
      name: /Dificuldade dos Bots/i,
    });
    await user.click(within(diffGroup).getByRole("button", { name: /^Fácil$/i }));
    await user.click(screen.getByRole("button", { name: /Criar Sala e Gerar Link/i }));

    expect(createRoom).toHaveBeenCalledWith({
      hostName: "João",
      players: ["W", "W", "HUMAN", "HUMAN"],
      seats: [
        { player_key: "W", player_name: "Creitu", is_host: false },
        { player_key: "W", player_name: "Jaó", is_host: false },
        { player_key: "HUMAN", player_name: "Assento livre", is_host: false },
        { player_key: "HUMAN", player_name: "João", is_host: true },
      ],
      botDifficulty: "easy",
      botSpeed: "normal",
      mapTemplate: "TOURNAMENT",
      vpsToWin: 10,
      discardLimit: 7,
      friendlyRobber: false,
      diceMode: "random",
      token: "sess_joao",
    });
    expect(localStorage.getItem("catan_room_token_K7M4P9")).toBe("seat-tok-1");
    expect(onRoomCreated).toHaveBeenCalledWith("K7M4P9");
  }, 15000);

  test("assigns Angelim to Blue and leaves White open when Angelim creates a room", async () => {
    render(
      <MatchSetupModal
        mode="room"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Angelim"
        account={{
          username: "angelimcatan",
          display_name: "Angelim",
          auth_token: "sess_angelim",
        }}
        onGameCreated={vi.fn()}
        onRoomCreated={vi.fn()}
      />
    );

    expect(screen.getByRole("combobox", { name: /Jogador 1/i })).toHaveTextContent("Creitu");
    expect(screen.getByRole("combobox", { name: /Jogador 2/i })).toHaveTextContent(/Angelim/i);
    expect(screen.getByRole("combobox", { name: /Jogador 3/i })).toHaveTextContent("Felire");
    expect(screen.getByRole("combobox", { name: /Jogador 4/i })).toHaveTextContent(
      OPEN_SEAT_LABEL
    );
  });

  test("resets players and difficulty cleanly when switching mode between room and solo", async () => {
    const user = userEvent.setup();
    const onGameCreated = vi.fn();
    vi.mocked(createGame).mockResolvedValueOnce("game-solo-reset");

    const { rerender } = render(
      <MatchSetupModal
        mode="room"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={onGameCreated}
        onRoomCreated={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/Seu Apelido na Mesa/i)).toBeInTheDocument();
    expect(screen.getAllByText(new RegExp(OPEN_SEAT_LABEL, "i"))).toHaveLength(1);

    rerender(
      <MatchSetupModal
        mode="solo"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={onGameCreated}
        onRoomCreated={vi.fn()}
      />
    );

    expect(screen.queryByLabelText(/Seu Apelido na Mesa/i)).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(OPEN_SEAT_LABEL, "i"))).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Jogador 1/i })).toHaveTextContent(
      "Creitu"
    );
    expect(screen.getByRole("combobox", { name: /Jogador 2/i })).toHaveTextContent(
      "Guiri"
    );
    expect(screen.getByRole("combobox", { name: /Jogador 3/i })).toHaveTextContent(
      "Felire"
    );
    expect(screen.getByRole("combobox", { name: /Jogador 4/i })).toHaveTextContent(
      /Anfitrião/i
    );

    await user.click(screen.getByRole("button", { name: /Iniciar Partida/i }));

    expect(createGame).toHaveBeenCalledWith({
      players: ["F", "F", "F", "HUMAN"],
      mapTemplate: "BASE",
      vpsToWin: 10,
      discardLimit: 7,
      friendlyRobber: false,
      diceMode: "random",
      seatNamesList: ["Creitu", "Guiri", "Felire", "Anfitrião"],
      hostName: "Anfitrião",
      hostSeatIndex: 3,
    });
    expect(onGameCreated).toHaveBeenCalledWith("game-solo-reset");
  }, 15000);

  test("renders MapTemplatePreview, rule help tooltips, and sends balanced diceMode when selected", async () => {
    const user = userEvent.setup();
    const onGameCreated = vi.fn();
    vi.mocked(createGame).mockResolvedValueOnce("game-balanced");

    render(
      <MatchSetupModal
        mode="solo"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={onGameCreated}
        onRoomCreated={vi.fn()}
      />
    );

    expect(screen.getByTestId("map-preview-base")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Mini$/i }));
    expect(screen.getByTestId("map-preview-mini")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Torneio (Mapa fixo)" }));
    expect(screen.getByTestId("map-preview-tournament")).toBeInTheDocument();

    expect(
      screen.getByRole("button", { name: /Ajuda sobre Modelo do Mapa/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajuda sobre Limite de Cartas/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajuda sobre Modo dos Dados/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Ajuda sobre Dificuldade dos Bots/i })
    ).toBeInTheDocument();

    const diceGroup = screen.getByRole("group", { name: /Modo dos Dados/i });
    await user.click(
      within(diceGroup).getByRole("button", { name: /Equilibrados \(Baralho 36\)/i })
    );
    await user.click(screen.getByRole("button", { name: /Iniciar Partida/i }));

    expect(createGame).toHaveBeenCalledWith(
      expect.objectContaining({
        mapTemplate: "TOURNAMENT",
        diceMode: "balanced",
      })
    );
    expect(onGameCreated).toHaveBeenCalledWith("game-balanced");
  }, 15000);

  test("surfaces error message cleanly if creation fails without trapping in loading", async () => {
    const user = userEvent.setup();
    vi.mocked(createGame).mockRejectedValueOnce(new Error("Falha de rede"));

    render(
      <MatchSetupModal
        mode="solo"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={vi.fn()}
        onRoomCreated={vi.fn()}
      />
    );

    const startBtn = screen.getByRole("button", { name: /Iniciar Partida/i });
    await user.click(startBtn);

    expect(
      await screen.findByText(/Não foi possível iniciar a partida\./i)
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Iniciar Partida/i })).toBeEnabled();
  }, 15000);

  test("configures Velocidade dos Bots for both solo (persists preference) and online room pre-match setup", async () => {
    const user = userEvent.setup();
    vi.mocked(createGame).mockResolvedValueOnce("game-speed-fast");
    vi.mocked(createRoom).mockResolvedValueOnce({
      room_code: "SP33D1",
      seat_token: "seat-spd-1",
      room: {
        room_code: "SP33D1",
        status: "WAITING",
        game_id: null,
        is_host: true,
        my_color: "RED",
        config: {
          map_template: "BASE",
          vps_to_win: 10,
          discard_limit: 7,
          friendly_robber: true,
          bot_difficulty: "medium",
          bot_speed: "turbo",
        },
        seats: [],
      },
    });

    const { rerender } = render(
      <MatchSetupModal
        mode="solo"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="Anfitrião"
        account={null}
        onGameCreated={vi.fn()}
        onRoomCreated={vi.fn()}
      />
    );

    const soloSpeedGroup = screen.getByRole("group", {
      name: /Velocidade dos Bots/i,
    });
    expect(
      within(soloSpeedGroup).getByRole("button", { name: /Normal/i })
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(within(soloSpeedGroup).getByRole("button", { name: /Rápida/i }));
    await user.click(screen.getByRole("button", { name: /Iniciar Partida/i }));

    expect(localStorage.getItem("catan_game_speed_v1")).toBe("fast");
    expect(createGame).toHaveBeenCalledTimes(1);

    rerender(
      <MatchSetupModal
        mode="room"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="João"
        account={null}
        onGameCreated={vi.fn()}
        onRoomCreated={vi.fn()}
      />
    );

    const roomSpeedGroup = screen.getByRole("group", {
      name: /Velocidade dos Bots/i,
    });
    // Room mode defaults cleanly to Normal independently of solo preference
    expect(
      within(roomSpeedGroup).getByRole("button", { name: /Normal/i })
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(within(roomSpeedGroup).getByRole("button", { name: /Turbo/i }));
    await user.click(screen.getByRole("button", { name: /Criar Sala e Gerar Link/i }));

    expect(createRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        botSpeed: "turbo",
      })
    );
  }, 15000);

  test("supports creating a League room (auto-adjusting seats) and a Friendly unranked room", async () => {
    const user = userEvent.setup();
    vi.mocked(listLeagues).mockResolvedValue([
      {
        id: "league-4",
        name: "Mesa dos 4",
        invite_code: "LG-444444",
        created_by: "joao",
        created_at: 1790000000,
        member_count: 4,
        max_members: 4,
        can_play: true,
        is_owner: true,
        matches_count: 2,
        members: [
          { username: "joao", display_name: "João", role: "OWNER" },
          { username: "angelin", display_name: "Angelin", role: "MEMBER" },
          { username: "a1", display_name: "Amigo 1", role: "MEMBER" },
          { username: "a2", display_name: "Amigo 2", role: "MEMBER" },
        ],
      },
    ]);
    vi.mocked(createRoom).mockResolvedValue({
      room_code: "LG1234",
      seat_token: "tok-1",
      room: {
        room_code: "LG1234",
        status: "WAITING",
        game_id: null,
        is_host: true,
        my_color: "RED",
        config: {
          map_template: "BASE",
          vps_to_win: 10,
          discard_limit: 7,
          friendly_robber: false,
          league_id: "league-4",
          is_friendly: false,
        },
        seats: [],
      },
    });

    const onRoomCreated = vi.fn();
    render(
      <MatchSetupModal
        mode="room"
        onClose={vi.fn()}
        availablePlayers={DEFAULT_PLAYERS}
        defaultHostName="João"
        account={{
          username: "joao",
          display_name: "João",
          auth_token: "tok-auth",
          avatar_config: {},
          stats: { wins: 0, losses: 0, games_played: 0, win_rate: 0 },
        }}
        onGameCreated={vi.fn()}
        onRoomCreated={onRoomCreated}
      />
    );

    const leagueModeBtn = await screen.findByTestId("room-mode-league");
    expect(leagueModeBtn).toBeEnabled();
    await user.click(leagueModeBtn);
    await user.click(screen.getByRole("button", { name: /Criar Sala e Gerar Link/i }));

    expect(createRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        leagueId: "league-4",
        players: ["HUMAN", "HUMAN", "HUMAN", "HUMAN"],
      })
    );

    // Switch to Friendly Match mode
    await user.click(screen.getByTestId("room-mode-friendly"));
    await user.click(screen.getByRole("button", { name: /Criar Sala e Gerar Link/i }));

    expect(createRoom).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isFriendly: true,
      })
    );
  }, 15000);
});
