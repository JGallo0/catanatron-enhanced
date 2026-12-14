import os
import random

import pytest
import json
from catanatron import Color, Game, RandomPlayer
from catanatron.models.coordinate_system import Direction, UNIT_VECTORS
from catanatron.models import map as map_module
from catanatron.models.spiral import spiral_land_coordinates
from catanatron.serialization import SCHEMA_VERSION
from catanatron.web import create_app
from catanatron.web.models import (
    db,
    StoredAction,
    StoredGame,
    get_game_state,
    upsert_game_state,
)


@pytest.fixture
def app():
    """Create and configure a new app instance for each test."""
    database_url = os.environ.get(
        "CATANATRON_TEST_DATABASE_URL",
        "sqlite:///:memory:",
    )
    app = create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": database_url,
            "SECRET_KEY": "test",
        }
    )

    with app.app_context():
        db.create_all()

    yield app

    with app.app_context():
        db.session.remove()
        db.drop_all()


@pytest.fixture
def client(app):
    """A test client for the app."""
    return app.test_client()


def test_trade_proposer_can_cancel_while_bot_is_responding(client):
    from catanatron.web.players import WebHumanPlayer
    from catanatron.models.enums import Action, ActionType
    from catanatron.state_functions import player_freqdeck_add
    from unittest.mock import patch

    game = Game([WebHumanPlayer(Color.RED), RandomPlayer(Color.BLUE)], seed=42)
    while game.state.is_initial_build_phase:
        game.execute(game.playable_actions[0])
    with patch("catanatron.apply_action.roll_dice", return_value=(2, 3)):
        while game.state.current_color() != Color.RED:
            color = game.state.current_color()
            game.execute(Action(color, ActionType.ROLL, None))
            game.execute(Action(color, ActionType.END_TURN, None))
        game.execute(Action(Color.RED, ActionType.ROLL, None))
    player_freqdeck_add(game.state, Color.RED, [2, 0, 0, 0, 0])
    game.execute(Action(Color.RED, ActionType.OFFER_TRADE, (1, 0, 0, 0, 0, 0, 1, 0, 0, 0)))
    assert game.state.current_player().is_bot
    with client.application.app_context():
        upsert_game_state(game)
    response = client.post(f"/api/games/{game.id}/actions", json=["RED", "CANCEL_TRADE", None])
    assert response.status_code == 200
    state = response.get_json()
    assert state["current_color"] == "RED"
    assert state["current_prompt"] == "PLAY_TURN"
    assert state["action_records"][-1][0][1] == "CANCEL_TRADE"



def test_trade_auto_decline_is_seat_scoped_and_records_each_response(client):
    from catanatron.models.enums import Action, ActionType
    from catanatron.state_functions import player_freqdeck_add
    from catanatron.web.players import WebHumanPlayer
    from unittest.mock import patch

    game = Game(
        [WebHumanPlayer(color) for color in (Color.RED, Color.BLUE, Color.WHITE)],
        seed=42,
    )
    while game.state.is_initial_build_phase:
        game.execute(game.playable_actions[0])
    with patch("catanatron.apply_action.roll_dice", return_value=(2, 3)):
        while game.state.current_color() != Color.RED:
            color = game.state.current_color()
            game.execute(Action(color, ActionType.ROLL, None))
            game.execute(Action(color, ActionType.END_TURN, None))
        game.execute(Action(Color.RED, ActionType.ROLL, None))
    player_freqdeck_add(game.state, Color.RED, [3, 0, 0, 0, 0])
    for color in (Color.BLUE, Color.WHITE):
        player_freqdeck_add(game.state, color, [0, 3, 0, 0, 0])
    responders = [color.value for color in game.state.colors if color != Color.RED]
    first, second = responders
    with client.application.app_context():
        upsert_game_state(game, seat_metadata_by_color={
            color.value: {"player_key": "HUMAN", "seat_token": f"token-{color.value}"}
            for color in game.state.colors
        })
    base = f"/api/games/{game.id}"
    setting = f"{base}/trade-preferences"
    first_headers = {"X-Seat-Token": f"token-{first}"}
    second_headers = {"X-Seat-Token": f"token-{second}"}
    proposer_headers = {"X-Seat-Token": "token-RED"}
    offer = ["RED", "OFFER_TRADE", [1, 0, 0, 0, 0, 0, 1, 0, 0, 0]]

    assert client.patch(setting, json={"color": first, "auto_decline": True}, headers=second_headers).status_code == 403
    assert client.patch(setting, json={"color": first, "auto_decline": "true"}, headers=first_headers).status_code == 400
    enabled = client.patch(setting, json={"color": second, "auto_decline": True}, headers=second_headers)
    assert enabled.status_code == 200
    assert enabled.get_json()["trade_auto_decline_colors"] == [second]
    refreshed = client.get(
        f"{base}/states/latest",
        query_string={
            "since_index": enabled.get_json()["state_index"],
            "trade_auto_decline": "",
        },
    ).get_json()
    assert refreshed["trade_auto_decline_colors"] == [second]
    assert refreshed["state_index"] == enabled.get_json()["state_index"]

    pending = client.post(f"{base}/actions", json=offer, headers=proposer_headers).get_json()
    assert pending["current_color"] == first
    assert pending["current_prompt"] == "DECIDE_TRADE"
    accept = next(action for action in pending["current_playable_actions"] if action[1] == "ACCEPT_TRADE")
    ready = client.post(f"{base}/actions", json=accept, headers=first_headers).get_json()
    assert [r[0][:2] for r in ready["action_records"][-3:]] == [
        ["RED", "OFFER_TRADE"], [first, "ACCEPT_TRADE"], [second, "REJECT_TRADE"]
    ]
    assert ready["current_prompt"] == "DECIDE_ACCEPTEES"
    assert [a[2][10] for a in ready["current_playable_actions"] if a[1] == "CONFIRM_TRADE"] == [first]

    client.post(f"{base}/actions", json=["RED", "CANCEL_TRADE", None], headers=proposer_headers)
    waiting = client.post(f"{base}/actions", json=offer, headers=proposer_headers).get_json()
    assert waiting["current_color"] == first
    declined = client.patch(setting, json={"color": first, "auto_decline": True}, headers=first_headers).get_json()
    assert [r[0][:2] for r in declined["action_records"][-2:]] == [
        [first, "REJECT_TRADE"], [second, "REJECT_TRADE"]
    ]
    assert declined["current_prompt"] == "PLAY_TURN"
    stale = client.post(f"{base}/actions", json=accept, headers=first_headers)
    assert stale.status_code == 409
    assert client.get(f"{base}/states/latest").get_json()["state_index"] == declined["state_index"]

    client.patch(setting, json={"color": first, "auto_decline": False}, headers=first_headers)
    next_offer = client.post(f"{base}/actions", json=offer, headers=proposer_headers).get_json()
    assert next_offer["current_color"] == first
    assert next_offer["current_prompt"] == "DECIDE_TRADE"

def test_post_game_endpoint(client):
    """Test creating a new game."""
    response = client.post("/api/games", json={"players": ["R", "R"]})
    assert response.status_code == 200
    data = json.loads(response.data)
    assert "game_id" in data
    # Further check: Ensure the game was actually created in the db
    with client.application.app_context():
        assert db.session.get(StoredGame, data["game_id"]) is not None


@pytest.mark.parametrize("from_room", [False, True], ids=["direct", "room"])
@pytest.mark.parametrize("map_template", ["BASE", "MINI", "TOURNAMENT"])
def test_new_game_number_layout(client, monkeypatch, from_room, map_template):
    layouts = []
    base_corners = [
        tuple(2 * axis for axis in UNIT_VECTORS[direction]) for direction in Direction
    ]
    for seed in (0, 1):
        monkeypatch.setattr(map_module, "random", random.Random(seed))
        if from_room:
            room_response = client.post(
                "/api/rooms",
                json={
                    "host_name": "Ana",
                    "players": ["HUMAN", "R"],
                    "map_template": map_template,
                },
            )
            assert room_response.status_code == 200
            room = room_response.get_json()
            response = client.post(
                f"/api/rooms/{room['room_code']}/start",
                json={"token": room["seat_token"]},
            )
        else:
            response = client.post(
                "/api/games", json={"players": ["R", "R"], "map_template": map_template}
            )
        assert response.status_code == 200
        with client.application.app_context():
            game = get_game_state(response.get_json()["game_id"])
            board_map = game.state.board.map
            if map_template == "BASE":
                matching_corners = [
                    corner
                    for corner in base_corners
                    if [
                        board_map.land_tiles[coord].number
                        for coord in spiral_land_coordinates(board_map.tiles, corner)
                        if board_map.land_tiles[coord].resource is not None
                    ] == map_module.BASE_NUMBERS_IN_SPIRAL_ORDER
                ]
                assert len(matching_corners) == 1
                layouts.append(matching_corners[0])
            elif map_template == "MINI":
                layouts.append([
                    board_map.land_tiles[coord].number
                    for coord in spiral_land_coordinates(board_map.tiles, (1, -1, 0))
                    if board_map.land_tiles[coord].resource is not None
                ])
            else:
                layouts.append([
                    (coord, tile.resource, tile.number)
                    for coord, tile in sorted(board_map.land_tiles.items())
                ])

    if map_template == "TOURNAMENT":
        assert layouts[0] == layouts[1]
    else:
        assert layouts[0] != layouts[1]


def test_post_game_endpoint_accepts_custom_config(client):
    response = client.post(
        "/api/games",
        json={
            "players": ["W", "CATANATRON"],
            "map_template": "MINI",
            "vps_to_win": 15,
            "discard_limit": 12,
            "friendly_robber": True,
        },
    )
    assert response.status_code == 200
    data = json.loads(response.data)

    with client.application.app_context():
        game = get_game_state(data["game_id"])
        assert game.friendly_robber is True

    state_response = client.get(f"/api/games/{data['game_id']}/states/latest")
    assert state_response.status_code == 200
    state_data = json.loads(state_response.data)
    land_tiles = [
        tile for tile in state_data["tiles"] if tile["tile"]["type"] != "WATER"
    ]
    assert len(land_tiles) == 7


def test_post_game_endpoint_rejects_invalid_config(client):
    response = client.post(
        "/api/games",
        json={
            "players": ["R"],
            "map_template": "INVALID",
            "vps_to_win": 25,
            "discard_limit": 2,
        },
    )
    assert response.status_code == 400


def test_get_game_endpoint(client):
    """Test retrieving a specific game state."""
    # First, create a game to retrieve
    post_response = client.post("/api/games", json={"players": ["R", "R"]})
    game_id = json.loads(post_response.data)["game_id"]

    # Retrieve the initial state (state_index 0)
    response = client.get(f"/api/games/{game_id}/states/0")
    assert response.status_code == 200
    data = json.loads(response.data)
    assert "nodes" in data
    assert "edges" in data
    assert data["is_initial_build_phase"] is True
    assert data["winning_color"] is None


def test_get_latest_game_endpoint(client):
    """Test retrieving the latest game state."""
    post_response = client.post("/api/games", json={"players": ["R", "R"]})
    game_id = json.loads(post_response.data)["game_id"]

    response = client.get(f"/api/games/{game_id}/states/latest")
    assert response.status_code == 200
    data = json.loads(response.data)
    assert "nodes" in data
    assert "edges" in data
    assert data["is_initial_build_phase"] is True
    assert data["winning_color"] is None


def test_get_game_not_found(client):
    """Test retrieving a non-existent game."""
    response = client.get("/api/games/nonexistentgameid/states/0")
    assert response.status_code == 404


def test_post_action_bot_turn(client):
    """Test posting an action when it's a bot's turn."""
    # Create a game with at least one bot (RANDOM is a bot)
    post_response = client.post("/api/games", json={"players": ["R", "HUMAN"]})
    assert post_response.status_code == 200
    game_id = json.loads(post_response.data)["game_id"]

    data_before_res = client.get(f"/api/games/{game_id}/states/latest")
    data_before = json.loads(data_before_res.data)

    after_action_res = client.post(f"/api/games/{game_id}/actions", json={})
    assert after_action_res.status_code == 200
    data_after = json.loads(after_action_res.data)

    # Check if game state progressed, e.g., turn changed or actions list grew
    assert len(data_after["action_records"]) > len(data_before["action_records"])


def test_repeated_bot_actions_advance_latest_state(client):
    """Latest state should keep advancing across persisted bot turns."""
    post_response = client.post("/api/games", json={"players": ["R", "R"]})
    assert post_response.status_code == 200
    game_id = json.loads(post_response.data)["game_id"]

    latest_before = json.loads(client.get(f"/api/games/{game_id}/states/latest").data)
    first_tick = json.loads(client.post(f"/api/games/{game_id}/actions", json={}).data)
    second_tick = json.loads(client.post(f"/api/games/{game_id}/actions", json={}).data)
    latest_after = json.loads(client.get(f"/api/games/{game_id}/states/latest").data)

    assert first_tick["state_index"] == latest_before["state_index"] + 1
    assert second_tick["state_index"] == first_tick["state_index"] + 1
    assert len(second_tick["action_records"]) == len(first_tick["action_records"]) + 1
    assert latest_after["state_index"] == second_tick["state_index"]
    assert latest_after["action_records"] == second_tick["action_records"]


def test_database_roundtrips_preserve_rng_state_and_continuation(client):
    """Persisted games must resume the same random stream after every load.

    The stream used to survive because the Game was pickled. It now survives
    because it is in the document, so this reloads from the database on every
    tick and checks the game never diverges from one that was never saved.
    """

    def make_players():
        return [RandomPlayer(Color.RED), RandomPlayer(Color.BLUE)]

    persisted_game = Game(make_players(), seed=123)
    uninterrupted_game = Game(make_players(), seed=123)

    with client.application.app_context():
        upsert_game_state(persisted_game)

        for _ in range(25):
            restored_game = get_game_state(persisted_game.id)

            assert restored_game.random is restored_game.state.random
            assert (
                restored_game.state.random.getstate()
                == uninterrupted_game.state.random.getstate()
            )

            restored_game.play_tick()
            uninterrupted_game.play_tick()
            upsert_game_state(restored_game)

    assert [str(r.action) for r in restored_game.state.action_records] == [
        str(r.action) for r in uninterrupted_game.state.action_records
    ]


def test_mcts_analysis_endpoint(client):
    """Test the MCTS analysis endpoint."""
    post_response = client.post("/api/games", json={"players": ["R", "R"]})
    game_id = json.loads(post_response.data)["game_id"]

    # Request MCTS analysis for the latest state
    response = client.get(f"/api/games/{game_id}/states/latest/mcts-analysis")
    assert response.status_code == 200
    data = json.loads(response.data)
    assert data["success"] is True
    assert "probabilities" in data
    # Further checks on probabilities structure if known
    assert len(data["probabilities"]) == 2  # For two players


def test_mcts_analysis_game_not_found(client):
    """Test MCTS analysis for a non-existent game."""
    response = client.get("/api/games/nonexistent/states/nonexistent/mcts-analysis")
    assert response.status_code == 400


# Stress test endpoint is simple, just check if it runs
def test_stress_test_endpoint(client):
    response = client.get("/api/stress-test")
    assert response.status_code == 200
    data = json.loads(response.data)
    assert data["winning_color"] is None


# ===== registry-backed players =====
def test_get_players_endpoint_lists_seatable_players(client):
    response = client.get("/api/players")
    assert response.status_code == 200
    payload = json.loads(response.data)

    by_key = {entry["key"]: entry for entry in payload}
    assert {"CATANATRON", "HUMAN", "R", "W", "AB"} <= set(by_key)
    assert by_key["HUMAN"]["is_bot"] is False
    assert by_key["CATANATRON"]["is_bot"] is True
    # friendly labels, not internal class names
    assert by_key["HUMAN"]["name"] == "Human"
    assert by_key["R"]["name"] == "Random"


def test_get_players_endpoint_has_no_duplicate_aliases(client):
    """Two keys for the same class would show twice in the UI dropdown."""
    payload = json.loads(client.get("/api/players").data)
    names = [entry["name"] for entry in payload]
    assert len(names) == len(set(names))


def test_get_players_endpoint_publishes_param_schema(client):
    payload = json.loads(client.get("/api/players").data)
    alphabeta = next(entry for entry in payload if entry["key"] == "AB")
    depth = next(param for param in alphabeta["params"] if param["name"] == "depth")
    assert depth["type"] == "int"
    assert depth["default"] == 2


def test_post_game_accepts_params_in_a_player_spec(client):
    response = client.post(
        "/api/games", json={"players": ["R", "AB:depth=1:prunning=true"]}
    )
    assert response.status_code == 200
    game_id = json.loads(response.data)["game_id"]

    with client.application.app_context():
        game = get_game_state(game_id)
        bot = next(
            p for p in game.state.players if type(p).__name__ == "AlphaBetaPlayer"
        )
        assert bot.params.depth == 1
        assert bot.params.prunning is True


def test_post_game_accepts_structured_player_specs(client):
    response = client.post(
        "/api/games",
        json={"players": ["R", {"key": "AB", "params": {"depth": 1}}]},
    )
    assert response.status_code == 200
    game_id = json.loads(response.data)["game_id"]
    with client.application.app_context():
        game = get_game_state(game_id)
        bot = next(
            p for p in game.state.players if type(p).__name__ == "AlphaBetaPlayer"
        )
        assert bot.params.depth == 1


def test_post_game_rejects_unknown_player_with_400(client):
    response = client.post("/api/games", json={"players": ["R", "NOSUCHBOT"]})
    assert response.status_code == 400


def test_post_game_rejects_unknown_param_with_400(client):
    response = client.post("/api/games", json={"players": ["R", "AB:dpeth=3"]})
    assert response.status_code == 400


# ===== spectator and seat views =====
def _play_a_while(client, game_id, ticks=30):
    for _ in range(ticks):
        client.post(f"/api/games/{game_id}/actions", json={})
    return json.loads(client.get(f"/api/games/{game_id}/states/latest").data)


def test_the_browser_sees_every_hand_by_default(client):
    """The spectator's view: this is a local app, and watching bots play is
    the point."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    data = _play_a_while(client, game_id)
    assert "P0_WOOD_IN_HAND" in data["player_state"]
    assert "P1_WOOD_IN_HAND" in data["player_state"]


def test_asking_for_a_seat_hides_the_other_hands(client):
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    _play_a_while(client, game_id)
    data = json.loads(client.get(f"/api/games/{game_id}/states/latest?as=RED").data)

    mine = data["colors"].index("RED")
    theirs = (mine + 1) % len(data["colors"])
    assert f"P{mine}_WOOD_IN_HAND" in data["player_state"]
    assert f"P{theirs}_WOOD_IN_HAND" not in data["player_state"]
    assert f"P{theirs}_NUM_RESOURCES_IN_HAND" in data["player_state"]


def test_asking_for_a_seat_that_is_not_playing_is_a_400(client):
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    response = client.get(f"/api/games/{game_id}/states/latest?as=ORANGE")
    assert response.status_code == 400


# ===== persistence: one document, plus what happened =====
def test_game_row_is_json_only(client):
    """The stored game must be plain JSON, with players kept as specs."""
    response = client.post("/api/games", json={"players": ["R", "CATANATRON"]})
    game_id = json.loads(response.data)["game_id"]

    with client.application.app_context():
        row = db.session.get(StoredGame, game_id)
        assert not hasattr(row, "pickle_data")
        document = json.loads(row.base_state)
        assert document["schema_version"] == SCHEMA_VERSION

        # Seating order is shuffled by State.__init__, so compare by key.
        specs = json.loads(row.player_specs)
        by_key = {spec["key"]: spec["params"] for spec in specs}
        assert set(by_key) == {"R", "CATANATRON"}
        assert by_key["R"] == {}
        assert by_key["CATANATRON"] == {
            "depth": 2,
            "prunning": True,
            "value_fn": "base",
            "epsilon": None,
        }


def test_player_specs_stay_aligned_with_seating_order(client):
    """Specs are stored in seating order, which State.__init__ shuffles."""
    response = client.post("/api/games", json={"players": ["R", "CATANATRON"]})
    game_id = json.loads(response.data)["game_id"]

    with client.application.app_context():
        row = db.session.get(StoredGame, game_id)
        specs = json.loads(row.player_specs)
        colors = json.loads(row.base_state)["colors"]

        game = get_game_state(game_id)
        expected = {
            "R": "RandomPlayer",
            "CATANATRON": "Catanatron",
        }
        for spec, color, player in zip(specs, colors, game.state.players):
            assert player.color.value == color
            assert type(player).__name__ == expected[spec["key"]]


def test_game_survives_a_full_database_round_trip(client):
    """Play some ticks, reload from the database, keep playing."""
    response = client.post("/api/games", json={"players": ["R", "R"]})
    game_id = json.loads(response.data)["game_id"]

    for _ in range(12):
        assert client.post(f"/api/games/{game_id}/actions").status_code == 200

    with client.application.app_context():
        game = get_game_state(game_id)
        assert len(game.state.action_records) == 12
        assert game.playable_actions

    assert client.post(f"/api/games/{game_id}/actions").status_code == 200
    with client.application.app_context():
        assert len(get_game_state(game_id).state.action_records) == 13


def test_one_row_per_game_and_one_small_row_per_action(client):
    """The whole point: a game is a document plus a log, not a document per
    tick."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    for _ in range(40):
        client.post(f"/api/games/{game_id}/actions", json={})

    with client.application.app_context():
        games = db.session.query(StoredGame).filter_by(uuid=game_id).all()
        actions = db.session.query(StoredAction).filter_by(uuid=game_id).all()
        assert len(games) == 1, "one row, however long the game runs"
        assert len(actions) == games[0].head_index == 40

        documents = len(games[0].base_state)
        log = sum(len(a.payload) for a in actions)
        assert log < documents / 4, (
            f"the log should be small next to one document "
            f"(log {log}B vs document {documents}B)"
        )


def test_an_earlier_state_is_replayed_not_stored(client):
    """Historical states are derived, and must match what the game really
    looked like at that point."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]

    seen = []
    for _ in range(20):
        payload = json.loads(client.post(f"/api/games/{game_id}/actions", json={}).data)
        seen.append(payload)

    for snapshot in seen[:-1]:  # every state but the live one
        index = snapshot["state_index"]
        replayed = json.loads(client.get(f"/api/games/{game_id}/states/{index}").data)
        assert replayed["action_records"] == snapshot["action_records"]
        assert replayed["player_state"] == snapshot["player_state"]
        assert replayed["current_color"] == snapshot["current_color"]


def test_saving_the_same_state_twice_adds_nothing(client):
    """The old upsert was an unconditional insert, so re-saving an unchanged
    game duplicated its whole document."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]

    with client.application.app_context():
        game = get_game_state(game_id)
        for _ in range(3):
            upsert_game_state(game)
        assert db.session.query(StoredGame).filter_by(uuid=game_id).count() == 1
        assert db.session.query(StoredAction).filter_by(uuid=game_id).count() == 0


def test_the_latest_state_is_read_not_replayed(client):
    """Nearly every request wants the current state, so it must not cost a
    replay of the whole game."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    for _ in range(12):
        client.post(f"/api/games/{game_id}/actions", json={})

    with client.application.app_context():
        live = get_game_state(game_id)
        db.session.query(StoredAction).filter_by(uuid=game_id).delete()
        db.session.commit()

        without_a_log = get_game_state(game_id)
        assert len(without_a_log.state.action_records) == len(live.state.action_records)
        assert without_a_log.state.random.getstate() == live.state.random.getstate()


def test_a_truncated_log_is_an_error_not_a_wrong_state(client):
    """Replaying over a hole would quietly hand back a state the game never
    had."""
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    for _ in range(12):
        client.post(f"/api/games/{game_id}/actions", json={})

    with client.application.app_context():
        db.session.query(StoredAction).filter(
            StoredAction.uuid == game_id, StoredAction.index == 4
        ).delete()
        db.session.commit()

    assert client.get(f"/api/games/{game_id}/states/8").status_code == 500


def test_a_state_the_game_never_reached_is_404(client):
    game_id = json.loads(client.post("/api/games", json={"players": ["R", "R"]}).data)[
        "game_id"
    ]
    client.post(f"/api/games/{game_id}/actions", json={})
    assert client.get(f"/api/games/{game_id}/states/99").status_code == 404


def test_human_seat_is_not_a_bot_after_reload(client):
    response = client.post("/api/games", json={"players": ["HUMAN", "CATANATRON"]})
    game_id = json.loads(response.data)["game_id"]
    with client.application.app_context():
        game = get_game_state(game_id)
        assert [p.is_bot for p in game.state.players].count(False) == 1


def test_latest_state_no_store_and_since_index_fast_path(client):
    response = client.post("/api/games", json={"players": ["R", "R"]})
    assert response.status_code == 200
    game_id = json.loads(response.data)["game_id"]

    res = client.get(f"/api/games/{game_id}/states/latest")
    assert res.status_code == 200
    assert "no-store" in res.headers.get("Cache-Control", "")
    initial = json.loads(res.data)
    head_idx = initial["state_index"]

    unchanged_res = client.get(
        f"/api/games/{game_id}/states/latest?since_index={head_idx}&taken="
    )
    assert unchanged_res.status_code == 200
    assert "no-store" in unchanged_res.headers.get("Cache-Control", "")
    assert json.loads(unchanged_res.data) == {
        "unchanged": True,
        "edition": "ilha",
        "state_index": head_idx,
    }

    tick = json.loads(client.post(f"/api/games/{game_id}/actions", json={}).data)
    assert tick["state_index"] == head_idx + 1

    changed_res = client.get(
        f"/api/games/{game_id}/states/latest?since_index={head_idx}&taken="
    )
    assert changed_res.status_code == 200
    changed_data = json.loads(changed_res.data)
    assert changed_data.get("unchanged") is not True
    assert changed_data["state_index"] == head_idx + 1
    assert isinstance(changed_data.get("tiles"), list)


def test_post_match_uncapped_vp_and_dev_cards_in_api_and_points_ranking(client):
    """A player who overshoots 10 VP (e.g. 9 VP including a secret VP card + Largest Army +2 = 11 VP)
    must have 11 VP recorded in match history & points ranking, and opponents must receive
    the winner's 11 ACTUAL_VICTORY_POINTS plus all revealed dev cards on the victory state."""
    from catanatron.state_functions import play_dev_card, player_key
    from catanatron.web.models import (
        StoredGame,
        StoredMatchParticipant,
        get_leaderboard_bundle,
        record_completed_match,
        register_user,
        upsert_game_state,
    )

    with client.application.app_context():
        register_user("joao", "1234", "João")
        register_user("angelin", "1234", "Angelin")

    res = client.post("/api/games", json={"players": ["HUMAN", "HUMAN"]})
    assert res.status_code == 200
    game_id = json.loads(res.data)["game_id"]

    with client.application.app_context():
        game = get_game_state(game_id)
        red_color, blue_color = game.state.colors[0], game.state.colors[1]
        red_key = player_key(game.state, red_color)
        blue_key = player_key(game.state, blue_color)

        stored = db.session.get(StoredGame, game_id)
        stored.seat_metadata_json = json.dumps(
            {
                red_color.value: {
                    "color": red_color.value,
                    "seat_kind": "USER",
                    "username": "joao",
                    "player_key": "HUMAN",
                    "display_name": "João",
                },
                blue_color.value: {
                    "color": blue_color.value,
                    "seat_kind": "USER",
                    "username": "angelin",
                    "player_key": "HUMAN",
                    "display_name": "Angelin",
                },
            }
        )
        db.session.commit()

        # RED has 8 public VP + 1 secret VP card = 9 actual VP, plus 2 played knights + 1 knight & 1 monopoly in hand
        ps = game.state.player_state
        ps[f"{red_key}_VICTORY_POINTS"] = 8
        ps[f"{red_key}_ACTUAL_VICTORY_POINTS"] = 9
        ps[f"{red_key}_VICTORY_POINT_IN_HAND"] = 1
        ps[f"{red_key}_MONOPOLY_IN_HAND"] = 1
        ps[f"{red_key}_KNIGHT_IN_HAND"] = 1
        ps[f"{red_key}_PLAYED_KNIGHT"] = 2

        # BLUE has 6 public VP + 2 secret VP cards = 8 actual VP
        ps[f"{blue_key}_VICTORY_POINTS"] = 6
        ps[f"{blue_key}_ACTUAL_VICTORY_POINTS"] = 8
        ps[f"{blue_key}_VICTORY_POINT_IN_HAND"] = 2
        ps[f"{blue_key}_YEAR_OF_PLENTY_IN_HAND"] = 1

        # RED plays 3rd Knight -> Largest Army (+2) -> 9 + 2 = 11 actual VP!
        play_dev_card(game.state, red_color, "KNIGHT")
        assert game.winning_color() == red_color
        upsert_game_state(game)
        match = record_completed_match(game)
        assert match is not None

        rows = (
            db.session.query(StoredMatchParticipant)
            .filter_by(game_id=game_id)
            .all()
        )
        by_user = {r.username: r for r in rows}
        assert by_user["joao"].victory_points == 11
        assert by_user["joao"].has_largest_army is True
        assert by_user["angelin"].victory_points == 8

        bundle = get_leaderboard_bundle()
        points_by_user = {r["username"]: r for r in bundle["points"]}
        assert points_by_user["joao"]["total_vp"] == 11
        assert points_by_user["angelin"]["total_vp"] == 8

    # Query latest state from BLUE's perspective: must still reveal RED's 11 VP and dev cards
    state_res = client.get(
        f"/api/games/{game_id}/states/latest",
        headers={"X-Catan-Seat-Color": blue_color.value},
    )
    assert state_res.status_code == 200
    view = json.loads(state_res.data)
    assert view["winning_color"] == red_color.value
    assert view["player_state"][f"{red_key}_ACTUAL_VICTORY_POINTS"] == 11
    assert view["player_state"][f"{red_key}_VICTORY_POINT_IN_HAND"] == 1
    assert view["player_state"][f"{red_key}_MONOPOLY_IN_HAND"] == 1
    assert view["player_state"][f"{blue_key}_ACTUAL_VICTORY_POINTS"] == 8
    assert view["player_state"][f"{blue_key}_VICTORY_POINT_IN_HAND"] == 2
    assert view["player_state"][f"{blue_key}_YEAR_OF_PLENTY_IN_HAND"] == 1
