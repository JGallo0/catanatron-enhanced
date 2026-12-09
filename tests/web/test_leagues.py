import json
import pytest

from catanatron.web import create_app
from catanatron.web.models import (
    FOUNDERS_LEAGUE_ID,
    StoredLeague,
    StoredLeagueMember,
    StoredMatch,
    StoredMatchParticipant,
    db,
    ensure_schema_columns,
    get_game_state,
    get_leaderboard_bundle,
    get_user_stats,
    record_completed_match,
    register_user,
    upsert_game_state,
)
from catanatron.state_functions import player_key


@pytest.fixture
def client():
    app = create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SECRET_KEY": "test-leagues-secret",
        }
    )
    with app.test_client() as c:
        yield c


def _auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _register(client, username: str, display_name: str) -> str:
    with client.application.app_context():
        _, session = register_user(username, "1234", display_name)
        return session.token


def _finish_room_game(client, game_id: str, winner_username: str, vps_by_user: dict[str, int]):
    """Force the game's final VPs so winner_username wins, then persist via record_completed_match."""
    with client.application.app_context():
        game = get_game_state(game_id)
        assert game is not None
        from catanatron.web.models import StoredGame, load_game_seat_metadata

        stored = db.session.get(StoredGame, game_id)
        meta = load_game_seat_metadata(stored)
        ps = game.state.player_state
        for color in game.state.colors:
            info = meta.get(color.value, {})
            uname = info.get("username")
            pkey = player_key(game.state, color)
            vp = vps_by_user.get(uname, 5) if uname else 4
            ps[f"{pkey}_VICTORY_POINTS"] = vp
            ps[f"{pkey}_ACTUAL_VICTORY_POINTS"] = vp
        assert game.winning_color() is not None
        upsert_game_state(game)
        match = record_completed_match(game)
        assert match is not None
        return match


def test_league_strict_roster_enforcement_and_privacy(client):
    """A 4-player league can ONLY start when all 4 members are seated; missing 1 blocks start.
    Outsiders and guests cannot join or see the league room."""
    tok_joao = _register(client, "joao", "João")
    tok_angelin = _register(client, "angelin", "Angelin")
    tok_a1 = _register(client, "amigo1", "Amigo 1")
    tok_a2 = _register(client, "amigo2", "Amigo 2")
    tok_outsider = _register(client, "estranho", "Estranho")

    # Create a 4-member league
    res = client.post(
        "/api/leagues",
        json={"name": "Mesa dos 4", "member_usernames": ["angelin", "amigo1", "amigo2"]},
        headers=_auth_header(tok_joao),
    )
    assert res.status_code == 201
    league = json.loads(res.data)["league"]
    assert league["member_count"] == 4
    assert league["can_play"] is True
    league_id = league["id"]

    # Create room linked to the 4-player league
    room_res = client.post(
        "/api/rooms",
        json={
            "host_name": "João",
            "map_template": "BASE",
            "vps_to_win": 10,
            "discard_limit": 7,
            "friendly_robber": False,
            "league_id": league_id,
        },
        headers=_auth_header(tok_joao),
    )
    assert room_res.status_code == 200
    room_data = json.loads(room_res.data)
    code = room_data["room_code"]
    assert len(room_data["room"]["seats"]) == 4
    assert all(not s["is_bot"] for s in room_data["room"]["seats"])
    assert room_data["room"]["league_info"]["all_members_seated"] is False
    assert set(room_data["room"]["league_info"]["missing_members"]) == {
        "Angelin",
        "Amigo 1",
        "Amigo 2",
    }

    # Privacy: outsider does NOT see the league room in GET /api/rooms
    list_outsider = json.loads(
        client.get("/api/rooms", headers=_auth_header(tok_outsider)).data
    )
    assert all(r["room_code"] != code for r in list_outsider["rooms"])

    # Member DOES see the league room in GET /api/rooms
    list_angelin = json.loads(
        client.get("/api/rooms", headers=_auth_header(tok_angelin)).data
    )
    assert any(r["room_code"] == code for r in list_angelin["rooms"])

    # Guest cannot join (401); outsider cannot join (403)
    assert (
        client.post(f"/api/rooms/{code}/join", json={"player_name": "Convidado"}).status_code
        == 401
    )
    assert (
        client.post(
            f"/api/rooms/{code}/join",
            json={"player_name": "Estranho"},
            headers=_auth_header(tok_outsider),
        ).status_code
        == 403
    )

    # Angelin and Amigo 1 join (now 3/4 seated — Amigo 2 is still missing!)
    assert (
        client.post(
            f"/api/rooms/{code}/join",
            json={"player_name": "Angelin"},
            headers=_auth_header(tok_angelin),
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/rooms/{code}/join",
            json={"player_name": "Amigo 1"},
            headers=_auth_header(tok_a1),
        ).status_code
        == 200
    )

    # Attempting to start with only 3 of 4 members MUST FAIL with 400 naming Amigo 2
    blocked = client.post(
        f"/api/rooms/{code}/start",
        json={},
        headers=_auth_header(tok_joao),
    )
    assert blocked.status_code == 400
    err_msg = json.loads(blocked.data)["description"]
    assert "Amigo 2" in err_msg
    assert "Amistosa" in err_msg

    # Amigo 2 joins -> now 4/4 seated -> start succeeds!
    join4 = client.post(
        f"/api/rooms/{code}/join",
        json={"player_name": "Amigo 2"},
        headers=_auth_header(tok_a2),
    )
    assert join4.status_code == 200
    assert json.loads(join4.data)["room"]["league_info"]["all_members_seated"] is True

    started = client.post(
        f"/api/rooms/{code}/start",
        json={},
        headers=_auth_header(tok_joao),
    )
    assert started.status_code == 200
    assert json.loads(started.data)["game_id"]


def test_isolated_league_rankings_global_aggregation_and_friendly_exclusion(client):
    """- League A and League B keep completely separate rankings.
    - General App Ranking aggregates ALL leagues (A + B).
    - Friendly matches (is_friendly=True) NEVER count in General Ranking, Leagues, or user stats."""
    tok_joao = _register(client, "joao", "João")
    tok_angelin = _register(client, "angelin", "Angelin")
    tok_a1 = _register(client, "amigo1", "Amigo 1")
    tok_a2 = _register(client, "amigo2", "Amigo 2")
    tok_outsider = _register(client, "estranho", "Estranho")

    # Create League A (João + Angelin) and League B (all 4)
    league_a = json.loads(
        client.post(
            "/api/leagues",
            json={"name": "Liga João & Angelin", "member_usernames": ["angelin"]},
            headers=_auth_header(tok_joao),
        ).data
    )["league"]
    league_b = json.loads(
        client.post(
            "/api/leagues",
            json={"name": "Mesa dos 4", "member_usernames": ["angelin", "amigo1", "amigo2"]},
            headers=_auth_header(tok_joao),
        ).data
    )["league"]

    # 1. Play 1 match in League A (João + Angelin + 2 bots): João wins with 11 VP, Angelin 8 VP
    r_a = json.loads(
        client.post(
            "/api/rooms",
            json={"host_name": "João", "league_id": league_a["id"]},
            headers=_auth_header(tok_joao),
        ).data
    )
    assert client.post(
        f"/api/rooms/{r_a['room_code']}/join",
        json={"player_name": "Angelin"},
        headers=_auth_header(tok_angelin),
    ).status_code == 200
    s_a = json.loads(
        client.post(
            f"/api/rooms/{r_a['room_code']}/start",
            json={},
            headers=_auth_header(tok_joao),
        ).data
    )
    _finish_room_game(client, s_a["game_id"], "joao", {"joao": 11, "angelin": 8})

    # 2. Play 1 match in League B (all 4): Amigo 1 wins with 10 VP, João 7, Angelin 9, Amigo 2 6
    r_b = json.loads(
        client.post(
            "/api/rooms",
            json={"host_name": "João", "league_id": league_b["id"]},
            headers=_auth_header(tok_joao),
        ).data
    )
    for tok, name in [(tok_angelin, "Angelin"), (tok_a1, "Amigo 1"), (tok_a2, "Amigo 2")]:
        assert (
            client.post(
                f"/api/rooms/{r_b['room_code']}/join",
                json={"player_name": name},
                headers=_auth_header(tok),
            ).status_code
            == 200
        )
    s_b = json.loads(
        client.post(
            f"/api/rooms/{r_b['room_code']}/start",
            json={},
            headers=_auth_header(tok_joao),
        ).data
    )
    _finish_room_game(
        client,
        s_b["game_id"],
        "amigo1",
        {"amigo1": 10, "angelin": 9, "joao": 7, "amigo2": 6},
    )

    # 3. Play 1 Friendly Match (João + Angelin, is_friendly=True): João wins 10-5 (MUST NOT COUNT!)
    r_f = json.loads(
        client.post(
            "/api/rooms",
            json={"host_name": "João", "is_friendly": True},
            headers=_auth_header(tok_joao),
        ).data
    )
    assert r_f["room"]["config"]["is_friendly"] is True
    assert client.post(
        f"/api/rooms/{r_f['room_code']}/join",
        json={"player_name": "Angelin"},
        headers=_auth_header(tok_angelin),
    ).status_code == 200
    s_f = json.loads(
        client.post(
            f"/api/rooms/{r_f['room_code']}/start",
            json={},
            headers=_auth_header(tok_joao),
        ).data
    )
    _finish_room_game(client, s_f["game_id"], "joao", {"joao": 10, "angelin": 5})

    # Verify League A ranking: ONLY League A match (João 1 win / 11 VP, Angelin 0 wins / 8 VP)
    lb_a_res = client.get(
        f"/api/leaderboard?league_id={league_a['id']}",
        headers=_auth_header(tok_joao),
    )
    assert lb_a_res.status_code == 200
    lb_a = json.loads(lb_a_res.data)
    humans_a = {r["username"]: r for r in lb_a["wins_humans"]}
    assert set(humans_a.keys()) == {"joao", "angelin"}
    assert humans_a["joao"]["wins"] == 1
    assert humans_a["joao"]["games_played"] == 1
    assert humans_a["joao"]["total_vp"] == 11
    assert humans_a["angelin"]["total_vp"] == 8

    # Verify League B ranking: ONLY League B match (Amigo 1 1 win / 10 VP, João 0 wins / 7 VP)
    lb_b = json.loads(
        client.get(
            f"/api/leaderboard?league_id={league_b['id']}",
            headers=_auth_header(tok_a1),
        ).data
    )
    humans_b = {r["username"]: r for r in lb_b["wins_humans"]}
    assert set(humans_b.keys()) == {"joao", "angelin", "amigo1", "amigo2"}
    assert humans_b["amigo1"]["wins"] == 1
    assert humans_b["amigo1"]["total_vp"] == 10
    assert humans_b["joao"]["wins"] == 0
    assert humans_b["joao"]["games_played"] == 1
    assert humans_b["joao"]["total_vp"] == 7

    # Verify General App Ranking: aggregates League A + League B, EXCLUDES Friendly Match!
    lb_global = json.loads(client.get("/api/leaderboard").data)
    humans_g = {r["username"]: r for r in lb_global["wins_humans"]}
    assert humans_g["joao"]["wins"] == 1
    assert humans_g["joao"]["games_played"] == 2
    assert humans_g["joao"]["total_vp"] == 18  # 11 (League A) + 7 (League B), NOT +10 (Friendly)
    assert humans_g["angelin"]["games_played"] == 2
    assert humans_g["angelin"]["total_vp"] == 17  # 8 + 9, NOT +5 (Friendly)
    assert humans_g["amigo1"]["wins"] == 1
    assert humans_g["amigo1"]["total_vp"] == 10

    # User stats also exclude friendly match
    with client.application.app_context():
        joao_stats = get_user_stats("joao")
        assert joao_stats["games_played"] == 2
        assert joao_stats["wins"] == 1

    # Outsider cannot read League A leaderboard or match history
    assert (
        client.get(
            f"/api/leaderboard?league_id={league_a['id']}",
            headers=_auth_header(tok_outsider),
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/matches?league_id={league_a['id']}",
            headers=_auth_header(tok_outsider),
        ).status_code
        == 403
    )


def test_founders_league_backfill_mirrors_existing_global_ranking_idempotently(client):
    """Existing Multiplayer history between João & Angelin is automatically mirrored into
    'league-founders' with identical stats to the global ranking, and running again is idempotent."""
    _register(client, "joao", "João")
    _register(client, "angelin", "Angelin")

    with client.application.app_context():
        # Seed 2 pre-existing multiplayer matches with league_id=None
        for idx, (winner, j_vp, a_vp) in enumerate(
            [("joao", 11, 8), ("angelin", 9, 10)], start=1
        ):
            gid = f"legacy-match-{idx}"
            db.session.add(
                StoredMatch(
                    game_id=gid,
                    mode="MULTIPLAYER",
                    map_template="BASE",
                    vps_to_win=10,
                    num_turns=40,
                    winning_color="RED" if winner == "joao" else "BLUE",
                    winner_name="João" if winner == "joao" else "Angelin",
                    winner_username=winner,
                    winner_is_bot=False,
                    finished_at=1790000000 + idx * 100,
                    league_id=None,
                    is_ranked=True,
                )
            )
            db.session.flush()
            db.session.add(
                StoredMatchParticipant(
                    game_id=gid,
                    color="RED",
                    seat_kind="USER",
                    username="joao",
                    player_key="HUMAN",
                    display_name="João",
                    victory_points=j_vp,
                    is_winner=(winner == "joao"),
                    has_longest_road=(idx == 1),
                    has_largest_army=False,
                )
            )
            db.session.add(
                StoredMatchParticipant(
                    game_id=gid,
                    color="BLUE",
                    seat_kind="USER",
                    username="angelin",
                    player_key="HUMAN",
                    display_name="Angelin",
                    victory_points=a_vp,
                    is_winner=(winner == "angelin"),
                    has_longest_road=False,
                    has_largest_army=(idx == 2),
                )
            )
        db.session.commit()

        # Run backfill twice to verify idempotency
        ensure_schema_columns(db.engine)
        ensure_schema_columns(db.engine)

        leagues = db.session.query(StoredLeague).all()
        assert len(leagues) == 1
        founders = leagues[0]
        assert founders.id == FOUNDERS_LEAGUE_ID
        assert "João" in founders.name and "Angelin" in founders.name

        members = (
            db.session.query(StoredLeagueMember)
            .filter_by(league_id=FOUNDERS_LEAGUE_ID)
            .all()
        )
        assert {m.username for m in members} == {"joao", "angelin"}
        assert all(m.role == "OWNER" for m in members)

        # League ranking and Global ranking must match identically!
        lb_global = get_leaderboard_bundle(season_id="all")
        lb_founders = get_leaderboard_bundle(
            season_id="all", league_id=FOUNDERS_LEAGUE_ID, viewer_username="joao"
        )
        assert lb_founders["wins_humans"] == lb_global["wins_humans"]
        assert lb_founders["points"] == lb_global["points"]
        assert lb_founders["awards"] == lb_global["awards"]


def test_league_join_by_code_max_4_cap_and_rename(client):
    tok_1 = _register(client, "u1", "User 1")
    tok_2 = _register(client, "u2", "User 2")
    tok_3 = _register(client, "u3", "User 3")
    tok_4 = _register(client, "u4", "User 4")
    tok_5 = _register(client, "u5", "User 5")

    created = json.loads(
        client.post(
            "/api/leagues",
            json={"name": "Liga Teste"},
            headers=_auth_header(tok_1),
        ).data
    )["league"]
    code = created["invite_code"]
    lid = created["id"]
    assert created["can_play"] is False  # only 1 member so far

    # Cannot create a league room while league has only 1 member
    assert (
        client.post(
            "/api/rooms",
            json={"host_name": "User 1", "league_id": lid},
            headers=_auth_header(tok_1),
        ).status_code
        == 400
    )

    # Users 2, 3, 4 join by invite code
    for tok in (tok_2, tok_3, tok_4):
        res = client.post(
            "/api/leagues/join",
            json={"invite_code": code},
            headers=_auth_header(tok),
        )
        assert res.status_code == 200

    # 5th user rejected (max 4 members)
    res5 = client.post(
        "/api/leagues/join",
        json={"invite_code": code},
        headers=_auth_header(tok_5),
    )
    assert res5.status_code == 400

    # Owner can rename; non-owner gets 403
    assert (
        client.patch(
            f"/api/leagues/{lid}",
            json={"name": "Invasor"},
            headers=_auth_header(tok_2),
        ).status_code
        == 403
    )
    renamed = client.patch(
        f"/api/leagues/{lid}",
        json={"name": "Quarteto Fantástico"},
        headers=_auth_header(tok_1),
    )
    assert renamed.status_code == 200
    assert json.loads(renamed.data)["league"]["name"] == "Quarteto Fantástico"
