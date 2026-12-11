import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import LeaderboardModal from "./LeaderboardModal";
import {
  createLeague,
  getLeaderboard,
  getMatchHistory,
  listLeagues,
} from "../utils/apiClient";
import type {
  LeaderboardEntry,
  LeagueSummary,
  SeasonInfo,
} from "../utils/api.types";

const MOCK_SEASONS: SeasonInfo[] = [
  {
    id: "test",
    label_pt: "Temporada Teste (até 31/12/2026)",
    label_en: "Test Season (until 2026-12-31)",
    start_ts: null,
    end_ts: 1798772399,
    is_active: true,
    is_all_time: false,
  },
  {
    id: "season_1",
    label_pt: "Temporada 1 (2027)",
    label_en: "Season 1 (2027)",
    start_ts: 1798772400,
    end_ts: 1830308399,
    is_active: false,
    is_all_time: false,
  },
  {
    id: "all",
    label_pt: "Geral (Todos os tempos)",
    label_en: "All-Time",
    start_ts: null,
    end_ts: null,
    is_active: false,
    is_all_time: true,
  },
];

const PEDRO_ROW: LeaderboardEntry = {
  rank: 1,
  id: "user:pedro",
  username: "pedro",
  display_name: "Pedro",
  is_bot: false,
  avatar_config: { hat: "captain", background: "ocean", frame: "bronze" },
  wins: 4,
  losses: 1,
  games_played: 5,
  win_rate: 80.0,
  total_vp: 46,
  avg_vp: 9.2,
  longest_road_titles: 1,
  largest_army_titles: 3,
  total_awards: 4,
};

const CREITU_ROW: LeaderboardEntry = {
  rank: 1,
  id: "bot:Creitu",
  username: null,
  display_name: "Creitu",
  is_bot: true,
  avatar_config: { hat: "captain", background: "ocean", frame: "bronze" },
  wins: 6,
  losses: 2,
  games_played: 8,
  win_rate: 75.0,
  total_vp: 74,
  avg_vp: 9.25,
  longest_road_titles: 4,
  largest_army_titles: 1,
  total_awards: 5,
};

vi.mock("../utils/apiClient", () => ({
  getLeaderboard: vi.fn(),
  getMatchHistory: vi.fn(),
  listLeagues: vi.fn().mockResolvedValue([]),
  listFriendsForLeagues: vi.fn().mockResolvedValue([]),
  createLeague: vi.fn(),
  joinLeagueByCode: vi.fn(),
  renameLeague: vi.fn(),
  addLeagueMember: vi.fn(),
  removeLeagueMember: vi.fn(),
  getSavedAccount: vi.fn().mockReturnValue(null),
}));

describe("LeaderboardModal", () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getLeaderboard).mockImplementation(async (season?: string) => ({
      is_offline_fallback: false,
      season: season || "test",
      active_season: "test",
      seasons: MOCK_SEASONS,
      leaderboard: [PEDRO_ROW],
      wins_humans: [PEDRO_ROW],
      wins_all: [
        { ...CREITU_ROW, rank: 1 },
        { ...PEDRO_ROW, rank: 2 },
      ],
      points: [
        { ...CREITU_ROW, rank: 1 },
        { ...PEDRO_ROW, rank: 2 },
      ],
      awards: [
        { ...CREITU_ROW, rank: 1 },
        { ...PEDRO_ROW, rank: 2 },
      ],
    }));

    vi.mocked(getMatchHistory).mockResolvedValue({
      is_offline_fallback: false,
      matches: [
        {
          game_id: "g1",
          mode: "MULTIPLAYER",
          map_template: "BASE",
          vps_to_win: 10,
          num_turns: 33,
          winning_color: "BLUE",
          winner_name: "Creitu",
          winner_username: null,
          winner_is_bot: true,
          finished_at: 1794340000,
          participants: [
            {
              color: "BLUE",
              seat_kind: "BOT",
              username: null,
              player_key: "CATANATRON",
              display_name: "Creitu",
              victory_points: 10,
              is_winner: true,
              has_longest_road: true,
              has_largest_army: false,
            },
            {
              color: "RED",
              seat_kind: "USER",
              username: "pedro",
              player_key: "HUMAN",
              display_name: "Pedro",
              victory_points: 8,
              is_winner: false,
              has_longest_road: false,
              has_largest_army: true,
            },
          ],
        },
      ],
    });
  });

  test("consulta somente o ranking e o histórico da República", async () => {
    render(
      <LeaderboardModal
        open={true}
        onClose={() => {}}
        currentUsername="pedro"
        edition="republica"
      />
    );

    expect(await screen.findByText("Ranking da República")).toBeInTheDocument();
    expect(getLeaderboard).toHaveBeenCalledWith(undefined, undefined, "republica");
    expect(getMatchHistory).toHaveBeenCalledWith(undefined, undefined, undefined, "republica");
    expect(listLeagues).not.toHaveBeenCalled();
    expect(screen.queryByTestId("leaderboard-league-bar")).not.toBeInTheDocument();
  });

  test("consulta o arquivo em todos os tempos e ignora respostas depois de voltar às partidas novas", async () => {
    const user = userEvent.setup();
    const ordinaryRanking = vi.mocked(getLeaderboard).getMockImplementation()!;
    const archivedRanking = {
      ...(await ordinaryRanking("all")),
      archive_cutoff: Date.parse("2026-12-10T15:00:00Z") / 1000,
      wins_humans: [{ ...PEDRO_ROW, username: "caio", display_name: "Caio do Arquivo" }],
    };
    let finishArchive: (() => void) | undefined;
    vi.mocked(getLeaderboard).mockImplementation((season, league, scope) =>
      scope === "republica-archive"
        ? new Promise((resolve) => { finishArchive = () => resolve(archivedRanking); })
        : ordinaryRanking(season, league, scope)
    );
    vi.mocked(listLeagues).mockResolvedValue([{
      id: "liga-arquivada",
      name: "Liga da Mesa Antiga",
      invite_code: "LG-LEGADO",
      created_by: "pedro",
      created_at: 1790000000,
      member_count: 2,
      max_members: 4,
      can_play: true,
      is_owner: true,
      matches_count: 5,
      members: [],
    }]);

    render(
      <LeaderboardModal open={true} onClose={() => {}} currentUsername="pedro" edition="republica" />
    );

    expect(await screen.findByText("Pedro")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Arquivo da República" }));
    expect(getLeaderboard).toHaveBeenCalledWith("all", undefined, "republica-archive");
    expect(getMatchHistory).toHaveBeenCalledWith(undefined, "all", undefined, "republica-archive");
    expect(listLeagues).toHaveBeenCalledWith("republica-archive");
    expect(screen.queryByText("Pedro")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Partidas novas" }));
    await act(async () => { finishArchive?.(); });
    expect(await screen.findByText("Pedro")).toBeInTheDocument();
    expect(screen.queryByText("Caio do Arquivo")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Arquivo da República" }));
    await act(async () => { finishArchive?.(); });
    expect(await screen.findByText("Caio do Arquivo")).toBeInTheDocument();
    expect(screen.getByText(/histórico compartilhado até 10\/12\/2026/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Liga da Mesa Antiga/ }));
    expect(getLeaderboard).toHaveBeenCalledWith("all", "liga-arquivada", "republica-archive");
    expect(getMatchHistory).toHaveBeenCalledWith(undefined, "all", "liga-arquivada", "republica-archive");
    expect(screen.queryByTestId("leaderboard-manage-leagues-btn")).not.toBeInTheDocument();
    expect(screen.queryByText("LG-LEGADO")).not.toBeInTheDocument();
  });

  test("explica quando o arquivo compartilhado ainda está em preparação", async () => {
    const user = userEvent.setup();
    const ordinaryRanking = vi.mocked(getLeaderboard).getMockImplementation()!;
    vi.mocked(getLeaderboard).mockImplementation((season, league, scope) =>
      scope === "republica-archive"
        ? Promise.reject({ response: { status: 503 } })
        : ordinaryRanking(season, league, scope)
    );

    render(<LeaderboardModal open={true} onClose={() => {}} edition="republica" />);
    await user.click(screen.getByRole("button", { name: "Arquivo da República" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "O Arquivo da República ainda está em preparação."
    );
    expect(screen.queryByText("Pedro")).not.toBeInTheDocument();
  });

  test("renders seasonal multi-rankings (humans, +AIs, points, titles) and match history with award badges", async () => {
    const user = userEvent.setup();
    render(
      <LeaderboardModal open={true} onClose={() => {}} currentUsername="pedro" />
    );

    // Tab 1: Vitórias (Humanos)
    expect(await screen.findByText("Pedro")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Arquivo da República" })).not.toBeInTheDocument();
    expect(screen.getAllByTestId("player-avatar").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("80%")).toBeInTheDocument();
    expect(screen.queryByText("Creitu")).not.toBeInTheDocument();

    // Season selector displays seasons and triggers refetch on change
    const season1Btn = screen.getByRole("button", { name: /Temporada 1 \(2027\)/i });
    await user.click(season1Btn);
    expect(vi.mocked(getLeaderboard)).toHaveBeenCalledWith("season_1");
    expect(vi.mocked(getMatchHistory)).toHaveBeenCalledWith(undefined, "season_1");

    // Tab 2: Vitórias (+ IAs) shows bots with IA badge
    await user.click(screen.getByRole("tab", { name: /Vitórias \(\+ IAs\)/i }));
    expect(await screen.findByText("Creitu")).toBeInTheDocument();
    expect(screen.getByText(/🤖 IA/i)).toBeInTheDocument();

    // Tab 3: Pontos Corridos shows total VP and avg VP
    await user.click(screen.getByRole("tab", { name: /Pontos Corridos/i }));
    expect(await screen.findByText("74")).toBeInTheDocument();
    expect(screen.getByText("46")).toBeInTheDocument();
    expect(screen.getByText("9.2")).toBeInTheDocument();

    // Tab 4: Títulos re-sorts dynamically when switching to Maior Exército
    await user.click(screen.getByRole("tab", { name: /Títulos/i }));
    let rows = screen.getAllByRole("row");
    expect(within(rows[1]).getByText("Creitu")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Maior Exército/i }));
    rows = screen.getAllByRole("row");
    // Pedro has 3 Largest Army titles vs Creitu's 1 -> Pedro moves to #1
    expect(within(rows[1]).getByText("Pedro")).toBeInTheDocument();

    // Tab 5: Histórico shows AI wins and Longest Road / Largest Army icons
    await user.click(screen.getByRole("tab", { name: /Histórico de Partidas/i }));
    const creituEntries = await screen.findAllByText(/Creitu/i);
    expect(creituEntries.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByLabelText("Maior Estrada")).toBeInTheDocument();
    expect(screen.getByLabelText("Maior Exército")).toBeInTheDocument();
  });

  test("switches between Global Ranking and a League ranking and supports creating a new league", async () => {
    const user = userEvent.setup();
    const foundersLeague: LeagueSummary = {
      id: "league-founders",
      name: "Liga João & Angelin",
      invite_code: "LG-AB12CD",
      created_by: "pedro",
      created_at: 1790000000,
      member_count: 2,
      max_members: 4,
      can_play: true,
      is_owner: true,
      matches_count: 5,
      members: [
        { username: "pedro", display_name: "Pedro", role: "OWNER" },
        { username: "angelin", display_name: "Angelin", role: "OWNER" },
      ],
    };
    const createdLeague: LeagueSummary = {
      id: "league-4",
      name: "Mesa dos 4",
      invite_code: "LG-998877",
      created_by: "pedro",
      created_at: 1790000100,
      member_count: 3,
      max_members: 4,
      can_play: true,
      is_owner: true,
      matches_count: 0,
      members: [
        { username: "pedro", display_name: "Pedro", role: "OWNER" },
        { username: "angelin", display_name: "Angelin", role: "MEMBER" },
        { username: "amigo1", display_name: "Amigo 1", role: "MEMBER" },
      ],
    };
    vi.mocked(listLeagues).mockResolvedValue([foundersLeague]);
    vi.mocked(createLeague).mockResolvedValue(createdLeague);

    render(
      <LeaderboardModal open={true} onClose={() => {}} currentUsername="pedro" />
    );

    const leagueBtn = await screen.findByTestId(
      "leaderboard-scope-league-league-founders"
    );
    await user.click(leagueBtn);

    expect(vi.mocked(getLeaderboard)).toHaveBeenCalledWith(
      expect.anything(),
      "league-founders"
    );
    expect(vi.mocked(getMatchHistory)).toHaveBeenCalledWith(
      undefined,
      expect.anything(),
      "league-founders"
    );
    expect(
      screen.getByTestId("leaderboard-selected-league-card")
    ).toHaveTextContent("LG-AB12CD");

    // Open league manager and create a new league
    await user.click(screen.getByTestId("leaderboard-manage-leagues-btn"));
    await user.type(screen.getByTestId("new-league-name-input"), "Mesa dos 4");
    await user.type(
      screen.getByTestId("new-league-members-input"),
      "angelin, amigo1"
    );
    await user.click(screen.getByTestId("create-league-submit-btn"));

    expect(createLeague).toHaveBeenCalledWith({
      name: "Mesa dos 4",
      memberUsernames: ["angelin", "amigo1"],
    });
    expect(
      await screen.findByTestId("leaderboard-scope-league-league-4")
    ).toBeInTheDocument();
  });
});
