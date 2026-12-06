import os
import time
import pytest

from catanatron.web import create_app
from catanatron.web.models import (
    TAKEOVER_TIMEOUT_SECONDS,
    db,
    maybe_promote_disconnected_seats,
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
    assert r_hb.get_json()["promoted_colors"] == []

    # Even far in the future, maybe_promote_disconnected_seats does nothing while paused
    with client.application.app_context():
        promoted = maybe_promote_disconnected_seats(
            game_id, now=int(time.time()) + TAKEOVER_TIMEOUT_SECONDS * 10
        )
        assert promoted == []

    # Any board action (human or bot) is rejected with 409 while paused
    r_act = client.post(f"/api/games/{game_id}/actions", json={})
    assert r_act.status_code == 409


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
