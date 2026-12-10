import os
import time
import pytest

from catanatron.web import create_app
from catanatron.web.models import (
    TAKEOVER_TIMEOUT_SECONDS,
    db,
    get_disconnected_human_seats,
)


@pytest.fixture
def app():
    database_url = os.environ.get("CATANATRON_TEST_DATABASE_URL", "sqlite:///:memory:")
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
    return app.test_client()


def _create_two_human_one_bot_match(client):
    # Create room: RED (host), BLUE (human friend), ORANGE (bot)
    r_create = client.post(
        "/api/rooms",
        json={
            "host_name": "Ana",
            "players": ["HUMAN", "HUMAN", "F"],
            "map_template": "BASE",
            "vps_to_win": 10,
            "discard_limit": 7,
            "friendly_robber": False,
        },
    )
    assert r_create.status_code == 200
    created = r_create.get_json()
    room_code = created["room_code"]
    host_token = created["seat_token"]

    # Second human joins BLUE
    r_join = client.post(
        f"/api/rooms/{room_code}/join",
        json={"player_name": "Bruno", "preferred_color": "BLUE"},
    )
    assert r_join.status_code == 200
    friend_token = r_join.get_json()["seat_token"]

    # Start match
    r_start = client.post(
        f"/api/rooms/{room_code}/start",
        json={"token": host_token},
    )
    assert r_start.status_code == 200
    game_id = r_start.get_json()["game_id"]
    return room_code, game_id, host_token, friend_token


def test_any_human_can_pause_and_save_blocks_actions_and_prevents_takeover(client):
    room_code, game_id, host_token, friend_token = _create_two_human_one_bot_match(
        client
    )

    # Non-host human (Bruno on BLUE) saves and pauses the match
    r_pause = client.post(
        f"/api/games/{game_id}/pause",
        json={"color": "BLUE", "seat_token": friend_token},
    )
    assert r_pause.status_code == 200
    pause_data = r_pause.get_json()
    assert pause_data["ok"] is True
    assert pause_data["room_code"] == room_code
    assert pause_data["state"]["is_paused"] is True
    assert pause_data["state"]["paused_by"] == "Bruno"
    assert pause_data["room"]["status"] == "PAUSED"
    assert pause_data["room"]["all_humans_present"] is False

    # Polling state with paused=0 returns full state (not unchanged) so other players immediately notice pause
    r_poll = client.get(
        f"/api/games/{game_id}/states/latest?since_index=0&paused=0"
    )
    assert r_poll.status_code == 200
    poll_json = r_poll.get_json()
    assert poll_json.get("unchanged") is not True
    assert poll_json["is_paused"] is True

    # Polling with paused=1 returns unchanged
    r_poll_same = client.get(
        f"/api/games/{game_id}/states/latest?since_index=0&paused=1"
    )
    assert r_poll_same.status_code == 200
    assert r_poll_same.get_json()["unchanged"] is True

    # Heartbeat reports is_paused=True and does NOT promote anyone to bot
    r_hb = client.post(
        f"/api/games/{game_id}/heartbeat",
        json={"color": "RED", "seat_token": host_token},
    )
    assert r_hb.status_code == 200
    assert r_hb.get_json()["is_paused"] is True
    assert r_hb.get_json()["disconnected_colors"] == []

    # Even far in the future, get_disconnected_human_seats does nothing while paused
    with client.application.app_context():
        promoted = get_disconnected_human_seats(
            game_id, now=int(time.time()) + TAKEOVER_TIMEOUT_SECONDS * 10
        )
        assert promoted == []

    # Any board action (human or bot) is rejected with 409 while paused
    r_act = client.post(f"/api/games/{game_id}/actions", json={})
    assert r_act.status_code == 409


def test_resume_on_board_requires_each_human_to_confirm(client):
    room_code, game_id, host_token, friend_token = _create_two_human_one_bot_match(client)
    pause = client.post(f"/api/games/{game_id}/pause", json={"color": "RED", "seat_token": host_token})
    assert pause.status_code == 200
    url = f"/api/rooms/{room_code}/board-ready"
    assert client.post(url).status_code == 403
    host = {"X-Seat-Token": host_token}
    friend = {"X-Seat-Token": friend_token}
    assert client.get(url, headers=friend).get_json()["ready_colors"] == []
    first = client.post(url, headers=host).get_json()
    assert first["ready_colors"] == ["RED"]
    assert first["room"]["status"] == "PAUSED"
    cancelled = client.delete(url, headers=host).get_json()
    assert cancelled["ready_colors"] == []
    waiting = client.post(url, headers=friend).get_json()
    assert waiting["room"]["status"] == "PAUSED"
    assert waiting["ready_colors"] == ["BLUE"]
    assert client.delete(url, headers=friend).status_code == 200
    assert client.post(url, headers=host).get_json()["ready_colors"] == ["RED"]
    last = client.post(url, headers=friend).get_json()
    assert last["room"]["status"] == "IN_PROGRESS"
    assert last["room"]["game_id"] == game_id
    assert client.post(url, headers=friend).status_code == 200


def test_resume_requires_all_humans_present_and_restores_play(client):
    room_code, game_id, host_token, friend_token = _create_two_human_one_bot_match(
        client
    )

    # Pause the match
    r_pause = client.post(
        f"/api/games/{game_id}/pause",
        json={"color": "RED", "seat_token": host_token},
    )
    assert r_pause.status_code == 200

    # Host enters resume room (GET /api/rooms/<code> touches presence for Ana)
    r_room_host = client.get(
        f"/api/rooms/{room_code}?token={host_token}"
    )
    assert r_room_host.status_code == 200
    room_host = r_room_host.get_json()
    assert room_host["status"] == "PAUSED"
    assert room_host["all_humans_present"] is False
    seats_by_color = {s["color"]: s for s in room_host["seats"]}
    assert seats_by_color["RED"]["resume_present"] is True
    assert seats_by_color["BLUE"]["resume_present"] is False
    assert seats_by_color["ORANGE"]["resume_present"] is True  # bot is always ready

    # Host tries to resume while Bruno is NOT in the room -> blocked with 409
    r_resume_early = client.post(
        f"/api/rooms/{room_code}/resume",
        json={"token": host_token},
    )
    assert r_resume_early.status_code == 409
    assert "Bruno" in r_resume_early.get_json()["description"]

    # Non-host cannot resume even after entering
    r_room_friend = client.get(
        f"/api/rooms/{room_code}?token={friend_token}"
    )
    assert r_room_friend.status_code == 200
    room_friend = r_room_friend.get_json()
    assert room_friend["all_humans_present"] is True

    r_resume_nonhost = client.post(
        f"/api/rooms/{room_code}/resume",
        json={"token": friend_token},
    )
    assert r_resume_nonhost.status_code == 403

    # Host resumes now that ALL humans are present -> 200 and back to IN_PROGRESS
    r_resume_ok = client.post(
        f"/api/rooms/{room_code}/resume",
        json={"token": host_token},
    )
    assert r_resume_ok.status_code == 200
    resumed = r_resume_ok.get_json()
    assert resumed["game_id"] == game_id
    assert resumed["room"]["status"] == "IN_PROGRESS"

    # Match state is no longer paused and accepts normal actions again
    r_state = client.get(f"/api/games/{game_id}/states/latest")
    assert r_state.status_code == 200
    state_json = r_state.get_json()
    assert state_json["is_paused"] is False
    assert len(state_json["current_playable_actions"]) > 0

    first_action = state_json["current_playable_actions"][0]
    r_play = client.post(
        f"/api/games/{game_id}/actions",
        json=first_action,
        headers={"X-Seat-Token": host_token},
    )
    assert r_play.status_code == 200


def test_pause_restores_taken_over_human_and_leave_resume_clears_presence(client):
    room_code, game_id, host_token, friend_token = _create_two_human_one_bot_match(
        client
    )

    # Bruno abandons temporarily (bot takes over BLUE)
    r_abandon = client.post(
        f"/api/games/{game_id}/abandon",
        json={"color": "BLUE", "seat_token": friend_token},
    )
    assert r_abandon.status_code == 200
    assert "BLUE" in r_abandon.get_json()["taken_over_colors"]

    # Ana saves and pauses the match -> BLUE is restored back to HUMAN!
    r_pause = client.post(
        f"/api/games/{game_id}/pause",
        json={"color": "RED", "seat_token": host_token},
    )
    assert r_pause.status_code == 200
    assert r_pause.get_json()["state"]["taken_over_colors"] == []

    # Both enter resume room
    client.get(f"/api/rooms/{room_code}?token={host_token}")
    r_both = client.get(f"/api/rooms/{room_code}?token={friend_token}")
    assert r_both.get_json()["all_humans_present"] is True

    # Bruno leaves the resume room -> presence immediately drops to False
    r_leave = client.post(
        f"/api/rooms/{room_code}/leave-resume",
        json={"token": friend_token},
    )
    assert r_leave.status_code == 200
    assert r_leave.get_json()["room"]["all_humans_present"] is False


def test_nwl2zd_longest_road_recovery_replays_and_pauses_room(client):
    import json
    from catanatron.models.enums import Action, ActionType, BRICK, WOOD
    from catanatron.models.player import Color
    from catanatron.serialization import state_to_json
    from catanatron.state_functions import player_deck_replenish, player_key
    from catanatron.web.models import (
        StoredGame,
        StoredMatch,
        StoredMatchParticipant,
        StoredRoom,
        db,
        ensure_schema_columns,
        get_game_state,
        record_completed_match,
        upsert_game_state,
    )

    u_pomba = client.post(
        "/api/auth/register",
        json={"username": "pomba_rec", "password": "pw1234", "display_name": "pomba"},
    ).get_json()
    u_angelim = client.post(
        "/api/auth/register",
        json={"username": "angelim_rec", "password": "pw1234", "display_name": "Angelim"},
    ).get_json()

    r_create = client.post(
        "/api/rooms",
        json={
            "host_name": "pomba",
            "players": ["HUMAN", "HUMAN", "CATANATRON"],
            "vps_to_win": 5,
        },
        headers={"Authorization": f"Bearer {u_pomba['auth_token']}"},
    )
    assert r_create.status_code == 200
    room_code = r_create.get_json()["room_code"]
    host_token = r_create.get_json()["seat_token"]

    r_join = client.post(
        f"/api/rooms/{room_code}/join",
        json={"player_name": "Angelim"},
        headers={"Authorization": f"Bearer {u_angelim['auth_token']}"},
    )
    assert r_join.status_code == 200

    r_start = client.post(
        f"/api/rooms/{room_code}/start",
        json={"token": host_token},
    )
    assert r_start.status_code == 200
    game_id = r_start.get_json()["game_id"]

    with client.application.app_context():
        # Rename room to NWL2ZD so the one-time recovery targets it
        room = db.session.get(StoredRoom, room_code)
        room.room_code = "NWL2ZD"
        db.session.commit()

        game = get_game_state(game_id)
        # Re-anchor base_state with deterministic resources and seating order [RED, BLUE, ORANGE]
        # so the replay log produces an exact 6-vs-6 road tie with RED's 6th road ending at ORANGE's settlement
        order = list(game.state.colors)
        red_c, blue_c, orange_c = Color.RED, Color.BLUE, Color.ORANGE

        # Give RED and BLUE enough wood/brick for 5 roads each + BLUE 1 settlement so BLUE has 3 base VPs
        for c in (red_c, blue_c):
            player_deck_replenish(game.state, c, WOOD, 8)
            player_deck_replenish(game.state, c, BRICK, 8)
        # Persist updated base_state before executing recorded actions
        stored = db.session.get(StoredGame, game_id)
        stored.base_state = json.dumps(state_to_json(game))
        stored.head_state = stored.base_state
        db.session.commit()

        # Execute initial build phase in game's exact turn order
        init_spots = {
            red_c: [(24, (24, 25)), (12, (12, 13))],
            blue_c: [(45, (45, 46)), (37, (37, 38))],
            orange_c: [(30, (30, 31)), (34, (34, 35))],
        }
        round_idx = {c: 0 for c in order}
        while game.state.is_initial_build_phase:
            curr = game.state.current_color()
            node_id, edge = init_spots[curr][round_idx[curr]]
            game.execute(Action(curr, ActionType.BUILD_SETTLEMENT, node_id), validate_action=False)
            game.execute(Action(curr, ActionType.BUILD_ROAD, edge), validate_action=False)
            round_idx[curr] += 1

        # RED builds 5 more roads ending directly at ORANGE's settlement (node 30) -> 6 continuous roads!
        for edge in [(25, 26), (26, 27), (27, 28), (28, 29), (29, 30)]:
            game.execute(Action(red_c, ActionType.BUILD_ROAD, edge), validate_action=False)
        # BLUE builds 5 more roads -> 6 continuous roads (ties RED at 6, must NOT take Longest Road!)
        for edge in [(46, 48), (48, 49), (49, 50), (50, 51), (51, 52)]:
            game.execute(Action(blue_c, ActionType.BUILD_ROAD, edge), validate_action=False)

        upsert_game_state(game)
        assert game.winning_color() is None
        assert game.state.board.road_color == red_c
        assert game.state.board.road_lengths[red_c] == 6
        assert game.state.board.road_lengths[blue_c] == 6

        # Now simulate the buggy historical DB state before the Longest Road fix:
        # RED miscounted as 5, BLUE wrongly stole Longest Road (+2 VP -> 5 VP = premature win!)
        buggy_doc = state_to_json(game)
        red_k = player_key(game.state, red_c)
        blue_k = player_key(game.state, blue_c)
        buggy_doc["board"]["road_lengths"]["RED"] = 5
        buggy_doc["board"]["road_color"] = "BLUE"
        buggy_doc["board"]["road_length"] = 6
        buggy_doc["player_state"][f"{red_k}_LONGEST_ROAD_LENGTH"] = 5
        buggy_doc["player_state"][f"{red_k}_HAS_ROAD"] = False
        buggy_doc["player_state"][f"{red_k}_VICTORY_POINTS"] = 2
        buggy_doc["player_state"][f"{red_k}_ACTUAL_VICTORY_POINTS"] = 2
        buggy_doc["player_state"][f"{blue_k}_LONGEST_ROAD_LENGTH"] = 6
        buggy_doc["player_state"][f"{blue_k}_HAS_ROAD"] = True
        buggy_doc["player_state"][f"{blue_k}_VICTORY_POINTS"] = 5
        buggy_doc["player_state"][f"{blue_k}_ACTUAL_VICTORY_POINTS"] = 5

        stored = db.session.get(StoredGame, game_id)
        stored.head_state = json.dumps(buggy_doc)
        db.session.commit()

        buggy_game = get_game_state(game_id)
        assert buggy_game.winning_color() == blue_c
        match_before = record_completed_match(buggy_game)
        assert match_before is not None
        assert match_before.winning_color == "BLUE"

        # Run startup recovery even with an empty REGISTRY (exact Vercel cold-start order
        # where ensure_schema_columns runs before api.py registers HUMAN/CATANATRON)!
        from catanatron.registry import REGISTRY

        saved_registry = dict(REGISTRY)
        REGISTRY.clear()
        try:
            ensure_schema_columns(db.engine)
        finally:
            REGISTRY.update(saved_registry)
        db.session.expire_all()

        # 1. Premature match & participants deleted from ranking
        assert db.session.get(StoredMatch, game_id) is None
        assert (
            db.session.query(StoredMatchParticipant)
            .filter_by(game_id=game_id)
            .count()
            == 0
        )

        # 2. Replayed game state restored accurately with RED keeping Longest Road at 6
        recovered_game = get_game_state(game_id)
        assert recovered_game is not None
        assert recovered_game.winning_color() is None
        assert recovered_game.state.board.road_color == red_c
        assert recovered_game.state.board.road_lengths[red_c] == 6
        assert recovered_game.state.board.road_lengths[blue_c] == 6
        assert recovered_game.state.player_state[f"{red_k}_HAS_ROAD"] is True
        assert recovered_game.state.player_state[f"{blue_k}_HAS_ROAD"] is False

        # 3. Room NWL2ZD is PAUSED and marked recovered (idempotent)
        recovered_room = db.session.get(StoredRoom, "NWL2ZD")
        assert recovered_room.status == "PAUSED"
        assert json.loads(recovered_room.config_json)["longest_road_recovered"] is True

        # Idempotency check: running ensure_schema_columns again changes nothing
        ensure_schema_columns(db.engine)
        db.session.expire_all()
        assert db.session.get(StoredRoom, "NWL2ZD").status == "PAUSED"

    # 4. Appears in Open Rooms list and both humans can resume seamlessly by auth account!
    r_open = client.get(
        "/api/rooms",
        headers={"Authorization": f"Bearer {u_pomba['auth_token']}"},
    )
    assert r_open.status_code == 200
    assert any(
        r["room_code"] == "NWL2ZD" and r["status"] == "PAUSED"
        for r in r_open.get_json()["rooms"]
    )

    client.get(
        "/api/rooms/NWL2ZD",
        headers={"Authorization": f"Bearer {u_pomba['auth_token']}"},
    )
    r_ready = client.get(
        "/api/rooms/NWL2ZD",
        headers={"Authorization": f"Bearer {u_angelim['auth_token']}"},
    )
    assert r_ready.status_code == 200
    assert r_ready.get_json()["all_humans_present"] is True

    r_resume = client.post(
        "/api/rooms/NWL2ZD/resume",
        json={},
        headers={"Authorization": f"Bearer {u_pomba['auth_token']}"},
    )
    assert r_resume.status_code == 200
    assert r_resume.get_json()["room"]["status"] == "IN_PROGRESS"
