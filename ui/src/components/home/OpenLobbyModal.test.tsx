import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import OpenLobbyModal from "./OpenLobbyModal";
import { OPEN_SEAT_LABEL } from "../../config/botCatalog";
import type { RoomState } from "../../utils/api.types";

afterEach(() => {
  cleanup();
});

const sampleRooms: RoomState[] = [
  {
    room_code: "AB12CD",
    status: "WAITING",
    game_id: null,
    is_host: false,
    my_color: null,
    config: {
      map_template: "BASE",
      vps_to_win: 10,
      discard_limit: 7,
      friendly_robber: true,
      bot_difficulty: "medium",
    },
    seats: [
      {
        color: "RED",
        player_key: "HUMAN",
        player_name: "Ana",
        is_bot: false,
        claimed: true,
        is_me: false,
        seat_kind: "USER",
        username: "ana",
        avatar_config: { hat: "captain", frame: "bronze" },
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
  },
  {
    room_code: "MINE99",
    status: "IN_PROGRESS",
    game_id: "g-live-99",
    is_host: true,
    my_color: "RED",
    config: {
      map_template: "MINI",
      vps_to_win: 7,
      discard_limit: 7,
      friendly_robber: true,
      bot_difficulty: "medium",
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
        avatar_config: { frame: "gold" },
      },
    ],
  },
];

describe("OpenLobbyModal", () => {
  test("renders rooms with Assento livre and formatted map labels, supports filters and code join", async () => {
    const user = userEvent.setup();
    const onJoinRoom = vi.fn();
    const onOpenMatch = vi.fn();

    render(
      <OpenLobbyModal
        open={true}
        onClose={vi.fn()}
        rooms={sampleRooms}
        onJoinRoom={onJoinRoom}
        onOpenMatch={onOpenMatch}
        onCreateRoomClick={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    expect(screen.getByText("#AB12CD")).toBeInTheDocument();
    expect(screen.getByText("#MINE99")).toBeInTheDocument();
    expect(
      screen.getByText(/Mapa Padrão \(Mapa aleatório\)/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Mapa Mini/i)).toBeInTheDocument();
    expect(screen.getAllByTestId("player-avatar").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(OPEN_SEAT_LABEL)).toBeInTheDocument();

    const allFilter = screen.getByRole("button", { name: /Todas/i });
    const openFilter = screen.getByRole("button", { name: /Com Vagas/i });
    const mineFilter = screen.getByRole("button", { name: /Minhas/i });
    expect(allFilter).toHaveAttribute("aria-pressed", "true");
    expect(openFilter).toHaveAttribute("aria-pressed", "false");

    // Filtro "Com Vagas" mantém apenas AB12CD
    await user.click(openFilter);
    expect(openFilter).toHaveAttribute("aria-pressed", "true");
    expect(allFilter).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("#AB12CD")).toBeInTheDocument();
    expect(screen.queryByText("#MINE99")).not.toBeInTheDocument();

    // Filtro "Minhas" mantém apenas MINE99 e botão Retomar navega para partida
    await user.click(mineFilter);
    expect(mineFilter).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("#AB12CD")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Retomar/i }));
    expect(onOpenMatch).toHaveBeenCalledWith("g-live-99", "RED");

    // Entrar com código direto normalizado
    const codeInput = screen.getByPlaceholderText(/Código da sala/i);
    const codeJoinBtn = screen.getByRole("button", {
      name: /^Entrar com Código$/i,
    });
    expect(codeJoinBtn).toBeDisabled();
    await user.type(codeInput, "k7m4p9");
    expect(codeJoinBtn).toBeEnabled();
    await user.click(codeJoinBtn);
    expect(onJoinRoom).toHaveBeenCalledWith("K7M4P9");
  }, 15000);

  test("handles WAITING room join, spectating, Torneio map label, and contrasting seat icon colors", async () => {
    const user = userEvent.setup();
    const onJoinRoom = vi.fn();
    const onOpenMatch = vi.fn();
    const onRefresh = vi.fn();
    const onClose = vi.fn();

    const roomsWithSpectate: RoomState[] = [
      ...sampleRooms,
      {
        room_code: "SPEC77",
        status: "IN_PROGRESS",
        game_id: "g-watch-77",
        is_host: false,
        my_color: null,
        config: {
          map_template: "TOURNAMENT",
          vps_to_win: 12,
          discard_limit: 9,
          friendly_robber: false,
          bot_difficulty: "hard",
        },
        seats: [
          {
            color: "BLUE",
            player_key: "CATANATRON",
            player_name: "Felire",
            is_bot: true,
            claimed: true,
            is_me: false,
            seat_kind: "BOT",
            username: null,
            avatar_config: {},
          },
          {
            color: "WHITE",
            player_key: "HUMAN",
            player_name: OPEN_SEAT_LABEL,
            is_bot: false,
            claimed: false,
            is_me: false,
            seat_kind: "GUEST",
            username: null,
            avatar_config: {},
          },
        ],
      },
    ];

    render(
      <OpenLobbyModal
        open={true}
        onClose={onClose}
        rooms={roomsWithSpectate}
        onJoinRoom={onJoinRoom}
        onOpenMatch={onOpenMatch}
        onCreateRoomClick={vi.fn()}
        onRefresh={onRefresh}
      />
    );

    expect(screen.getByText(/Mapa Torneio \(Mapa fixo\)/i)).toBeInTheDocument();
    expect(screen.getByText("Creitu")).toBeInTheDocument();
    expect(screen.getByText("Felire")).toBeInTheDocument();
    const openLabels = screen.getAllByText(OPEN_SEAT_LABEL);
    const whiteOpenChip = openLabels[openLabels.length - 1].closest(
      ".open-lobby-seat-chip"
    );
    const seatIcon = whiteOpenChip?.querySelector(".open-lobby-seat-icon");
    expect(seatIcon).toHaveStyle({
      background: "#F8FAFC",
      color: "#0F172A",
    });

    await user.click(screen.getByRole("button", { name: /^Entrar$/i }));
    expect(onJoinRoom).toHaveBeenCalledWith("AB12CD");

    await user.click(screen.getByRole("button", { name: /Assistir/i }));
    expect(onOpenMatch).toHaveBeenCalledWith("g-watch-77", null);

    await user.click(screen.getByRole("button", { name: /Atualizar/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: /Fechar/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  }, 15000);

  test("shows empty state CTA to create a new online room", async () => {
    const user = userEvent.setup();
    const onCreateRoomClick = vi.fn();

    render(
      <OpenLobbyModal
        open={true}
        onClose={vi.fn()}
        rooms={[]}
        onJoinRoom={vi.fn()}
        onOpenMatch={vi.fn()}
        onCreateRoomClick={onCreateRoomClick}
        onRefresh={vi.fn()}
      />
    );

    await user.click(
      screen.getByRole("button", { name: /Criar Nova Sala Online/i })
    );
    expect(onCreateRoomClick).toHaveBeenCalledTimes(1);
  }, 15000);

  test("lets hosts close WAITING or IN_PROGRESS rooms with confirmation, handles errors, and keeps modal Fechar button unique", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onCloseRoom = vi
      .fn()
      .mockRejectedValueOnce(new Error("Falha simulada ao encerrar."))
      .mockResolvedValueOnce(undefined);

    render(
      <OpenLobbyModal
        open={true}
        onClose={onClose}
        rooms={sampleRooms}
        onJoinRoom={vi.fn()}
        onOpenMatch={vi.fn()}
        onCreateRoomClick={vi.fn()}
        onRefresh={vi.fn()}
        onCloseRoom={onCloseRoom}
      />
    );

    expect(
      screen.getByRole("button", { name: /Encerrar sala MINE99/i })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Encerrar sala AB12CD/i })
    ).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Fechar/i })).toHaveLength(1);

    await user.click(
      screen.getByRole("button", { name: /Encerrar sala MINE99/i })
    );
    expect(
      screen.getByRole("group", { name: /Confirmar encerramento da sala MINE99/i })
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Cancelar$/i }));
    expect(onCloseRoom).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: /Encerrar sala MINE99/i })
    );
    await user.click(screen.getByRole("button", { name: /^Confirmar$/i }));
    expect(onCloseRoom).toHaveBeenNthCalledWith(1, "MINE99");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Falha simulada ao encerrar/i
    );

    await user.click(screen.getByRole("button", { name: /^Confirmar$/i }));
    expect(onCloseRoom).toHaveBeenNthCalledWith(2, "MINE99");
  }, 15000);

  test("lets seated WAITING guest leave room and includes host-only room without my_color in Minhas filter", async () => {
    const user = userEvent.setup();
    const onLeaveRoom = vi.fn().mockResolvedValueOnce(undefined);
    const rooms: RoomState[] = [
      {
        ...sampleRooms[0],
        room_code: "JOIN88",
        status: "WAITING",
        is_host: false,
        my_color: "BLUE",
      },
      {
        ...sampleRooms[1],
        room_code: "HOST00",
        status: "WAITING",
        is_host: true,
        my_color: null,
      },
    ];

    render(
      <OpenLobbyModal
        open={true}
        onClose={vi.fn()}
        rooms={rooms}
        onJoinRoom={vi.fn()}
        onOpenMatch={vi.fn()}
        onCreateRoomClick={vi.fn()}
        onRefresh={vi.fn()}
        onCloseRoom={vi.fn()}
        onLeaveRoom={onLeaveRoom}
      />
    );

    expect(
      screen.getByRole("button", { name: /Minhas \(2\)/i })
    ).toBeInTheDocument();

    expect(
      screen.queryByRole("button", { name: /Encerrar sala JOIN88/i })
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Sair da sala JOIN88/i }));
    expect(onLeaveRoom).toHaveBeenCalledWith("JOIN88");
  }, 15000);

  test("filters PAUSED saved rooms and opens the Resume Room via onJoinRoom", async () => {
    const user = userEvent.setup();
    const onJoinRoom = vi.fn();
    const savedRoom: RoomState = {
      ...sampleRooms[1],
      room_code: "SAVED1",
      status: "PAUSED",
      game_id: "g-saved-1",
      saved_info: {
        saved_at: 1796515000,
        saved_by_name: "Ana",
        num_turns: 19,
        vps_by_color: { RED: 7, BLUE: 6 },
      },
    };

    render(
      <OpenLobbyModal
        open={true}
        onClose={vi.fn()}
        rooms={[sampleRooms[0], savedRoom]}
        onJoinRoom={onJoinRoom}
        onOpenMatch={vi.fn()}
        onCreateRoomClick={vi.fn()}
        onRefresh={vi.fn()}
      />
    );

    await user.click(screen.getByRole("button", { name: /Salvas \(1\)/i }));
    expect(screen.getByText("#SAVED1")).toBeInTheDocument();
    expect(screen.getByText(/Salva • Turno 19/i)).toBeInTheDocument();
    expect(screen.queryByText("#AB12CD")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Retomar Sala/i }));
    expect(onJoinRoom).toHaveBeenCalledWith("SAVED1");
  }, 15000);
});
