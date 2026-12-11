import json
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine, text

from catanatron.web import create_app
from catanatron.web.models import (
    StoredLeague,
    StoredLeagueMember,
    StoredMatch,
    StoredMatchParticipant,
    StoredUser,
    db,
    ensure_schema_columns,
)


@pytest.fixture
def app(monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", "teste.apps.googleusercontent.com")
    monkeypatch.setenv("REPUBLICA_ALLOWED_EMAILS", "  DONA@example.com, convidado@example.com  ")
    return create_app(
        {
            "TESTING": True,
            "SQLALCHEMY_DATABASE_URI": "sqlite:///:memory:",
            "SECRET_KEY": "test-secret",
        }
    )


@pytest.fixture
def client(app):
    return app.test_client()


def google_login(client, email, *, google_sub=None):
    with patch(
        "catanatron.web.api._verify_google_id_token",
        return_value={"sub": google_sub or email, "email": email, "name": "Jogador"},
    ):
        result = client.post("/api/auth/google", json={"credential": "teste"})
    assert result.status_code == 200
    account = result.get_json()
    return account, {"Authorization": f"Bearer {account['auth_token']}"}


def test_invites_use_verified_google_account_and_are_not_exposed(client):
    account, allowed = google_login(client, "dona@example.com")
    visitor, disallowed = google_login(client, "visitante@example.com")
    assert account["can_access_republica"] is True
    assert visitor["can_access_republica"] is False
    assert "email" not in account
    assert client.get("/api/auth/me", headers=allowed).get_json()["can_access_republica"] is True
    assert client.get("/api/rooms?edition=republica").status_code == 401
    assert client.get("/api/rooms?edition=republica", headers=disallowed).status_code == 403
    assert client.post("/api/games", json={"edition": "outra", "players": ["HUMAN", "W"]}).status_code == 400


def test_google_relogin_revokes_invite_when_verified_email_changes(client):
    account, old_session = google_login(client, "dona@example.com", google_sub="123")
    assert account["can_access_republica"] is True

    relogged, new_session = google_login(client, "novo@example.com", google_sub="123")
    assert relogged["username"] == account["username"]
    assert relogged["can_access_republica"] is False
    assert client.get("/api/rooms?edition=republica", headers=old_session).status_code == 403
    assert client.get("/api/rooms?edition=republica", headers=new_session).status_code == 403


def test_private_room_is_scoped_and_game_inherits_edition(client):
    _, allowed = google_login(client, "dona@example.com")
    _, invited = google_login(client, "convidado@example.com")
    _, disallowed = google_login(client, "visitante@example.com")

    payload = {"edition": "republica", "seats": [
        {"player_key": "HUMAN"}, {"player_key": "HUMAN"},
        {"player_key": "W", "player_name": "Cassão"},
    ]}
    assert client.post("/api/rooms", headers=disallowed, json=payload).status_code == 403
    assert client.post(
        "/api/rooms", headers=allowed, json={**payload, "league_id": "league-founders"}
    ).status_code == 400
    result = client.post("/api/rooms", headers=allowed, json=payload)
    assert result.status_code == 200
    code = result.get_json()["room_code"]
    room_url = f"/api/rooms/{code}"
    assert result.get_json()["room"]["edition"] == "republica"
    assert [seat["player_name"] for seat in result.get_json()["room"]["seats"] if seat["is_bot"]] == ["Cassão"]
    assert client.get("/api/rooms").get_json()["rooms"] == []
    assert len(client.get("/api/rooms?edition=republica", headers=invited).get_json()["rooms"]) == 1
    assert client.get(room_url, headers=disallowed).status_code == 404
    assert client.post(f"{room_url}/join", headers=disallowed).status_code == 404
    assert client.post(f"{room_url}/join", headers=invited).status_code == 200
    started = client.post(f"{room_url}/start", headers=allowed, json={})
    assert started.status_code == 200
    game_url = f"/api/games/{started.get_json()['game_id']}"
    state = client.get(f"{game_url}/states/latest", headers=invited).get_json()
    assert state["edition"] == "republica"
    assert client.get(f"{game_url}/states/latest?since_index={state['state_index']}", headers=disallowed).status_code == 404
    assert client.get(f"{game_url}/states/0").status_code == 404
    assert client.get(f"{game_url}/states/latest/mcts-analysis").status_code == 404
    assert client.get(f"{game_url}/messages").status_code == 404
    assert client.post(f"{game_url}/actions", headers=disallowed).status_code == 404


def test_history_and_rankings_stay_in_their_edition_and_profile_counts_both(app, client):
    account, allowed = google_login(client, "dona@example.com")
    _, visitor = google_login(client, "visitante@example.com")
    name = account["username"]
    with app.app_context():
        for edition, bot in (("ilha", "Guiri"), ("republica", "Cassão")):
            db.session.add(StoredMatch(
                game_id=edition, edition=edition, mode="MULTIPLAYER", map_template="BASE",
                winning_color="RED", winner_name="Jogador", winner_username=name,
                winner_is_bot=False, vps_to_win=10, num_turns=1, finished_at=1800000000,
            ))
            db.session.add_all([
                StoredMatchParticipant(game_id=edition, color="RED", seat_kind="USER", username=name,
                    player_key="HUMAN", display_name="Jogador", victory_points=10, is_winner=True),
                StoredMatchParticipant(game_id=edition, color="BLUE", seat_kind="BOT", player_key="W",
                    display_name=bot, victory_points=7, is_winner=False),
            ])
        db.session.commit()
    public_matches = client.get("/api/matches").get_json()["matches"]
    private_matches = client.get("/api/matches?edition=republica", headers=allowed).get_json()["matches"]
    assert [match["edition"] for match in public_matches] == ["ilha"]
    assert [match["edition"] for match in private_matches] == ["republica"]
    public_rank = client.get("/api/leaderboard?season=all").get_json()
    private_rank = client.get("/api/leaderboard?edition=republica&season=all", headers=allowed).get_json()
    assert all(entry["display_name"] != "Cassão" for entry in public_rank["wins_all"])
    assert any(entry["display_name"] == "Cassão" for entry in private_rank["wins_all"])
    assert client.get("/api/auth/me", headers=allowed).get_json()["stats"] == {
        "wins": 2, "games_played": 2, "losses": 0, "win_rate": 100.0,
    }
    public_profile = client.get(f"/api/social/profiles/{name}", headers=visitor).get_json()
    assert public_profile["stats"]["wins"] == 1


@pytest.mark.parametrize("path", ("leaderboard", "matches", "leagues"))
def test_archive_requires_an_invitation_and_a_configured_cutoff(client, monkeypatch, path):
    monkeypatch.delenv("REPUBLICA_ARCHIVE_CUTOFF", raising=False)
    _, allowed = google_login(client, "dona@example.com")
    _, disallowed = google_login(client, "visitante@example.com")
    url = f"/api/{path}?archive=republica"

    assert client.get(url).status_code == 401
    assert client.get(url, headers=disallowed).status_code == 403
    missing = client.get(url, headers=allowed)
    assert missing.status_code == 503
    assert "no-store" in missing.headers["Cache-Control"]
    assert client.get(f"{url}&edition=republica", headers=allowed).status_code == 400


def test_archive_preserves_legacy_scores_and_excludes_games_after_cutoff(app, client, monkeypatch):
    cutoff = 1770000000
    monkeypatch.setenv("REPUBLICA_ARCHIVE_CUTOFF", str(cutoff))
    account, allowed = google_login(client, "dona@example.com")
    new_account, _ = google_login(client, "conta-nova@example.com")
    name = account["username"]
    with app.app_context():
        for league_id, created_at in (("legada", cutoff - 100), ("nova", cutoff + 1)):
            db.session.add(StoredLeague(
                id=league_id, name=league_id, invite_code=f"code-{league_id}",
                created_by=name, created_at=created_at,
            ))
            db.session.add(StoredLeagueMember(
                league_id=league_id, username=name, role="OWNER", joined_at=created_at,
            ))
        for game_id, edition, finished_at, bot, league_id in (
            ("antiga", "ilha", cutoff, "Guire", "legada"),
            ("ilha-nova", "ilha", cutoff + 1, "Guiri", "legada"),
            ("republica-nova", "republica", cutoff - 1, "Cassão", None),
        ):
            db.session.add(StoredMatch(
                game_id=game_id, edition=edition, mode="MULTIPLAYER", map_template="BASE",
                winning_color="RED", winner_name="Jogador", winner_username=name, league_id=league_id,
                winner_is_bot=False, vps_to_win=10, num_turns=2, finished_at=finished_at,
            ))
            db.session.add_all([
                StoredMatchParticipant(game_id=game_id, color="RED", seat_kind="USER", username=name,
                    player_key="HUMAN", display_name="Jogador", victory_points=10, is_winner=True),
                StoredMatchParticipant(game_id=game_id, color="BLUE", seat_kind="BOT", player_key="W",
                    display_name=bot, victory_points=7, is_winner=False),
            ])
        db.session.commit()

    query = "archive=republica&season=all"
    history = client.get(f"/api/matches?{query}", headers=allowed)
    assert history.status_code == 200
    assert "no-store" in history.headers["Cache-Control"]
    archived = history.get_json()
    assert archived["archive_cutoff"] == cutoff
    assert [match["game_id"] for match in archived["matches"]] == ["antiga"]
    ranking = client.get(f"/api/leaderboard?{query}&league_id=legada", headers=allowed).get_json()
    assert ranking["archive_cutoff"] == cutoff
    assert ranking["league"]["matches_count"] == 1
    assert ranking["wins_humans"][0]["wins"] == 1
    assert {row["display_name"] for row in ranking["wins_all"]} == {"Jogador", "Guire"}
    general = client.get(f"/api/leaderboard?{query}", headers=allowed).get_json()
    archived_users = {row["username"] for row in general["wins_humans"]}
    assert name in archived_users
    assert new_account["username"] not in archived_users
    leagues = client.get(f"/api/leagues?{query}", headers=allowed).get_json()["leagues"]
    assert [(league["id"], league["matches_count"]) for league in leagues] == [("legada", 1)]
    assert client.get(f"/api/matches?{query}&league_id=nova", headers=allowed).status_code == 404

    current = client.get("/api/matches?edition=republica&season=all", headers=allowed).get_json()
    assert [match["game_id"] for match in current["matches"]] == ["republica-nova"]
    island = client.get("/api/matches?season=all").get_json()
    assert [match["game_id"] for match in island["matches"]] == ["ilha-nova", "antiga"]



def test_current_republica_continues_the_legacy_rank_under_google_accounts(app, client, monkeypatch):
    cutoff = 1770000000
    monkeypatch.setenv("REPUBLICA_ARCHIVE_CUTOFF", str(cutoff))
    monkeypatch.setenv("REPUBLICA_LEGACY_ACCOUNTS", "joão=dona,angelim=convidado")
    account, allowed = google_login(client, "dona@example.com")
    guest, _ = google_login(client, "visitante@example.com")
    name = account["username"]
    assert name == "dona"
    with app.app_context():
        for username, display in (("joão", "pomba"), ("angelim", "Angelim")):
            db.session.add(StoredUser(username=username, display_name=display, created_at=cutoff - 300))
        for game, edition, at, user, display, points, bot, mode in (
            ("antiga", "ilha", cutoff, "joão", "pomba", 10, "Guire", "MULTIPLAYER"),
            ("solo", "ilha", cutoff - 100, "joão", "pomba", 10, "Guire", "SOLO"),
            ("depois-na-ilha", "ilha", cutoff + 1, "joão", "pomba", 10, "Guiri", "MULTIPLAYER"),
            ("nova", "republica", cutoff + 2, name, "Jogador", 8, "Cassão", "MULTIPLAYER"),
            ("amistosa", "republica", cutoff + 3, name, "Jogador", 10, "Cassão", "MULTIPLAYER"),
        ):
            db.session.add(StoredMatch(
                game_id=game, edition=edition, mode=mode, map_template="BASE", is_ranked=game != "amistosa",
                winning_color="RED", winner_name=display, winner_username=user,
                winner_is_bot=False, vps_to_win=10, num_turns=2, finished_at=at,
            ))
            db.session.add_all([
                StoredMatchParticipant(game_id=game, color="RED", seat_kind="USER", username=user,
                    player_key="HUMAN", display_name=display, victory_points=points, is_winner=True,
                    has_longest_road=True),
                StoredMatchParticipant(game_id=game, color="BLUE", seat_kind="BOT", player_key="W",
                    display_name=bot, victory_points=7, is_winner=False),
                StoredMatchParticipant(game_id=game, color="ORANGE", seat_kind="USER", username="angelim",
                    player_key="HUMAN", display_name="Angelim", victory_points=5, is_winner=False),
            ])
        db.session.commit()

    current = "/api/leaderboard?edition=republica"
    rank = client.get(current, headers=allowed).get_json()
    assert rank["season"] == "all"
    people = {row["username"]: row for row in rank["wins_humans"]}
    assert "joão" not in people
    assert people["angelim"]["games_played"] == 2
    assert (people[name]["wins"], people[name]["games_played"], people[name]["total_vp"]) == (2, 2, 18)
    assert people[name]["longest_road_titles"] == 2
    profile = client.get("/api/auth/me", headers=allowed).get_json()
    assert profile["stats"] == {
        "wins": 3, "games_played": 3, "losses": 0, "win_rate": 100.0,
    }
    assert client.patch("/api/auth/profile", headers=allowed, json={
        "avatar_config": {"frame": "silver"},
    }).status_code == 200
    assert {row["display_name"] for row in rank["wins_all"] if row["is_bot"]} == {"Guire", "Cassão"}
    assert guest["username"] != name
    assert client.get(current).status_code == 401

    history = client.get(f"/api/matches?edition=republica&username={name}", headers=allowed).get_json()["matches"]
    assert [match["game_id"] for match in history] == ["amistosa", "nova", "antiga", "solo"]
    assert history[2]["winner_username"] == name
    assert history[2]["winner_name"] == "Jogador"
    assert history[2]["participants"][0]["username"] == name
    assert history[2]["participants"][0]["display_name"] == "Jogador"
    old = client.get("/api/matches?archive=republica", headers=allowed).get_json()["matches"]
    assert old[0]["participants"][0]["username"] == "joão"
    public = client.get("/api/matches?season=all").get_json()["matches"]
    assert {m["game_id"] for m in public} == {"antiga", "solo", "depois-na-ilha"}
    assert {m["winner_username"] for m in public} == {"joão"}

    later, _ = google_login(client, "convidado@example.com")
    rank = client.get(current, headers=allowed).get_json()
    people = {row["username"]: row for row in rank["wins_humans"]}
    assert people[later["username"]]["games_played"] == 1
    assert people["angelim"]["games_played"] == 1

def test_additive_upgrade_preserves_existing_room_game_and_result():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE rooms (room_code VARCHAR PRIMARY KEY, status VARCHAR)"))
        conn.execute(text("CREATE TABLE games (uuid VARCHAR PRIMARY KEY, head_index INTEGER)"))
        conn.execute(text(
            "CREATE TABLE matches (game_id VARCHAR PRIMARY KEY, winner_name VARCHAR, "
            "league_id VARCHAR, is_ranked BOOLEAN)"
        ))
        conn.execute(text("INSERT INTO rooms VALUES ('ISLE', 'FINISHED')"))
        conn.execute(text("INSERT INTO games VALUES ('existing', 135)"))
        conn.execute(text("INSERT INTO matches VALUES ('existing', 'Ana', 'league-orig', TRUE)"))

    ensure_schema_columns(engine)
    ensure_schema_columns(engine)

    with engine.connect() as conn:
        room = conn.execute(text("SELECT room_code, status, edition FROM rooms")).one()
        game = conn.execute(text("SELECT uuid, head_index, edition FROM games")).one()
        match = conn.execute(text(
            "SELECT game_id, winner_name, league_id, is_ranked, edition FROM matches"
        )).one()
        assert tuple(room) == ("ISLE", "FINISHED", "ilha")
        assert tuple(game) == ("existing", 135, "ilha")
        assert tuple(match) == ("existing", "Ana", "league-orig", 1, "ilha")

def test_shared_avatar_and_unlocked_cosmetics_follow_the_invited_account(app, client):
    account, invited = google_login(client, "dona@example.com")
    _, outsider = google_login(client, "visitante@example.com")
    profile = "/api/auth/profile"
    username = account["username"]
    old_avatar = {"frame": "vip_dragon", "mount": "imperial_griffin", "hat": "crown_gold"}
    with app.app_context():
        user = db.session.get(StoredUser, username)
        user.avatar_json = json.dumps({"hat": "captain", "frame": "wood"})
        user.republica_avatar_json = json.dumps(old_avatar)
        db.session.commit()

    assert client.get("/api/auth/me", headers=invited).get_json()["avatar_config"] == old_avatar
    assert client.patch(profile, headers=outsider, json={
        "edition": "republica", "avatar_config": old_avatar,
    }).status_code == 403
    assert client.patch(profile, headers=outsider, json={"avatar_config": old_avatar}).status_code == 403

    from_island = client.patch(profile, headers=invited, json={
        "avatar_config": {"mount": "snow_wolf"},
    })
    assert from_island.status_code == 200
    assert from_island.get_json()["avatar_config"] == {**old_avatar, "mount": "snow_wolf"}
    from_republica = client.patch(profile, headers=invited, json={
        "edition": "republica", "avatar_config": {"pet": "parrot", "mount_unlisted": "invalido"},
    })
    expected = {**old_avatar, "mount": "snow_wolf", "pet": "parrot"}
    assert from_republica.status_code == 200
    assert from_republica.get_json()["avatar_config"] == expected
    assert not from_republica.get_json()["entitlements"]

    with app.app_context():
        user = db.session.get(StoredUser, username)
        assert json.loads(user.avatar_json) == expected
        assert user.republica_avatar_json is None

    friend = client.get(f"/api/social/profiles/{username}", headers=outsider).get_json()
    assert friend["avatar_config"] == expected

    for edition in ("ilha", "republica"):
        rooms = client.post("/api/rooms", headers=invited, json={
            "edition": edition, "seats": [{"player_key": "HUMAN"}, {"player_key": "W"}],
        }).get_json()
        user_seat = next(seat for seat in rooms["room"]["seats"] if seat.get("username") == username)
        assert user_seat["avatar_config"] == expected

        game = client.post("/api/games", headers=invited, json={
            "edition": edition, "players": ["HUMAN", "W"],
        }).get_json()
        state = client.get(f"/api/games/{game['game_id']}/states/latest", headers=invited).get_json()
        assert any(seat.get("avatar_config") == expected for seat in state["seat_avatars"].values())
