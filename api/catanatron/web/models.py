"""Persisting games as a document plus what happened to it, plus multiplayer rooms."""

import hashlib
import hmac
import json
import os
import random
import secrets
import string
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from catanatron.game import Game
from catanatron.models.map import TOURNAMENT_MAP, build_map
from catanatron.models.player import Color, SimplePlayer
from catanatron.registry import REGISTRY, SpecError
from catanatron.serialization import (
    SCHEMA_VERSION,
    action_record_from_json,
    action_record_to_json,
    state_from_json,
    state_to_json,
)
from catanatron.state import VALID_DICE_MODES
from catanatron.state_functions import get_actual_victory_points, get_state_index
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Column,
    ForeignKey,
    Integer,
    MetaData,
    String,
    Text,
    UniqueConstraint,
    and_,
    create_engine,
    inspect,
    or_,
    text,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.declarative import declarative_base
from sqlalchemy.orm import Session, deferred, undefer
from flask_sqlalchemy import SQLAlchemy
from flask import abort
from catanatron.web.editions import ILHA, REPUBLICA, can_access_republica, republica_archive_cutoff

from catanatron.web.avatar_catalog import (
    AVATAR_CATALOG_ITEMS,
    AVATAR_UNLOCK_REQUIREMENTS,
    AVATAR_VALID_VALUES,
    filter_unlocked_avatar_config,
    find_locked_avatar_items,
    sanitize_avatar_config,
)

metadata = MetaData()
Base = declarative_base(metadata=metadata)

SEAT_COLORS = ["RED", "BLUE", "ORANGE", "WHITE"]
SESSION_TTL_SECONDS = 90 * 24 * 60 * 60
TAKEOVER_TIMEOUT_SECONDS = 45
RESUME_PRESENCE_TTL_SECONDS = 15
TAKEOVER_BOT_SPEC = "CATANATRON"

OFFICIAL_BOT_NAMES: tuple[str, ...] = (
    "Creitu",
    "Felire",
    "Guiri",
    "Jaó",
    "Angeleri",
)

OPEN_SEAT_NAME = "Assento livre"
LEGACY_OPEN_SEAT_NAMES: tuple[str, ...] = (
    "Assento livre",
    "Aguardando Amigo...",
    "Vaga Aberta",
    "Vaga para Amigo",
    "",
)

BOT_DIFFICULTY_TO_KEY: dict[str, str] = {
    "easy": "W",
    "medium": "F",
    "hard": "CATANATRON",
}

VALID_BOT_SPEEDS: tuple[str, ...] = ("slow", "normal", "fast", "turbo")


def normalize_bot_speed(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    clean = raw.strip().lower()
    return clean if clean in VALID_BOT_SPEEDS else None


def normalize_bot_difficulty(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    clean = raw.strip().lower()
    return clean if clean in BOT_DIFFICULTY_TO_KEY else None


def infer_bot_difficulty_from_key(player_key: str | None) -> str:
    key = str(player_key or "").split(":")[0].strip().upper()
    if key in ("W", "WEIGHTED_RANDOM", "R", "RANDOM"):
        return "easy"
    if key in ("CATANATRON", "AB", "SAB"):
        return "hard"
    return "medium"


def prescan_requested_bot_names(
    entries: list[tuple[str, str | None]],
    edition: str = ILHA,
) -> tuple[dict[int, str], set[str]]:
    """Reserve explicit valid official bot names first so fallback draws never collide."""
    chosen: dict[int, str] = {}
    used: set[str] = set()
    official_names = official_bot_names(edition)
    for idx, (player_key, requested_name) in enumerate(entries):
        if str(player_key).split(":")[0].strip().upper() == "HUMAN":
            continue
        clean = str(requested_name or "").strip()
        if clean in official_names and clean not in used:
            chosen[idx] = clean
            used.add(clean)
    return chosen, used

BOT_AVATAR_BY_NAME: dict[str, dict[str, object]] = {
    "Creitu": {
        "skin": "warm",
        "eyes": "sharp",
        "hair": "short",
        "hairColor": "navy",
        "beard": "goatee",
        "hat": "captain",
        "outfit": "captain",
        "outfitColor": "crimson",
        "colors": {"outfitPrimary": "#dc2626"},
        "background": "ocean",
        "frame": "bronze",
    },
    "Felire": {
        "skin": "fair",
        "eyes": "cheerful",
        "hair": "wavy",
        "hairColor": "red",
        "beard": "none",
        "hat": "explorer",
        "outfit": "settler",
        "outfitColor": "emerald",
        "colors": {"outfitPrimary": "#4ade80"},
        "background": "forest",
        "frame": "bronze",
    },
    "Guiri": {
        "skin": "tan",
        "eyes": "wise",
        "hair": "curly",
        "hairColor": "brown",
        "beard": "mustache",
        "hat": "bandana",
        "outfit": "merchant",
        "outfitColor": "amber",
        "background": "sunset",
        "frame": "bronze",
    },
    "Jaó": {
        "skin": "brown",
        "eyes": "sharp",
        "hair": "short",
        "hairColor": "silver",
        "beard": "full",
        "hat": "helm",
        "outfit": "armor",
        "outfitColor": "slate",
        "background": "mountain",
        "frame": "silver",
    },
    "Angeleri": {
        "skin": "porcelain",
        "eyes": "calm",
        "hair": "braids",
        "hairColor": "blonde",
        "beard": "none",
        "hat": "none",
        "outfit": "merchant",
        "outfitColor": "crimson",
        "background": "gold",
        "frame": "silver",
    },
}


REPUBLICA_BOT_NAMES = (
    "Creitu", "Felire", "Guire", "Jaó", "Angeleri", "Alefs Man", "Cassão", "Trança",
)
REPUBLICA_BOT_AVATARS = {
    **{name: BOT_AVATAR_BY_NAME[name] for name in ("Creitu", "Felire", "Jaó", "Angeleri")},
    "Guire": BOT_AVATAR_BY_NAME["Guiri"],
    "Alefs Man": {
        "skin": "warm", "eyes": "cheerful", "hair": "curly", "hairColor": "black",
        "beard": "goatee", "hat": "bandana", "outfit": "settler",
        "outfitColor": "royal", "background": "sunset", "frame": "bronze",
    },
    "Cassão": {
        "skin": "fair", "eyes": "wise", "hair": "short", "hairColor": "brown",
        "beard": "full", "hat": "captain", "outfit": "armor",
        "outfitColor": "emerald", "background": "forest", "frame": "silver",
    },
    "Trança": {
        "skin": "tan", "eyes": "calm", "hair": "braids", "hairColor": "black",
        "beard": "mustache", "hat": "explorer", "outfit": "merchant",
        "outfitColor": "amber", "background": "ocean", "frame": "bronze",
    },
}


def official_bot_names(edition: str) -> tuple[str, ...]:
    return REPUBLICA_BOT_NAMES if edition == REPUBLICA else OFFICIAL_BOT_NAMES


def bot_avatars(edition: str) -> dict[str, dict[str, object]]:
    return REPUBLICA_BOT_AVATARS if edition == REPUBLICA else BOT_AVATAR_BY_NAME


def pick_bot_names(
    count: int,
    exclude: set[str] | list[str] | tuple[str, ...] | None = None,
    edition: str = ILHA,
) -> list[str]:
    """Return unique official AI bot names without color labels."""
    used = {name for name in (exclude or ()) if isinstance(name, str)}
    official_names = official_bot_names(edition)
    available = [name for name in official_names if name not in used]
    random.shuffle(available)
    chosen: list[str] = []
    while len(chosen) < count:
        if not available:
            fallback = list(official_names)
            random.shuffle(fallback)
            available.extend(fallback)
        pick = available.pop(0)
        chosen.append(pick)
        used.add(pick)
    return chosen


def get_user_avatar_config(user: "StoredUser") -> dict:
    # Read imported or previously separate Republica avatars until the next profile save.
    for data in (user.republica_avatar_json, user.avatar_json):
        if data is not None:
            try:
                return sanitize_avatar_config(json.loads(data))
            except (ValueError, TypeError):
                continue
    return {}


def _load_avatars_by_username(usernames: list[str]) -> dict[str, dict]:
    clean = sorted({u for u in usernames if isinstance(u, str) and u})
    if not clean:
        return {}
    users = db.session.query(StoredUser).filter(StoredUser.username.in_(clean)).all()
    return {user.username: get_user_avatar_config(user) for user in users}


class StoredGame(Base):
    """A game: where it started, who is playing, and where its rng is now."""

    __tablename__ = "games"

    uuid = Column(String(64), primary_key=True)
    edition = Column(String(16), nullable=False, server_default=ILHA)
    schema_version = Column(Integer, nullable=False)
    player_specs = Column(String, nullable=False)
    base_index = Column(Integer, nullable=False)
    base_state = deferred(Column(String, nullable=False))
    head_index = Column(Integer, nullable=False)
    head_state = deferred(Column(String, nullable=False))
    seat_metadata_json = Column(Text, nullable=True)
    trade_auto_decline = Column(String(64), nullable=False, server_default="")


class StoredAction(Base):
    """One entry of a game's log: ``[action, result]`` as JSON."""

    __tablename__ = "game_actions"

    uuid = Column(String(64), ForeignKey("games.uuid"), primary_key=True)
    index = Column(Integer, primary_key=True)
    payload = Column(String, nullable=False)


class StoredGameMessage(Base):
    """In-match chat and taunt event persisted per game."""

    __tablename__ = "game_messages"

    id = Column(Integer, primary_key=True, autoincrement=True)
    game_id = Column(
        String(64), ForeignKey("games.uuid"), index=True, nullable=False
    )
    color = Column(String(16), nullable=False)
    sender_name = Column(String(64), nullable=False)
    kind = Column(String(16), nullable=False, default="CHAT")
    body = Column(String(280), nullable=False)
    created_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredRoom(Base):
    """A multiplayer lobby/room with shareable invite code and configurable human/bot seats."""

    __tablename__ = "rooms"

    room_code = Column(String(16), primary_key=True)
    edition = Column(String(16), nullable=False, server_default=ILHA)
    host_token = Column(String(64), nullable=False)
    status = Column(String(24), nullable=False, default="WAITING")
    config_json = Column(String, nullable=False)
    seats_json = Column(String, nullable=False)
    game_id = Column(String(64), nullable=True)


class StoredUser(Base):
    """Persistent registered human account."""

    __tablename__ = "users"

    username = Column(String(32), primary_key=True)
    display_name = Column(String(48), nullable=False)
    pin_hash = Column(String(128), nullable=True)
    auth_token = Column(String(64), nullable=True)
    password_hash = Column(String(256), nullable=True)
    google_sub = Column(String(64), unique=True, index=True, nullable=True)
    email = Column(String(255), index=True, nullable=True)
    avatar_json = Column(Text, nullable=False, default="{}")
    republica_avatar_json = Column(Text, nullable=True)
    created_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredFriendship(Base):
    """One canonical pair for both pending requests and accepted friendships."""

    __tablename__ = "friendships"
    __table_args__ = (
        CheckConstraint("user_low <> user_high", name="ck_friendship_distinct"),
        CheckConstraint("status IN ('pending', 'accepted')", name="ck_friendship_status"),
        CheckConstraint("requested_by = user_low OR requested_by = user_high", name="ck_friendship_requester"),
    )
    user_low = Column(String(32), ForeignKey("users.username"), primary_key=True)
    user_high = Column(String(32), ForeignKey("users.username"), primary_key=True, index=True)
    requested_by = Column(String(32), ForeignKey("users.username"), nullable=False)
    status = Column(String(16), nullable=False, default="pending")
    created_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredSession(Base):
    """Per-device session token allowing simultaneous logins and isolated logout."""

    __tablename__ = "user_sessions"

    token = Column(String(64), primary_key=True)
    username = Column(
        String(32), ForeignKey("users.username"), index=True, nullable=False
    )
    created_at = Column(Integer, nullable=False, default=lambda: int(time.time()))
    last_seen_at = Column(Integer, nullable=False, default=lambda: int(time.time()))
    expires_at = Column(
        Integer,
        nullable=False,
        default=lambda: int(time.time()) + SESSION_TTL_SECONDS,
    )


class StoredUserEntitlement(Base):
    """Cosmetic item unlocked/purchased by a registered user."""

    __tablename__ = "user_entitlements"
    __table_args__ = (
        UniqueConstraint("username", "item_key", name="uq_user_entitlement_item"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    username = Column(
        String(32), ForeignKey("users.username"), index=True, nullable=False
    )
    item_key = Column(String(96), nullable=False)
    source = Column(String(24), nullable=False, default="STORE")
    transaction_ref = Column(String(128), nullable=True)
    granted_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredLeague(Base):
    """Player-created league with isolated ranking (2 to 4 registered human members)."""

    __tablename__ = "leagues"

    id = Column(String(36), primary_key=True)
    name = Column(String(64), nullable=False)
    invite_code = Column(String(16), unique=True, index=True, nullable=False)
    created_by = Column(String(32), ForeignKey("users.username"), nullable=True)
    created_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredLeagueMember(Base):
    """Membership linking registered users to a league."""

    __tablename__ = "league_members"

    league_id = Column(String(36), ForeignKey("leagues.id"), primary_key=True)
    username = Column(
        String(32), ForeignKey("users.username"), primary_key=True, index=True
    )
    role = Column(String(16), nullable=False, default="MEMBER")  # "OWNER" | "MEMBER"
    joined_at = Column(Integer, nullable=False, default=lambda: int(time.time()))


class StoredMatch(Base):
    """Completed game outcome persisted once per finished game."""

    __tablename__ = "matches"

    game_id = Column(String(64), primary_key=True)
    edition = Column(String(16), nullable=False, server_default=ILHA)
    room_code = Column(String(16), index=True, nullable=True)
    league_id = Column(String(36), index=True, nullable=True)
    is_ranked = Column(Boolean, nullable=False, default=True)
    mode = Column(String(16), nullable=False, default="SOLO")
    map_template = Column(String(24), nullable=False, default="BASE")
    vps_to_win = Column(Integer, nullable=False, default=10)
    num_turns = Column(Integer, nullable=False, default=0)
    winning_color = Column(String(16), nullable=False)
    winner_name = Column(String(64), nullable=False)
    winner_username = Column(String(32), index=True, nullable=True)
    winner_is_bot = Column(Boolean, nullable=False, default=False)
    finished_at = Column(
        Integer, index=True, nullable=False, default=lambda: int(time.time())
    )


class StoredMatchParticipant(Base):
    """Per-seat participation record linking finished games back to registered users."""

    __tablename__ = "match_participants"
    __table_args__ = (
        UniqueConstraint("game_id", "color", name="uq_match_participant_game_color"),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    game_id = Column(
        String(64), ForeignKey("matches.game_id"), index=True, nullable=False
    )
    color = Column(String(16), nullable=False)
    seat_kind = Column(String(16), nullable=False)  # "USER" | "GUEST" | "BOT"
    username = Column(
        String(32), ForeignKey("users.username"), index=True, nullable=True
    )
    player_key = Column(String(32), nullable=False)
    display_name = Column(String(64), nullable=False)
    victory_points = Column(Integer, nullable=False, default=0)
    is_winner = Column(Boolean, nullable=False, default=False)
    has_longest_road = Column(Boolean, nullable=False, default=False)
    has_largest_army = Column(Boolean, nullable=False, default=False)


db = SQLAlchemy(metadata=metadata)


@contextmanager
def database_session():
    database_url = os.environ.get(
        "DATABASE_URL",
        "postgresql://catanatron:victorypoint@127.0.0.1:5432/catanatron_db",
    )
    engine = create_engine(database_url)
    session = Session(engine)
    try:
        yield session
    finally:
        session.expunge_all()
        session.close()


def init_presence_metadata(
    seat_meta: dict[str, dict],
    seat_tokens_by_color: dict[str, str | None] | None = None,
    now: int | None = None,
) -> dict[str, dict]:
    """Attach presence, ownership, and original identity fields per color seat."""
    ts = int(now if now is not None else time.time())
    tokens = seat_tokens_by_color or {}
    enriched: dict[str, dict] = {}
    for color, raw in seat_meta.items():
        meta = dict(raw or {})
        player_key = str(meta.get("player_key") or "HUMAN")
        seat_kind = str(
            meta.get("seat_kind")
            or (
                "BOT"
                if player_key != "HUMAN"
                else ("USER" if meta.get("username") else "GUEST")
            )
        )
        uname = meta.get("username") if seat_kind == "USER" else None
        dname = str(meta.get("display_name") or COLOR_LABELS_PT.get(color, color))
        avatar = dict(meta.get("avatar_config") or {})
        tok = meta.get("seat_token")
        if not tok and color in tokens:
            tok = tokens.get(color)

        meta.setdefault("color", color)
        meta["seat_kind"] = seat_kind
        meta["username"] = uname
        meta["player_key"] = player_key
        meta["display_name"] = dname
        meta["avatar_config"] = avatar
        if tok:
            meta["seat_token"] = str(tok)
        elif "seat_token" in meta:
            meta["seat_token"] = None

        meta.setdefault("original_player_key", player_key)
        meta.setdefault("original_seat_kind", seat_kind)
        meta.setdefault("original_username", uname)
        meta.setdefault("original_display_name", dname)
        meta.setdefault("original_avatar_config", dict(avatar))
        meta.setdefault("last_seen_at", ts)
        meta.setdefault("taken_over_by_bot", False)
        meta.setdefault("takeover_reason", None)
        enriched[color] = meta
    return enriched


def load_game_seat_metadata(stored_game: StoredGame) -> dict[str, dict]:
    """Load per-color metadata for a StoredGame, falling back to its StoredRoom if needed."""
    parsed: dict[str, dict] = {}
    if stored_game.seat_metadata_json:
        try:
            raw = json.loads(stored_game.seat_metadata_json)
            if isinstance(raw, dict):
                parsed = raw
        except Exception:
            parsed = {}

    seat_tokens_by_color: dict[str, str | None] | None = None
    if not parsed:
        room = get_room_by_game_id(stored_game.uuid)
        if room is not None:
            try:
                for seat in json.loads(room.seats_json):
                    c = seat["color"]
                    p_key = seat.get("player_key", "HUMAN")
                    is_bot = p_key != "HUMAN"
                    uname = seat.get("username") if not is_bot else None
                    parsed[c] = {
                        "color": c,
                        "seat_kind": "BOT" if is_bot else ("USER" if uname else "GUEST"),
                        "username": uname,
                        "player_key": p_key,
                        "display_name": seat.get("player_name")
                        or COLOR_LABELS_PT.get(c, c),
                        "avatar_config": seat.get("avatar_config") or {},
                        "seat_token": seat.get("seat_token"),
                    }
            except Exception:
                parsed = {}
    elif any(
        isinstance(m, dict)
        and str(m.get("original_player_key") or m.get("player_key") or "") == "HUMAN"
        and not m.get("seat_token")
        for m in parsed.values()
    ):
        room = get_room_by_game_id(stored_game.uuid)
        if room is not None:
            try:
                seat_tokens_by_color = {
                    seat["color"]: seat.get("seat_token")
                    for seat in json.loads(room.seats_json)
                    if seat.get("player_key") == "HUMAN"
                }
            except Exception:
                seat_tokens_by_color = None

    if not parsed:
        return {}
    return init_presence_metadata(parsed, seat_tokens_by_color=seat_tokens_by_color)


def is_multiplayer_game(stored_game: StoredGame, seat_meta: dict[str, dict]) -> bool:
    if get_room_by_game_id(stored_game.uuid) is not None:
        return True
    orig_human_count = sum(
        1
        for meta in seat_meta.values()
        if str(meta.get("original_player_key") or meta.get("player_key") or "")
        == "HUMAN"
    )
    return orig_human_count >= 2


def _seat_matches_caller(
    meta: dict,
    auth_user: StoredUser | None,
    seat_token: str | None,
    allow_open_local_guest: bool,
) -> bool:
    if str(meta.get("original_player_key") or meta.get("player_key") or "") != "HUMAN":
        return False
    orig_uname = meta.get("original_username") or meta.get("username")
    if auth_user is not None and orig_uname and orig_uname == auth_user.username:
        return True
    stored_tok = meta.get("seat_token")
    if (
        seat_token
        and stored_tok
        and hmac.compare_digest(
            str(stored_tok).encode("utf-8"), str(seat_token).encode("utf-8")
        )
    ):
        return True
    if allow_open_local_guest and not stored_tok and orig_uname is None:
        return True
    return False


def authorize_seat_caller(
    stored_game: StoredGame,
    seat_meta: dict[str, dict],
    preferred_color: str | None = None,
    auth_user: StoredUser | None = None,
    seat_token: str | None = None,
) -> str | None:
    """Resolve which seat color the caller is authorized to manage."""
    has_room = get_room_by_game_id(stored_game.uuid) is not None
    any_tokens = any(bool(m.get("seat_token")) for m in seat_meta.values())
    allow_open_local_guest = (not has_room) and (not any_tokens)

    if preferred_color:
        col = str(preferred_color).strip().upper()
        meta = seat_meta.get(col)
        if meta and _seat_matches_caller(
            meta, auth_user, seat_token, allow_open_local_guest
        ):
            return col
        return None

    for col, meta in seat_meta.items():
        if _seat_matches_caller(
            meta, auth_user, seat_token, allow_open_local_guest=False
        ):
            return col

    if allow_open_local_guest:
        for col, meta in seat_meta.items():
            if _seat_matches_caller(
                meta, auth_user, seat_token, allow_open_local_guest=True
            ):
                return col
    return None


def _stored_game_is_finished(stored_game: StoredGame) -> bool:
    if db.session.get(StoredMatch, stored_game.uuid) is not None:
        return True
    try:
        doc = json.loads(stored_game.head_state)
        vps_to_win = int(doc.get("game", {}).get("vps_to_win", 10))
        ps = doc.get("player_state", {})
        colors = doc.get("colors", [])
        max_vp = max(
            (
                int(ps.get(f"P{idx}_ACTUAL_VICTORY_POINTS", 0))
                for idx in range(len(colors))
            ),
            default=0,
        )
        if max_vp < vps_to_win:
            return False
        game = get_game_state(stored_game.uuid)
        return game is not None and game.winning_color() is not None
    except Exception:
        return False


def _apply_takeover_to_seat(meta: dict, reason: str, now: int) -> None:
    orig_name = str(
        meta.get("original_display_name")
        or meta.get("display_name")
        or COLOR_LABELS_PT.get(meta.get("color", ""), "Jogador")
    )
    if orig_name.endswith(" (Bot)"):
        orig_name = orig_name[:-6]
    orig_avatar = dict(
        meta.get("original_avatar_config") or meta.get("avatar_config") or {}
    )
    meta["original_player_key"] = (
        meta.get("original_player_key") or meta.get("player_key") or "HUMAN"
    )
    meta["original_seat_kind"] = (
        meta.get("original_seat_kind") or meta.get("seat_kind") or "GUEST"
    )
    if "original_username" not in meta:
        meta["original_username"] = meta.get("username")
    meta["original_display_name"] = orig_name
    meta["original_avatar_config"] = orig_avatar
    meta["taken_over_by_bot"] = True
    meta["takeover_reason"] = reason
    meta["player_key"] = TAKEOVER_BOT_SPEC
    meta["seat_kind"] = "BOT"
    meta["username"] = None
    meta["display_name"] = f"{orig_name[:42]} (Bot)"
    meta["avatar_config"] = orig_avatar
    meta.setdefault("last_seen_at", now)


def touch_seat_heartbeat(
    game_id: str, color: str, now: int | None = None
) -> bool:
    stored = db.session.get(StoredGame, game_id)
    if stored is None:
        return False
    seat_meta = load_game_seat_metadata(stored)
    col = str(color).strip().upper()
    meta = seat_meta.get(col)
    if not meta:
        return False
    if meta.get("taken_over_by_bot"):
        return False
    if str(meta.get("original_player_key") or meta.get("player_key") or "") != "HUMAN":
        return False
    ts = int(now if now is not None else time.time())
    meta["last_seen_at"] = ts
    stored.seat_metadata_json = json.dumps(seat_meta)
    db.session.commit()
    return True


def promote_seat_to_bot(
    game_id: str,
    color: str,
    reason: str = "DISCONNECTED",
    now: int | None = None,
) -> bool:
    stored = db.session.get(StoredGame, game_id)
    if stored is None or _stored_game_is_finished(stored):
        return False
    seat_meta = load_game_seat_metadata(stored)
    col = str(color).strip().upper()
    meta = seat_meta.get(col)
    if not meta:
        return False
    if str(meta.get("original_player_key") or meta.get("player_key") or "") != "HUMAN":
        return False
    if meta.get("taken_over_by_bot"):
        return False

    doc = json.loads(stored.head_state)
    colors = doc.get("colors", [])
    if col not in colors:
        return False
    idx = colors.index(col)
    specs = json.loads(stored.player_specs)
    specs[idx] = TAKEOVER_BOT_SPEC

    ts = int(now if now is not None else time.time())
    _apply_takeover_to_seat(meta, reason=reason, now=ts)

    stored.player_specs = json.dumps(specs)
    stored.seat_metadata_json = json.dumps(seat_meta)
    db.session.commit()
    return True


def reclaim_seat_from_bot(
    game_id: str, color: str, now: int | None = None
) -> bool:
    stored = db.session.get(StoredGame, game_id)
    if stored is None or _stored_game_is_finished(stored):
        return False
    seat_meta = load_game_seat_metadata(stored)
    col = str(color).strip().upper()
    meta = seat_meta.get(col)
    if not meta or not meta.get("taken_over_by_bot"):
        return False

    doc = json.loads(stored.head_state)
    colors = doc.get("colors", [])
    if col not in colors:
        return False
    idx = colors.index(col)
    specs = json.loads(stored.player_specs)
    orig_key = str(meta.get("original_player_key") or "HUMAN")
    specs[idx] = orig_key

    ts = int(now if now is not None else time.time())
    meta["taken_over_by_bot"] = False
    meta["takeover_reason"] = None
    meta["player_key"] = orig_key
    meta["seat_kind"] = str(meta.get("original_seat_kind") or "GUEST")
    meta["username"] = (
        meta.get("original_username") if meta["seat_kind"] == "USER" else None
    )
    meta["display_name"] = str(
        meta.get("original_display_name") or COLOR_LABELS_PT.get(col, col)
    )
    meta["avatar_config"] = dict(meta.get("original_avatar_config") or {})
    meta["last_seen_at"] = ts

    stored.player_specs = json.dumps(specs)
    stored.seat_metadata_json = json.dumps(seat_meta)
    db.session.commit()
    return True


def is_game_paused(game_id: str) -> bool:
    """True when the game belongs to a room explicitly saved/paused."""
    room = get_room_by_game_id(game_id)
    return bool(room is not None and room.status == "PAUSED")


def get_game_pause_info(game_id: str) -> dict | None:
    room = get_room_by_game_id(game_id)
    if room is None or room.status != "PAUSED":
        return None
    try:
        cfg = json.loads(room.config_json or "{}")
    except Exception:
        cfg = {}
    return {
        "room_code": room.room_code,
        "saved_at": cfg.get("saved_at"),
        "saved_by_name": cfg.get("saved_by_name"),
        "saved_by_color": cfg.get("saved_by_color"),
        "saved_turn": cfg.get("saved_turn"),
    }


def _extract_game_summary_from_stored(
    stored: StoredGame | None,
) -> tuple[int, dict[str, int]]:
    if stored is None:
        return 0, {}
    try:
        doc = json.loads(stored.head_state or "{}")
    except Exception:
        return 0, {}
    colors = doc.get("colors") or []
    ps = doc.get("player_state") or {}
    vps_by_color: dict[str, int] = {}
    for idx, color in enumerate(colors):
        key = f"P{idx}"
        vp = ps.get(f"{key}_ACTUAL_VICTORY_POINTS")
        if vp is None:
            vp = ps.get(f"{key}_VICTORY_POINTS", 0)
        try:
            vps_by_color[str(color)] = int(vp or 0)
        except Exception:
            vps_by_color[str(color)] = 0
    num_turns = int(doc.get("num_turns") or 0)
    return num_turns, vps_by_color


def _restore_all_human_seats(stored: StoredGame, ts: int) -> bool:
    """Ensure every originally-human seat is restored to HUMAN with a fresh last_seen_at."""
    seat_meta = load_game_seat_metadata(stored)
    if not seat_meta:
        return False
    try:
        doc = json.loads(stored.head_state or "{}")
        colors = doc.get("colors", [])
        specs = json.loads(stored.player_specs or "[]")
    except Exception:
        return False

    changed = False
    for col, meta in seat_meta.items():
        orig_key = str(meta.get("original_player_key") or meta.get("player_key") or "")
        if orig_key != "HUMAN":
            continue
        if col in colors:
            idx = colors.index(col)
            if idx < len(specs) and specs[idx] != "HUMAN":
                specs[idx] = "HUMAN"
                changed = True
        if meta.get("taken_over_by_bot"):
            meta["taken_over_by_bot"] = False
            meta["takeover_reason"] = None
            meta["player_key"] = "HUMAN"
            meta["seat_kind"] = str(meta.get("original_seat_kind") or "GUEST")
            meta["username"] = (
                meta.get("original_username") if meta["seat_kind"] == "USER" else None
            )
            meta["display_name"] = str(
                meta.get("original_display_name") or COLOR_LABELS_PT.get(col, col)
            )
            meta["avatar_config"] = dict(meta.get("original_avatar_config") or {})
            changed = True
        if meta.get("last_seen_at") != ts:
            meta["last_seen_at"] = ts
            changed = True

    if changed:
        stored.player_specs = json.dumps(specs)
        stored.seat_metadata_json = json.dumps(seat_meta)
    return changed


def pause_game(
    game_id: str,
    saved_by_color: str | None = None,
    saved_by_name: str | None = None,
    now: int | None = None,
) -> StoredRoom:
    """Freeze a multiplayer room match in PAUSED state so players can resume later."""
    stored = db.session.get(StoredGame, game_id)
    if stored is None:
        abort(404, description="Partida não encontrada")
    if _stored_game_is_finished(stored):
        abort(400, description="Esta partida já foi concluída.")
    room = get_room_by_game_id(game_id)
    if room is None:
        abort(400, description="Apenas partidas criadas em sala podem ser salvas e pausadas.")

    ts = int(now if now is not None else time.time())
    _restore_all_human_seats(stored, ts)

    num_turns, vps_by_color = _extract_game_summary_from_stored(stored)
    cfg = json.loads(room.config_json or "{}")
    cfg["saved_at"] = ts
    cfg["saved_by_color"] = saved_by_color
    cfg["saved_by_name"] = saved_by_name or COLOR_LABELS_PT.get(
        str(saved_by_color or ""), "Jogador"
    )
    cfg["saved_turn"] = num_turns
    cfg["saved_vps"] = vps_by_color

    seats = json.loads(room.seats_json or "[]")
    for seat in seats:
        seat.pop("resume_last_seen_at", None)
        seat.pop("board_ready_at", None)

    room.status = "PAUSED"
    room.config_json = json.dumps(cfg)
    room.seats_json = json.dumps(seats)
    db.session.commit()
    return room


def _match_seat_for_caller(
    seats: list[dict],
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
) -> dict | None:
    tokens = _collect_candidate_tokens(caller_tokens=caller_tokens)
    for seat in seats:
        if seat.get("player_key") != "HUMAN":
            continue
        if seat.get("seat_token") and any(
            _tokens_equal(seat.get("seat_token"), tok) for tok in tokens
        ):
            return seat
    if auth_user is not None:
        for seat in seats:
            if (
                seat.get("player_key") == "HUMAN"
                and seat.get("seat_kind") == "USER"
                and seat.get("username") == auth_user.username
            ):
                return seat
    return None


def touch_resume_presence(
    room: StoredRoom,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
    now: int | None = None,
) -> str | None:
    """Record that a human seat is actively present in a PAUSED room's resume lobby."""
    if room.status != "PAUSED":
        return None
    seats = json.loads(room.seats_json or "[]")
    matched = _match_seat_for_caller(seats, caller_tokens=caller_tokens, auth_user=auth_user)
    if matched is None:
        return None
    ts = int(now if now is not None else time.time())
    if int(matched.get("resume_last_seen_at") or 0) != ts:
        matched["resume_last_seen_at"] = ts
        room.seats_json = json.dumps(seats)
        db.session.commit()
    return str(matched.get("color"))


def clear_resume_presence(
    room: StoredRoom,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
) -> str | None:
    """Clear a human seat's resume presence immediately when leaving the resume lobby."""
    if room.status != "PAUSED":
        return None
    seats = json.loads(room.seats_json or "[]")
    matched = _match_seat_for_caller(seats, caller_tokens=caller_tokens, auth_user=auth_user)
    if matched is None:
        return None
    if "resume_last_seen_at" in matched:
        matched.pop("resume_last_seen_at", None)
        room.seats_json = json.dumps(seats)
        db.session.commit()
    return str(matched.get("color"))


def resume_room_game(
    room: StoredRoom,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
    now: int | None = None,
) -> tuple[StoredRoom, str]:
    """Unpause a PAUSED room only if the host requests it AND all human seats are present."""
    if room.status != "PAUSED" or not room.game_id:
        abort(400, description="Esta sala não está com uma partida salva aguardando retomada.")

    if not _is_room_host(room, caller_tokens=caller_tokens, auth_user=auth_user):
        abort(403, description="Apenas quem criou a sala pode retomar a partida.")

    ts = int(now if now is not None else time.time())
    seats = json.loads(room.seats_json or "[]")
    # Ensure the host's own seat counts as present right now
    host_seat = _match_seat_for_caller(
        seats, caller_tokens=caller_tokens, auth_user=auth_user
    )
    if host_seat is not None:
        host_seat["resume_last_seen_at"] = ts

    missing_humans: list[str] = []
    for seat in seats:
        if seat.get("player_key") != "HUMAN":
            continue
        last_seen = int(seat.get("resume_last_seen_at") or 0)
        if last_seen <= 0 or (ts - last_seen) > RESUME_PRESENCE_TTL_SECONDS:
            missing_humans.append(
                str(seat.get("player_name") or COLOR_LABELS_PT.get(seat["color"], seat["color"]))
            )

    if missing_humans:
        names_str = ", ".join(missing_humans)
        abort(
            409,
            description=(
                f"Aguardando todos os jogadores humanos entrarem na sala para continuar: {names_str}."
            ),
        )

    stored = db.session.get(StoredGame, room.game_id)
    if stored is None:
        abort(404, description="Partida salva não encontrada.")
    if _stored_game_is_finished(stored):
        abort(400, description="Esta partida já foi concluída.")

    _restore_all_human_seats(stored, ts)
    for seat in seats:
        seat.pop("resume_last_seen_at", None)

    room.status = "IN_PROGRESS"
    room.seats_json = json.dumps(seats)
    db.session.commit()
    return room, room.game_id


def update_board_readiness(
    room: StoredRoom, caller_tokens: list[str], auth_user: StoredUser | None,
    ready: bool | None,
) -> list[str]:
    seats = json.loads(room.seats_json or "[]")
    human_seats = [seat for seat in seats if seat.get("player_key") == "HUMAN"]
    caller = _match_seat_for_caller(human_seats, caller_tokens, auth_user)
    if ready is not None and caller is None:
        abort(403, description="Apenas jogadores da mesa podem confirmar a retomada.")
    if room.status != "PAUSED":
        return []

    ts = int(time.time())
    if caller is not None and ready is not None:
        if ready:
            caller["board_ready_at"] = ts
        else:
            caller.pop("board_ready_at", None)
        room.seats_json = json.dumps(seats)
    ready_colors = [
        seat["color"] for seat in human_seats
        if ts - int(seat.get("board_ready_at") or 0) <= RESUME_PRESENCE_TTL_SECONDS
    ]
    if ready and len(ready_colors) == len(human_seats):
        stored = db.session.get(StoredGame, room.game_id)
        if stored is None:
            abort(404, description="Partida salva não encontrada.")
        if _stored_game_is_finished(stored):
            abort(400, description="Esta partida já foi concluída.")
        _restore_all_human_seats(stored, ts)
        for seat in seats:
            seat.pop("board_ready_at", None)
            seat.pop("resume_last_seen_at", None)
        room.seats_json = json.dumps(seats)
        room.status = "IN_PROGRESS"
    if ready is not None:
        db.session.commit()
    return ready_colors


def get_disconnected_human_seats(
    game_id: str,
    now: int | None = None,
    timeout_seconds: int = TAKEOVER_TIMEOUT_SECONDS,
) -> list[str]:
    """Report absent human seats without mutating their ownership."""
    if is_game_paused(game_id):
        return []
    if db.session.get(StoredMatch, game_id) is not None:
        return []
    stored = db.session.get(StoredGame, game_id)
    if stored is None:
        return []
    seat_meta = load_game_seat_metadata(stored)
    if not seat_meta or not is_multiplayer_game(stored, seat_meta):
        return []

    ts = int(now if now is not None else time.time())
    active_humans = [
        c
        for c, m in seat_meta.items()
        if str(m.get("original_player_key") or m.get("player_key") or "") == "HUMAN"
        and not m.get("taken_over_by_bot")
    ]
    return [
        color for color in active_humans
        if ts - int(seat_meta[color].get("last_seen_at") or ts) >= timeout_seconds
    ]


def upsert_game_state(
    game: Game, session_param=None, seat_metadata_by_color: dict | None = None,
    edition: str = ILHA,
):
    """Save a game: create its row the first time, then append what is new."""
    session = session_param or db.session
    head = get_state_index(game.state)
    document = json.dumps(state_to_json(game))
    stored = session.get(StoredGame, game.id)

    if stored is None:
        stored = StoredGame(
            uuid=game.id,
            edition=edition,
            schema_version=SCHEMA_VERSION,
            player_specs=json.dumps(
                [REGISTRY.spec_of(player) for player in game.state.players]
            ),
            base_index=head,
            base_state=document,
            head_index=head,
            head_state=document,
            seat_metadata_json=(
                json.dumps(init_presence_metadata(seat_metadata_by_color))
                if seat_metadata_by_color is not None
                else None
            ),
        )
        session.add(stored)

    for index in range(stored.head_index, head):
        record = game.state.action_records[index]
        session.add(
            StoredAction(
                uuid=game.id,
                index=index,
                payload=json.dumps(action_record_to_json(record)),
            )
        )

    stored.head_index = head
    stored.head_state = document
    session.commit()
    return stored


def get_game_state(game_id, state_index=None) -> Game | None:
    """Materialize a game at ``state_index``, or at its latest state."""
    session = db.session
    if state_index is None:
        stored = (
            session.query(StoredGame)
            .options(undefer(StoredGame.head_state))
            .filter(StoredGame.uuid == game_id)
            .first()
        )
    else:
        stored = session.get(StoredGame, game_id)
    if stored is None:
        abort(404)
    if stored.schema_version != SCHEMA_VERSION:
        abort(410, description=f"game was stored by schema v{stored.schema_version}")

    target = stored.head_index if state_index is None else state_index
    if not stored.base_index <= target <= stored.head_index:
        abort(404)

    at_head = target == stored.head_index
    document = json.loads(stored.head_state if at_head else stored.base_state)

    specs = json.loads(stored.player_specs)
    colors = [Color[c] for c in document["colors"]]
    players = [REGISTRY.build(spec, color) for spec, color in zip(specs, colors)]
    game = state_from_json(document, players)
    if at_head:
        return game

    log = (
        session.query(StoredAction)
        .filter(
            StoredAction.uuid == game_id,
            StoredAction.index >= stored.base_index,
            StoredAction.index < target,
        )
        .order_by(StoredAction.index)
        .all()
    )
    session.commit()
    if len(log) != target - stored.base_index:
        abort(500, description=f"game {game_id} is missing actions before {target}")

    for entry in log:
        record = action_record_from_json(json.loads(entry.payload))
        game.execute(record.action, validate_action=False, action_record=record)
    return game


# ===== Multiplayer Room Helpers =====
def _generate_room_code(session) -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(20):
        code = "".join(random.choices(alphabet, k=6))
        if session.get(StoredRoom, code) is None:
            return code
    return uuid.uuid4().hex[:6].upper()


def _tokens_equal(left: str | None, right: str | None) -> bool:
    if not left or not right:
        return False
    return hmac.compare_digest(str(left).encode("utf-8"), str(right).encode("utf-8"))


def _collect_candidate_tokens(
    caller_token: str | None = None,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for raw in ([caller_token] if caller_token else []) + list(caller_tokens or ()):
        clean = str(raw).strip() if raw is not None else ""
        if clean and clean not in seen:
            seen.add(clean)
            ordered.append(clean)
    return ordered


def _is_room_host(
    room: StoredRoom,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
    raw_config: dict | None = None,
    seats: list[dict] | None = None,
) -> bool:
    tokens = _collect_candidate_tokens(caller_tokens=caller_tokens)
    if any(_tokens_equal(tok, room.host_token) for tok in tokens):
        return True
    if auth_user is None:
        return False

    cfg = raw_config if raw_config is not None else json.loads(room.config_json)
    host_uname = cfg.get("host_username")
    if host_uname and host_uname == auth_user.username:
        return True

    parsed_seats = seats if seats is not None else json.loads(room.seats_json)
    for seat in parsed_seats:
        if _tokens_equal(seat.get("seat_token"), room.host_token):
            if seat.get("username") == auth_user.username:
                return True
    return False


def serialize_room(
    room: StoredRoom,
    caller_token: str | None = None,
    auth_user: StoredUser | None = None,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
) -> dict:
    edition = room.edition
    official_names = official_bot_names(edition)
    edition_avatars = bot_avatars(edition)
    raw_config = json.loads(room.config_json)
    config = {k: v for k, v in raw_config.items() if k != "host_username"}
    if config.get("dice_mode") not in VALID_DICE_MODES:
        config["dice_mode"] = "random"
    config["bot_speed"] = normalize_bot_speed(config.get("bot_speed")) or "normal"
    seats = json.loads(room.seats_json)
    if not normalize_bot_difficulty(config.get("bot_difficulty")):
        first_bot = next((s for s in seats if s.get("player_key") != "HUMAN"), None)
        config["bot_difficulty"] = (
            infer_bot_difficulty_from_key(first_bot.get("player_key"))
            if first_bot
            else "medium"
        )
    tokens = _collect_candidate_tokens(caller_token, caller_tokens)
    my_color = None
    token_matched_color = None
    is_host = _is_room_host(
        room,
        caller_tokens=tokens,
        auth_user=auth_user,
        raw_config=raw_config,
        seats=seats,
    )

    user_names = [
        s.get("username")
        for s in seats
        if s.get("player_key") == "HUMAN" and s.get("username")
    ]
    avatars = _load_avatars_by_username(user_names)

    public_seats = []
    used_bot_names = {
        s.get("player_name")
        for s in seats
        if s.get("player_key") != "HUMAN"
        and s.get("player_name") in official_names
    }
    for seat in seats:
        is_bot = seat["player_key"] != "HUMAN"
        uname = seat.get("username") if not is_bot else None
        seat_kind = (
            "BOT"
            if is_bot
            else (seat.get("seat_kind") or ("USER" if uname else "GUEST"))
        )
        matched_by_token = bool(
            seat.get("seat_token")
            and any(_tokens_equal(seat.get("seat_token"), tok) for tok in tokens)
        )
        matched_by_user = bool(
            auth_user is not None
            and not is_bot
            and seat_kind == "USER"
            and uname == auth_user.username
        )
        is_me = matched_by_token or matched_by_user
        if matched_by_token:
            token_matched_color = seat["color"]
            my_color = seat["color"]
        elif matched_by_user and token_matched_color is None and my_color is None:
            my_color = seat["color"]

        if is_bot:
            raw_name = seat.get("player_name")
            if raw_name in official_names:
                resolved_name = raw_name
            else:
                resolved_name = pick_bot_names(1, exclude=used_bot_names, edition=edition)[0]
                used_bot_names.add(resolved_name)
            seat_avatar = sanitize_avatar_config(seat.get("avatar_config")) or dict(
                edition_avatars.get(resolved_name) or {}
            )
        elif seat_kind == "USER" and uname:
            resolved_name = seat["player_name"]
            seat_avatar = avatars.get(uname, {})
        else:
            raw_human_name = str(seat.get("player_name") or "").strip()
            if not seat.get("seat_token") and raw_human_name in LEGACY_OPEN_SEAT_NAMES:
                resolved_name = OPEN_SEAT_NAME
            else:
                resolved_name = raw_human_name or OPEN_SEAT_NAME
            seat_avatar = filter_unlocked_avatar_config(
                seat.get("avatar_config"), wins=0
            )

        now_ts = int(time.time())
        last_resume_seen = int(seat.get("resume_last_seen_at") or 0)
        resume_present = (
            True
            if is_bot
            else (
                last_resume_seen > 0
                and (now_ts - last_resume_seen) <= RESUME_PRESENCE_TTL_SECONDS
            )
        )
        saved_vps_map = (
            raw_config.get("saved_vps")
            if isinstance(raw_config.get("saved_vps"), dict)
            else {}
        )

        seat_payload = {
            "color": seat["color"],
            "player_key": seat["player_key"],
            "player_name": resolved_name,
            "is_bot": is_bot,
            "claimed": bool(seat.get("seat_token")) or is_bot,
            "is_me": is_me,
            "seat_kind": seat_kind,
            "username": uname,
            "avatar_config": seat_avatar,
        }
        if room.status == "PAUSED":
            seat_payload["resume_present"] = resume_present
            if seat["color"] in saved_vps_map:
                seat_payload["victory_points"] = int(saved_vps_map[seat["color"]] or 0)
        public_seats.append(seat_payload)

    room_payload = {
        "edition": edition,
        "room_code": room.room_code,
        "status": room.status,
        "game_id": room.game_id,
        "is_host": is_host,
        "my_color": my_color,
        "config": config,
        "seats": public_seats,
    }
    league_id = config.get("league_id")
    if league_id:
        league_info = validate_league_room_roster(str(league_id), seats)
        if league_info is not None:
            room_payload["league_info"] = league_info
            config["league_name"] = league_info["name"]
    if room.status == "PAUSED":
        human_seats = [s for s in public_seats if not s["is_bot"]]
        room_payload["all_humans_present"] = all(
            bool(s.get("resume_present")) for s in human_seats
        )
        room_payload["saved_info"] = {
            "saved_at": raw_config.get("saved_at"),
            "saved_by_name": raw_config.get("saved_by_name"),
            "saved_by_color": raw_config.get("saved_by_color"),
            "num_turns": int(raw_config.get("saved_turn") or 0),
            "vps_by_color": (
                dict(raw_config.get("saved_vps"))
                if isinstance(raw_config.get("saved_vps"), dict)
                else {}
            ),
        }
    return room_payload


def ensure_schema_columns(engine) -> None:
    """Idempotently add new columns when upgrading an existing SQLite/Postgres DB."""
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    alter_statements: list[str] = []

    if_not_exists = "IF NOT EXISTS " if engine.dialect.name == "postgresql" else ""
    for table in ("games", "rooms", "matches"):
        if table in tables and not any(
            col["name"] == "edition" for col in inspector.get_columns(table)
        ):
            alter_statements.append(
                f"ALTER TABLE {table} ADD COLUMN {if_not_exists}"
                "edition VARCHAR(16) NOT NULL DEFAULT 'ilha'"
            )

    if "users" in tables:
        user_cols = {col["name"] for col in inspector.get_columns("users")}
        if "password_hash" not in user_cols:
            alter_statements.append(
                "ALTER TABLE users ADD COLUMN password_hash VARCHAR(256)"
            )
        if "google_sub" not in user_cols:
            alter_statements.append("ALTER TABLE users ADD COLUMN google_sub VARCHAR(64)")
        if "email" not in user_cols:
            alter_statements.append("ALTER TABLE users ADD COLUMN email VARCHAR(255)")
        if "republica_avatar_json" not in user_cols:
            alter_statements.append(
                f"ALTER TABLE users ADD COLUMN {if_not_exists}republica_avatar_json TEXT"
            )
        if "avatar_json" not in user_cols:
            alter_statements.append(
                "ALTER TABLE users ADD COLUMN avatar_json TEXT DEFAULT '{}'"
            )
        if "created_at" not in user_cols:
            alter_statements.append(
                "ALTER TABLE users ADD COLUMN created_at INTEGER DEFAULT 0"
            )

    if "games" in tables:
        game_cols = {col["name"] for col in inspector.get_columns("games")}
        if "seat_metadata_json" not in game_cols:
            alter_statements.append("ALTER TABLE games ADD COLUMN seat_metadata_json TEXT")
        if "trade_auto_decline" not in game_cols:
            alter_statements.append(
                f"ALTER TABLE games ADD COLUMN {if_not_exists}"
                "trade_auto_decline VARCHAR(64) NOT NULL DEFAULT ''"
            )

    added_award_cols = False
    if "match_participants" in tables:
        part_cols = {
            col["name"] for col in inspector.get_columns("match_participants")
        }
        if "has_longest_road" not in part_cols:
            alter_statements.append(
                "ALTER TABLE match_participants ADD COLUMN has_longest_road BOOLEAN DEFAULT FALSE"
            )
            added_award_cols = True
        if "has_largest_army" not in part_cols:
            alter_statements.append(
                "ALTER TABLE match_participants ADD COLUMN has_largest_army BOOLEAN DEFAULT FALSE"
            )
            added_award_cols = True

    added_match_league_cols = False
    if "matches" in tables:
        match_cols = {col["name"] for col in inspector.get_columns("matches")}
        if "league_id" not in match_cols:
            alter_statements.append(
                "ALTER TABLE matches ADD COLUMN league_id VARCHAR(36)"
            )
            added_match_league_cols = True
        if "is_ranked" not in match_cols:
            alter_statements.append(
                "ALTER TABLE matches ADD COLUMN is_ranked BOOLEAN DEFAULT TRUE"
            )
            added_match_league_cols = True

    if alter_statements:
        with engine.begin() as conn:
            for stmt in alter_statements:
                conn.execute(text(stmt))
            if "users" in tables:
                conn.execute(
                    text(
                        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_google_sub ON users (google_sub)"
                    )
                )
            if added_match_league_cols and "matches" in tables:
                conn.execute(
                    text(
                        "CREATE INDEX IF NOT EXISTS ix_matches_league_id ON matches (league_id)"
                    )
                )
                conn.execute(
                    text("UPDATE matches SET is_ranked = TRUE WHERE is_ranked IS NULL")
                )
            if added_award_cols and "games" in tables:
                _backfill_match_participant_awards(conn)

    if {"matches", "match_participants", "games"}.issubset(tables):
        with engine.begin() as conn:
            _backfill_taken_over_match_participants(conn)

    if {"leagues", "league_members", "matches", "match_participants", "users"}.issubset(
        tables
    ):
        with engine.begin() as conn:
            _backfill_founders_league(conn)

    if {"rooms", "games", "game_actions", "matches", "match_participants"}.issubset(
        tables
    ):
        with engine.begin() as conn:
            _recover_room_after_longest_road_fix(conn, room_code="NWL2ZD")


FOUNDERS_LEAGUE_ID = "league-founders"
MAX_LEAGUE_MEMBERS = 4
MIN_LEAGUE_MEMBERS_TO_PLAY = 2
_LEAGUE_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _random_league_invite_code() -> str:
    return "LG-" + "".join(secrets.choice(_LEAGUE_CODE_ALPHABET) for _ in range(6))


def _backfill_founders_league(conn) -> bool:
    """One-time idempotent backfill: mirrors existing Multiplayer matches into the
    initial founders' league (e.g., João & Angelin) while preserving the global ranking."""
    try:
        conn.execute(
            text("UPDATE matches SET is_ranked = TRUE WHERE is_ranked IS NULL")
        )
        existing_count = conn.execute(text("SELECT COUNT(*) FROM leagues")).scalar() or 0
        if int(existing_count) > 0:
            return False

        founder_rows = conn.execute(
            text(
                "SELECT DISTINCT u.username, u.display_name, u.created_at "
                "FROM match_participants mp "
                "JOIN matches m ON m.game_id = mp.game_id "
                "JOIN users u ON u.username = mp.username "
                "WHERE m.mode = 'MULTIPLAYER' "
                "  AND m.edition = 'ilha' "
                "  AND mp.seat_kind = 'USER' "
                "  AND mp.username IS NOT NULL "
                "  AND (m.is_ranked IS NULL OR m.is_ranked = TRUE) "
                "ORDER BY u.created_at ASC, u.username ASC"
            )
        ).fetchall()

        if not (MIN_LEAGUE_MEMBERS_TO_PLAY <= len(founder_rows) <= MAX_LEAGUE_MEMBERS):
            return False

        usernames = [str(row[0]) for row in founder_rows]
        display_names = [
            (str(row[1] or row[0]).strip() or str(row[0])) for row in founder_rows
        ]
        if len(display_names) == 2:
            league_name = f"Liga {display_names[0]} & {display_names[1]}"[:64]
        else:
            league_name = (
                f"Liga {', '.join(display_names[:-1])} & {display_names[-1]}"
            )[:64]

        now_ts = int(time.time())
        invite_code = _random_league_invite_code()
        conn.execute(
            text(
                "INSERT INTO leagues (id, name, invite_code, created_by, created_at) "
                "VALUES (:id, :name, :code, :created_by, :created_at)"
            ),
            {
                "id": FOUNDERS_LEAGUE_ID,
                "name": league_name,
                "code": invite_code,
                "created_by": usernames[0],
                "created_at": now_ts,
            },
        )
        for uname in usernames:
            conn.execute(
                text(
                    "INSERT INTO league_members (league_id, username, role, joined_at) "
                    "VALUES (:lid, :uname, 'OWNER', :joined_at)"
                ),
                {"lid": FOUNDERS_LEAGUE_ID, "uname": uname, "joined_at": now_ts},
            )

        conn.execute(
            text(
                "UPDATE matches SET league_id = :lid, is_ranked = TRUE "
                "WHERE mode = 'MULTIPLAYER' AND league_id IS NULL AND edition = 'ilha' "
                "  AND (is_ranked IS NULL OR is_ranked = TRUE)"
            ),
            {"lid": FOUNDERS_LEAGUE_ID},
        )
        return True
    except Exception:
        return False


def _recover_room_after_longest_road_fix(conn, room_code: str = "NWL2ZD") -> bool:
    """One-time idempotent recovery for a match that ended prematurely due to the
    terminal-enemy-settlement Longest Road counting bug.

    Replays the full recorded action log from ``games.base_state`` using the fixed
    engine. Only mutates the database if the replayed match is genuinely still
    in progress (``game.winning_color() is None``), in which case it:
      1. Updates ``games.head_state`` with the corrected board & player scores
         while preserving live RNG / dice deck / dev deck state.
      2. Deletes the premature ``matches`` / ``match_participants`` outcome rows.
      3. Puts the room into ``PAUSED`` status so the original humans can resume
         from that exact move.
    """
    try:
        room_row = conn.execute(
            text(
                "SELECT room_code, status, game_id, config_json, seats_json "
                "FROM rooms WHERE room_code = :code"
            ),
            {"code": room_code},
        ).fetchone()
    except Exception:
        return False

    if not room_row:
        return False

    _, _status, game_id, config_raw, seats_raw = room_row
    if not game_id:
        return False

    try:
        cfg = json.loads(config_raw or "{}")
        if not isinstance(cfg, dict):
            cfg = {}
    except Exception:
        cfg = {}

    if cfg.get("longest_road_recovered"):
        return False

    # Only recover if a premature match completion was recorded for this game.
    match_row = conn.execute(
        text("SELECT game_id FROM matches WHERE game_id = :gid"),
        {"gid": game_id},
    ).fetchone()
    if match_row is None:
        return False

    game_row = conn.execute(
        text(
            "SELECT schema_version, player_specs, base_index, base_state, "
            "       head_index, head_state, seat_metadata_json "
            "FROM games WHERE uuid = :gid"
        ),
        {"gid": game_id},
    ).fetchone()
    if game_row is None:
        return False

    (
        schema_version,
        player_specs_raw,
        base_index,
        base_state_raw,
        head_index,
        head_state_raw,
        seat_meta_raw,
    ) = game_row
    if schema_version != SCHEMA_VERSION:
        return False

    action_rows = conn.execute(
        text(
            'SELECT payload FROM game_actions '
            'WHERE uuid = :gid AND "index" >= :start_idx AND "index" < :end_idx '
            'ORDER BY "index" ASC'
        ),
        {"gid": game_id, "start_idx": int(base_index), "end_idx": int(head_index)},
    ).fetchall()

    try:
        base_doc = json.loads(base_state_raw)
        old_head_doc = json.loads(head_state_raw)
        specs = json.loads(player_specs_raw)
        colors = [Color[c] for c in base_doc["colors"]]
        # Use SimplePlayer so startup recovery works before api.py registers web/bot specs.
        players = [SimplePlayer(color) for color in colors]
        game = state_from_json(base_doc, players)
        game.id = game_id
        if len(action_rows) == int(head_index) - int(base_index):
            serialized_records = [json.loads(payload_raw) for (payload_raw,) in action_rows]
        else:
            all_records = old_head_doc.get("action_records") or []
            if len(all_records) < int(head_index):
                return False
            serialized_records = all_records[int(base_index) : int(head_index)]
        for raw_rec in serialized_records:
            record = action_record_from_json(raw_rec)
            game.execute(record.action, validate_action=False, action_record=record)
    except Exception:
        import logging

        logging.getLogger(__name__).exception(
            "Failed to replay room %s (%s) during Longest Road recovery",
            room_code,
            game_id,
        )
        return False

    # Only undo match completion if the corrected engine confirms the game has NOT been won yet.
    if game.winning_color() is not None:
        return False

    new_head_doc = state_to_json(game)
    if "random_state" in old_head_doc:
        new_head_doc["random_state"] = old_head_doc["random_state"]
    if "dice_deck" in old_head_doc:
        new_head_doc["dice_deck"] = old_head_doc["dice_deck"]
    if "development_listdeck" in old_head_doc:
        new_head_doc["development_listdeck"] = old_head_doc["development_listdeck"]

    ts = int(time.time())
    updated_specs = list(specs)
    seat_meta: dict = {}
    try:
        parsed_meta = json.loads(seat_meta_raw or "{}")
        if isinstance(parsed_meta, dict):
            seat_meta = parsed_meta
    except Exception:
        seat_meta = {}

    doc_colors = new_head_doc.get("colors") or []
    for col, meta in seat_meta.items():
        if not isinstance(meta, dict):
            continue
        orig_key = str(meta.get("original_player_key") or meta.get("player_key") or "")
        if orig_key != "HUMAN":
            continue
        if col in doc_colors:
            idx = doc_colors.index(col)
            if idx < len(updated_specs):
                updated_specs[idx] = "HUMAN"
        if meta.get("taken_over_by_bot"):
            meta["taken_over_by_bot"] = False
            meta["takeover_reason"] = None
            meta["player_key"] = "HUMAN"
            meta["seat_kind"] = str(meta.get("original_seat_kind") or "GUEST")
            meta["username"] = (
                meta.get("original_username") if meta["seat_kind"] == "USER" else None
            )
            meta["display_name"] = str(
                meta.get("original_display_name") or COLOR_LABELS_PT.get(col, col)
            )
            meta["avatar_config"] = dict(meta.get("original_avatar_config") or {})
        meta["last_seen_at"] = ts

    ps = new_head_doc.get("player_state") or {}
    public_vps: dict[str, int] = {}
    for idx, col in enumerate(doc_colors):
        public_vps[str(col)] = int(ps.get(f"P{idx}_VICTORY_POINTS", 0) or 0)

    cfg["saved_at"] = ts
    cfg["saved_by_color"] = None
    cfg["saved_by_name"] = "Recuperação (Maior Estrada)"
    cfg["saved_turn"] = int(new_head_doc.get("num_turns") or 0)
    cfg["saved_vps"] = public_vps
    cfg["longest_road_recovered"] = True

    try:
        seats = json.loads(seats_raw or "[]")
        if isinstance(seats, list):
            for seat in seats:
                if isinstance(seat, dict):
                    seat.pop("resume_last_seen_at", None)
        else:
            seats = []
    except Exception:
        seats = []

    conn.execute(
        text("DELETE FROM match_participants WHERE game_id = :gid"),
        {"gid": game_id},
    )
    conn.execute(
        text("DELETE FROM matches WHERE game_id = :gid"),
        {"gid": game_id},
    )
    conn.execute(
        text(
            "UPDATE games "
            "SET head_state = :head_state, "
            "    player_specs = :player_specs, "
            "    seat_metadata_json = :seat_meta "
            "WHERE uuid = :gid"
        ),
        {
            "head_state": json.dumps(new_head_doc),
            "player_specs": json.dumps(updated_specs),
            "seat_meta": json.dumps(seat_meta) if seat_meta else seat_meta_raw,
            "gid": game_id,
        },
    )
    conn.execute(
        text(
            "UPDATE rooms "
            "SET status = 'PAUSED', "
            "    config_json = :cfg, "
            "    seats_json = :seats "
            "WHERE room_code = :code"
        ),
        {
            "cfg": json.dumps(cfg),
            "seats": json.dumps(seats),
            "code": room_code,
        },
    )
    return True


def _backfill_taken_over_match_participants(conn) -> None:
    """Credit historical taken-over human seats back to their original user/guest identity."""
    try:
        rows = conn.execute(
            text(
                "SELECT p.id, p.game_id, p.color, p.is_winner, g.seat_metadata_json "
                "FROM match_participants p "
                "JOIN games g ON g.uuid = p.game_id "
                "WHERE p.seat_kind = 'BOT' "
                "  AND p.username IS NULL "
                "  AND g.seat_metadata_json LIKE '%taken_over_by_bot%'"
            )
        ).fetchall()
    except Exception:
        return

    if not rows:
        return

    for part_id, game_id, color, is_winner, seat_meta_raw in rows:
        try:
            seat_meta = json.loads(seat_meta_raw or "{}")
            if not isinstance(seat_meta, dict):
                continue
            meta = seat_meta.get(color)
            if not isinstance(meta, dict) or not meta.get("taken_over_by_bot"):
                continue

            orig_kind = str(
                meta.get("original_seat_kind")
                or ("USER" if meta.get("original_username") else "GUEST")
            )
            if orig_kind == "BOT":
                continue

            orig_uname = (
                meta.get("original_username") if orig_kind == "USER" else None
            )
            if orig_uname:
                existing_same_user = conn.execute(
                    text(
                        "SELECT 1 FROM match_participants "
                        "WHERE game_id = :gid AND username = :uname AND id != :pid"
                    ),
                    {"gid": game_id, "uname": orig_uname, "pid": part_id},
                ).fetchone()
                if existing_same_user is not None:
                    orig_uname = None
                    orig_kind = "GUEST"

            orig_name = str(
                meta.get("original_display_name")
                or meta.get("display_name")
                or COLOR_LABELS_PT.get(color, color)
            )
            if orig_name.endswith(" (Bot)"):
                orig_name = orig_name[:-6]
            orig_name = (orig_name or "Explorador da Ilha")[:64]
            orig_key = str(meta.get("original_player_key") or "HUMAN")[:32]

            conn.execute(
                text(
                    "UPDATE match_participants "
                    "SET seat_kind = :seat_kind, "
                    "    username = :username, "
                    "    player_key = :player_key, "
                    "    display_name = :display_name "
                    "WHERE id = :part_id"
                ),
                {
                    "seat_kind": orig_kind,
                    "username": orig_uname,
                    "player_key": orig_key,
                    "display_name": orig_name,
                    "part_id": part_id,
                },
            )
            if bool(is_winner):
                conn.execute(
                    text(
                        "UPDATE matches "
                        "SET winner_name = :winner_name, "
                        "    winner_username = :winner_username, "
                        "    winner_is_bot = :winner_is_bot "
                        "WHERE game_id = :game_id"
                    ),
                    {
                        "winner_name": orig_name,
                        "winner_username": orig_uname,
                        "winner_is_bot": False,
                        "game_id": game_id,
                    },
                )
        except Exception:
            continue


def _backfill_match_participant_awards(conn) -> None:
    """Best-effort backfill of longest road / largest army on historical matches from stored games."""
    try:
        rows = conn.execute(
            text(
                "SELECT m.game_id, g.head_state "
                "FROM matches m JOIN games g ON g.uuid = m.game_id"
            )
        ).fetchall()
    except Exception:
        return

    for game_id, head_state_raw in rows:
        try:
            doc = json.loads(head_state_raw or "{}")
            colors = doc.get("colors") or []
            pstate = doc.get("player_state") or {}
            for idx, color_name in enumerate(colors):
                has_road = bool(pstate.get(f"P{idx}_HAS_ROAD"))
                has_army = bool(pstate.get(f"P{idx}_HAS_ARMY"))
                if has_road or has_army:
                    conn.execute(
                        text(
                            "UPDATE match_participants "
                            "SET has_longest_road = :road, has_largest_army = :army "
                            "WHERE game_id = :gid AND color = :color"
                        ),
                        {
                            "road": has_road,
                            "army": has_army,
                            "gid": game_id,
                            "color": str(color_name),
                        },
                    )
        except Exception:
            continue


def _normalize_username(username: str) -> str:
    return "".join(
        ch
        for ch in (username or "").lower().strip()
        if ch.isalnum() or ch in ("_", "-")
    )[:24]


def _hash_legacy_pin(username: str, pin: str) -> str:
    payload = f"catanatron:{username.lower().strip()}:{pin.strip()}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000
    ).hex()
    return f"pbkdf2_sha256${salt}${digest}"


def verify_password(user: StoredUser, password: str) -> bool:
    if user.password_hash and user.password_hash.startswith("pbkdf2_sha256$"):
        try:
            _, salt, expected_digest = user.password_hash.split("$", 2)
        except ValueError:
            return False
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000
        ).hex()
        return hmac.compare_digest(actual, expected_digest)
    if user.pin_hash:
        expected_legacy = _hash_legacy_pin(user.username, password.strip())
        return hmac.compare_digest(user.pin_hash, expected_legacy)
    return False


def create_user_session(username: str, session_param=None) -> StoredSession:
    session = session_param or db.session
    now = int(time.time())
    sess = StoredSession(
        token=f"sess_{secrets.token_hex(24)}",
        username=username,
        created_at=now,
        last_seen_at=now,
        expires_at=now + SESSION_TTL_SECONDS,
    )
    session.add(sess)
    session.commit()
    return sess


def resolve_user_from_token(token: str | None, session_param=None) -> StoredUser | None:
    clean_token = (token or "").strip()
    if not clean_token:
        return None
    session = session_param or db.session
    now = int(time.time())
    sess = session.get(StoredSession, clean_token)
    if sess is not None:
        if sess.expires_at < now:
            session.delete(sess)
            session.commit()
            return None
        sess.last_seen_at = now
        session.commit()
        return session.get(StoredUser, sess.username)
    # Retrocompatibilidade com token legado único salvo em StoredUser.auth_token
    return session.query(StoredUser).filter_by(auth_token=clean_token).first()


def revoke_session_token(token: str | None, session_param=None) -> bool:
    clean_token = (token or "").strip()
    if not clean_token:
        return False
    session = session_param or db.session
    sess = session.get(StoredSession, clean_token)
    if sess is None:
        return False
    session.delete(sess)
    session.commit()
    return True


class LockedAvatarItemsError(Exception):
    """Raised when a user tries to equip locked earnable or VIP avatar items."""

    def __init__(self, locked_items: list[dict], message: str):
        super().__init__(message)
        self.locked_items = locked_items
        self.message = message


def get_user_entitlements(username: str, session=None) -> list[str]:
    sess = session or db.session
    clean = _normalize_username(username)
    if not clean:
        return []
    rows = (
        sess.query(StoredUserEntitlement.item_key)
        .filter_by(username=clean)
        .order_by(StoredUserEntitlement.item_key.asc())
        .all()
    )
    return sorted({row.item_key for row in rows if row.item_key})


def grant_user_entitlement(
    username: str,
    item_key: str,
    source: str = "STORE",
    transaction_ref: str | None = None,
    session=None,
) -> StoredUserEntitlement:
    sess = session or db.session
    clean_user = _normalize_username(username)
    clean_key = str(item_key or "").strip()[:96]
    if not clean_user or not clean_key:
        raise ValueError("username and item_key are required")
    existing = (
        sess.query(StoredUserEntitlement)
        .filter_by(username=clean_user, item_key=clean_key)
        .first()
    )
    if existing is not None:
        return existing
    row = StoredUserEntitlement(
        username=clean_user,
        item_key=clean_key,
        source=str(source or "STORE").strip().upper()[:24] or "STORE",
        transaction_ref=str(transaction_ref).strip()[:128] if transaction_ref else None,
        granted_at=int(time.time()),
    )
    sess.add(row)
    sess.commit()
    return row


def serialize_user(user: StoredUser, stats: dict | None = None) -> dict:
    republica_access = can_access_republica(user)
    payload = {
        "username": user.username,
        "display_name": user.display_name,
        "has_google": bool(user.google_sub),
        "can_access_republica": republica_access,
        "avatar_config": get_user_avatar_config(user),
        # Older clients merge account responses. Clear their cached edition override.
        "republica_avatar_config": None,
        "entitlements": get_user_entitlements(user.username),
    }
    if stats is not None:
        payload["stats"] = stats
        payload["leaderboard_rank"] = get_user_rank(user.username)
    return payload


def register_user(
    username: str,
    password: str,
    display_name: str | None = None,
    avatar_config: dict | None = None,
) -> tuple[StoredUser, StoredSession]:
    session = db.session
    clean_user = _normalize_username(username)
    if len(clean_user) < 2:
        abort(400, description="O usuário deve ter pelo menos 2 caracteres alfanuméricos")
    raw_password = password or ""
    if not 4 <= len(raw_password) <= 128:
        abort(400, description="A senha deve ter entre 4 e 128 caracteres")

    if session.get(StoredUser, clean_user) is not None:
        abort(409, description="Este nome de usuário já está cadastrado. Use a aba Entrar.")

    clean_display = (display_name or username).strip()[:32] or clean_user
    initial_avatar = filter_unlocked_avatar_config(avatar_config, wins=0)
    user = StoredUser(
        username=clean_user,
        display_name=clean_display,
        password_hash=hash_password(raw_password),
        pin_hash="",
        auth_token=secrets.token_hex(16),
        avatar_json=json.dumps(initial_avatar),
        created_at=int(time.time()),
    )
    session.add(user)
    session.commit()
    sess = create_user_session(clean_user, session)
    return user, sess


def authenticate_user(username: str, password: str) -> tuple[StoredUser, StoredSession]:
    session = db.session
    clean_user = _normalize_username(username)
    raw_password = password or ""
    if len(clean_user) < 2 or len(raw_password) < 3:
        abort(401, description="Usuário ou senha incorretos")

    user = session.get(StoredUser, clean_user)
    if user is None or not verify_password(user, raw_password):
        abort(401, description="Usuário ou senha incorretos")

    # Upgrade transparente de hash legado SHA-256 para PBKDF2 com salt aleatório
    if not user.password_hash:
        user.password_hash = hash_password(raw_password)
        session.commit()

    sess = create_user_session(clean_user, session)
    return user, sess


def update_user_profile(
    user: StoredUser,
    display_name: str | None = None,
    avatar_config: dict | None = None,
) -> StoredUser:
    session = db.session
    if avatar_config is not None:
        if not isinstance(avatar_config, dict):
            abort(400, description="Configuração de avatar inválida.")
        existing_cfg = get_user_avatar_config(user)
        incoming_cfg = sanitize_avatar_config(avatar_config)
        merged_cfg = {**existing_cfg, **incoming_cfg}
        if "colors" in existing_cfg or "colors" in incoming_cfg:
            merged_colors = {
                **(existing_cfg.get("colors") or {}),
                **(incoming_cfg.get("colors") or {}),
            }
            if merged_colors:
                merged_cfg["colors"] = merged_colors
        if "portraitSnapshot" in avatar_config and "portraitSnapshot" not in incoming_cfg:
            merged_cfg.pop("portraitSnapshot", None)

        if not can_access_republica(user):
            wins = get_user_stats(user.username)["wins"]
            entitlements = set(get_user_entitlements(user.username))
            locked = find_locked_avatar_items(
                merged_cfg, wins=wins, entitlements=entitlements
            )
            if locked:
                first = locked[0]
                if first["tier"] == "earnable":
                    required = first["required_wins"]
                    msg = (
                        f"Este item requer {required} vitória(s) no Ranking para ser "
                        f"desbloqueado (você tem {wins})."
                    )
                else:
                    msg = (
                        "Este item é exclusivo VIP e requer desbloqueio na conta "
                        "para ser equipado."
                    )
                raise LockedAvatarItemsError(locked, msg)
        user.avatar_json = json.dumps(merged_cfg)
        user.republica_avatar_json = None

    if display_name is not None and str(display_name).strip():
        user.display_name = str(display_name).strip()[:32]
    session.commit()
    return user


def _unique_username_candidate(base_hint: str, session) -> str:
    base = _normalize_username(base_hint)
    if len(base) < 2:
        base = "jogador"
    candidate = base[:24]
    suffix = 1
    while session.get(StoredUser, candidate) is not None:
        tail = str(suffix)
        candidate = f"{base[: max(2, 24 - len(tail))]}{tail}"
        suffix += 1
    return candidate


def login_with_google_claims(
    claims: dict, avatar_config: dict | None = None
) -> tuple[StoredUser, StoredSession, bool]:
    session = db.session
    google_sub = str(claims.get("sub") or "").strip()[:64]
    email = str(claims.get("email") or "").strip().lower()[:255] or None
    display = str(
        claims.get("name") or (email.split("@")[0] if email else "Jogador")
    ).strip()[:32]

    if not google_sub:
        abort(401, description="Token Google inválido (sub ausente)")

    user = session.query(StoredUser).filter_by(google_sub=google_sub).first()
    if user is not None:
        if user.email != email:
            user.email = email
            session.commit()
        sess = create_user_session(user.username, session)
        return user, sess, False

    hint = email.split("@")[0] if email else display
    username = _unique_username_candidate(hint, session)
    initial_avatar = filter_unlocked_avatar_config(avatar_config, wins=0)
    user = StoredUser(
        username=username,
        display_name=display or username,
        password_hash=None,
        # "" (não None): bancos migrados de versões antigas têm pin_hash NOT NULL
        pin_hash="",
        google_sub=google_sub,
        email=email,
        avatar_json=json.dumps(initial_avatar),
        auth_token=secrets.token_hex(16),
        created_at=int(time.time()),
    )
    session.add(user)
    session.commit()
    sess = create_user_session(username, session)
    return user, sess, True


COLOR_LABELS_PT = {
    "RED": "Vermelho",
    "BLUE": "Azul",
    "ORANGE": "Verde claro",
    "WHITE": "Branco",
}


def build_seat_metadata_for_game(
    player_keys: list,
    auth_user: StoredUser | None = None,
    host_name: str | None = None,
    host_avatar_config: dict | None = None,
    seat_names: list | dict | None = None,
    host_seat_index: int | None = None,
    edition: str = ILHA,
) -> dict[str, dict]:
    """Seat metadata keyed by color.

    ``REGISTRY.build_all`` pairs the i-th spec with the i-th ``Color``, so the
    i-th spec sits on ``SEAT_COLORS[i]``. ``State.__init__`` only shuffles the
    turn order (``state.players``); each player keeps its color, so metadata
    keyed by color stays correct regardless of the shuffle.
    """
    by_color: dict[str, dict] = {}
    parsed_keys = [
        str(spec["key"]).upper()
        if isinstance(spec, dict)
        else str(spec).split(":")[0].upper()
        for spec in player_keys
    ]

    def _requested_name_for(idx: int, color: str) -> str | None:
        if isinstance(seat_names, dict):
            val = seat_names.get(color)
        elif isinstance(seat_names, list) and idx < len(seat_names):
            val = seat_names[idx]
        else:
            val = None
        if val is None:
            return None
        clean = str(val).strip()[:32]
        return clean or None

    explicit_bots, used_bot_names = prescan_requested_bot_names(
        [
            (key, _requested_name_for(idx, SEAT_COLORS[idx]))
            for idx, key in enumerate(parsed_keys)
        ],
        edition=edition,
    )
    remaining_bots = sum(
        1
        for idx, k in enumerate(parsed_keys)
        if k != "HUMAN" and idx not in explicit_bots
    )
    bot_names_iter = iter(
        pick_bot_names(remaining_bots, exclude=used_bot_names, edition=edition)
    )
    edition_avatars = bot_avatars(edition)

    resolved_host_idx: int | None = None
    if (
        isinstance(host_seat_index, int)
        and 0 <= host_seat_index < len(parsed_keys)
        and parsed_keys[host_seat_index] == "HUMAN"
    ):
        resolved_host_idx = host_seat_index
    else:
        for idx, k in enumerate(parsed_keys):
            if k == "HUMAN":
                resolved_host_idx = idx
                break

    extra_guest_index = 1
    for idx, key in enumerate(parsed_keys):
        color = SEAT_COLORS[idx]
        if key == "HUMAN":
            req_human_name = _requested_name_for(idx, color)
            clean_req_human = (
                req_human_name
                if req_human_name and req_human_name not in LEGACY_OPEN_SEAT_NAMES
                else None
            )
            if idx == resolved_host_idx and auth_user is not None:
                user_avatar = get_user_avatar_config(auth_user)
                by_color[color] = {
                    "color": color,
                    "seat_kind": "USER",
                    "username": auth_user.username,
                    "player_key": "HUMAN",
                    "display_name": clean_req_human or auth_user.display_name,
                    "avatar_config": user_avatar,
                }
            else:
                if idx == resolved_host_idx:
                    guest_label = (
                        clean_req_human
                        or (host_name or "").strip()[:32]
                        or "Explorador da Ilha"
                    )
                    guest_avatar = filter_unlocked_avatar_config(
                        host_avatar_config, wins=0
                    )
                else:
                    extra_guest_index += 1
                    guest_label = clean_req_human or f"Convidado {extra_guest_index}"
                    guest_avatar = {}
                by_color[color] = {
                    "color": color,
                    "seat_kind": "GUEST",
                    "username": None,
                    "player_key": "HUMAN",
                    "display_name": guest_label,
                    "avatar_config": guest_avatar,
                }
        else:
            bot_name = explicit_bots.get(idx) or next(bot_names_iter)
            by_color[color] = {
                "color": color,
                "seat_kind": "BOT",
                "username": None,
                "player_key": key,
                "display_name": bot_name,
                "avatar_config": dict(edition_avatars.get(bot_name) or {}),
            }
    return by_color


def _detect_map_template(game: Game) -> str:
    land_tiles = game.state.board.map.land_tiles
    if len(land_tiles) <= 7:
        return "MINI"
    tournament_lands = TOURNAMENT_MAP.land_tiles
    if len(land_tiles) == len(tournament_lands) and all(
        coord in land_tiles
        and land_tiles[coord].resource == ref_tile.resource
        and land_tiles[coord].number == ref_tile.number
        for coord, ref_tile in tournament_lands.items()
    ):
        return "TOURNAMENT"
    return "BASE"


def record_completed_match(game: Game, session_param=None) -> StoredMatch | None:
    session = session_param or db.session
    winner = game.winning_color()
    if winner is None:
        return None

    existing = session.get(StoredMatch, game.id)
    if existing is not None:
        return existing

    stored_game = session.get(StoredGame, game.id)
    room = get_room_by_game_id(game.id)
    edition = stored_game.edition if stored_game is not None else (
        room.edition if room is not None else ILHA
    )
    official_names = official_bot_names(edition)

    seat_meta: dict[str, dict] = {}
    if stored_game and stored_game.seat_metadata_json:
        try:
            seat_meta = json.loads(stored_game.seat_metadata_json)
        except Exception:
            seat_meta = {}
    elif room is not None:
        try:
            for seat in json.loads(room.seats_json):
                c = seat["color"]
                is_bot = seat.get("player_key", "HUMAN") != "HUMAN"
                uname = seat.get("username") if not is_bot else None
                seat_meta[c] = {
                    "color": c,
                    "seat_kind": "BOT" if is_bot else ("USER" if uname else "GUEST"),
                    "username": uname,
                    "player_key": seat.get("player_key", "HUMAN"),
                    "display_name": seat.get("player_name")
                    or COLOR_LABELS_PT.get(c, c),
                }
        except Exception:
            seat_meta = {}

    win_color_str = winner.value
    participants_rows: list[StoredMatchParticipant] = []
    seen_usernames: set[str] = set()
    used_bot_names: set[str] = {
        meta.get("display_name")
        for meta in seat_meta.values()
        if meta.get("seat_kind") == "BOT"
        and not meta.get("taken_over_by_bot")
        and meta.get("display_name") in official_names
    }
    winner_name = COLOR_LABELS_PT.get(win_color_str, win_color_str)
    winner_username: str | None = None
    winner_is_bot = False
    human_count = 0

    for player in game.state.players:
        c = player.color.value
        meta = seat_meta.get(c, {})
        is_taken_over = bool(meta.get("taken_over_by_bot"))
        if is_taken_over:
            orig_seat_kind = str(
                meta.get("original_seat_kind")
                or ("USER" if meta.get("original_username") else "GUEST")
            )
            is_bot_seat = orig_seat_kind == "BOT"
            key = str(meta.get("original_player_key") or "HUMAN")
            seat_kind = orig_seat_kind
            uname = meta.get("original_username") if seat_kind == "USER" else None
        else:
            is_bot_seat = bool(player.is_bot)
            key = (
                meta.get("player_key")
                or getattr(player, "registry_key", None)
                or ("HUMAN" if not is_bot_seat else "BOT")
            )
            seat_kind = meta.get("seat_kind") or ("BOT" if is_bot_seat else "GUEST")
            uname = meta.get("username") if seat_kind == "USER" else None
        if uname and uname in seen_usernames:
            # Garante no máximo uma atribuição por usuário na mesma partida
            uname = None
            seat_kind = "GUEST"
        if uname:
            seen_usernames.add(uname)
        if not is_bot_seat:
            human_count += 1

        if is_bot_seat:
            candidate_name = meta.get("display_name")
            if candidate_name in official_names:
                dname = candidate_name
            else:
                dname = pick_bot_names(1, exclude=used_bot_names, edition=edition)[0]
                used_bot_names.add(dname)
        elif is_taken_over:
            orig_label = str(
                meta.get("original_display_name")
                or meta.get("display_name")
                or COLOR_LABELS_PT.get(c, c)
            )
            if orig_label.endswith(" (Bot)"):
                orig_label = orig_label[:-6]
            dname = orig_label or "Explorador da Ilha"
        else:
            dname = meta.get("display_name") or "Explorador da Ilha"
        vps = int(get_actual_victory_points(game.state, player.color))
        p_idx = game.state.color_to_index.get(player.color)
        has_road = bool(
            p_idx is not None and game.state.player_state.get(f"P{p_idx}_HAS_ROAD")
        )
        has_army = bool(
            p_idx is not None and game.state.player_state.get(f"P{p_idx}_HAS_ARMY")
        )
        is_win = c == win_color_str
        if is_win:
            winner_name = dname
            winner_username = uname
            winner_is_bot = bool(is_bot_seat)

        participants_rows.append(
            StoredMatchParticipant(
                game_id=game.id,
                color=c,
                seat_kind=seat_kind,
                username=uname,
                player_key=str(key)[:32],
                display_name=str(dname)[:64],
                victory_points=vps,
                is_winner=is_win,
                has_longest_road=has_road,
                has_largest_army=has_army,
            )
        )

    orig_human_count = sum(
        1
        for meta in seat_meta.values()
        if str(meta.get("original_player_key") or meta.get("player_key") or "")
        == "HUMAN"
    )
    mode = (
        "MULTIPLAYER"
        if (room is not None or max(human_count, orig_human_count) >= 2)
        else "SOLO"
    )
    map_template = _detect_map_template(game)
    room_league_id: str | None = None
    room_is_friendly = False
    if room is not None:
        try:
            room_cfg = json.loads(room.config_json)
            map_template = room_cfg.get("map_template", map_template)
            room_is_friendly = bool(room_cfg.get("is_friendly", False))
            raw_lid = room_cfg.get("league_id")
            if raw_lid and not room_is_friendly:
                room_league_id = str(raw_lid)[:36]
        except Exception:
            pass

    match_row = StoredMatch(
        game_id=game.id,
        edition=edition,
        room_code=room.room_code if room is not None else None,
        league_id=room_league_id,
        is_ranked=not room_is_friendly,
        mode=mode,
        map_template=str(map_template)[:24],
        vps_to_win=int(game.vps_to_win),
        num_turns=int(game.state.num_turns),
        winning_color=win_color_str,
        winner_name=str(winner_name)[:64],
        winner_username=winner_username,
        winner_is_bot=winner_is_bot,
        finished_at=int(time.time()),
    )

    try:
        session.add(match_row)
        session.flush()
        for row in participants_rows:
            session.add(row)
        session.commit()
        return match_row
    except IntegrityError:
        session.rollback()
        return session.get(StoredMatch, game.id)


def get_user_stats(username: str, *, include_republica: bool = True) -> dict:
    participant = StoredMatchParticipant
    account_match = participant.username == username
    if not include_republica:
        account_match = and_(account_match, StoredMatch.edition == ILHA)
    cutoff = republica_archive_cutoff() if include_republica else None
    if cutoff is not None:
        linked = _legacy_republica_account_names()
        user = db.session.get(StoredUser, username) if username in linked.values() else None
        if can_access_republica(user):
            previous_names = [source for source, target in linked.items() if target == username]
            account_match = or_(account_match, and_(
                participant.username.in_(previous_names),
                StoredMatch.edition == ILHA,
                StoredMatch.finished_at <= cutoff,
            ))
    rows = (
        db.session.query(participant.game_id, participant.username, participant.is_winner)
        .join(StoredMatch, StoredMatch.game_id == participant.game_id)
        .filter(account_match, participant.seat_kind == "USER", StoredMatch.is_ranked.is_(True))
        .order_by((participant.username == username).desc(), participant.username, participant.color)
        .all()
    )
    won_by_game = {}
    for game_id, _, won in rows:
        won_by_game.setdefault(game_id, won)
    games_played = len(won_by_game)
    wins = sum(won_by_game.values())
    losses = max(0, games_played - wins)
    win_rate = round((wins / games_played) * 100.0, 1) if games_played > 0 else 0.0
    return {
        "wins": wins,
        "losses": losses,
        "games_played": games_played,
        "win_rate": win_rate,
    }


BRT_TZ = timezone(timedelta(hours=-3))
FIRST_ANNUAL_SEASON_YEAR = 2027


def _brt_year_start_ts(year: int) -> int:
    return int(datetime(year, 1, 1, 0, 0, 0, tzinfo=BRT_TZ).timestamp())


def _brt_year_end_ts(year: int) -> int:
    return _brt_year_start_ts(year + 1) - 1


def get_active_season_id(now: int | None = None) -> str:
    ts = int(now if now is not None else time.time())
    brt_year = datetime.fromtimestamp(ts, tz=BRT_TZ).year
    if brt_year < FIRST_ANNUAL_SEASON_YEAR:
        return "test"
    return f"season_{brt_year - FIRST_ANNUAL_SEASON_YEAR + 1}"


def list_available_seasons(
    now: int | None = None,
    match_timestamps: list[int] | None = None,
) -> list[dict]:
    """Build ordered season catalog: Test (<= 31/12/2026), Season 1 (2027), future years, and All-Time."""
    ts = int(now if now is not None else time.time())
    current_year = datetime.fromtimestamp(ts, tz=BRT_TZ).year
    active_id = get_active_season_id(ts)

    max_year = max(FIRST_ANNUAL_SEASON_YEAR, current_year)
    for m_ts in match_timestamps or []:
        try:
            y = datetime.fromtimestamp(int(m_ts), tz=BRT_TZ).year
            if y > max_year:
                max_year = y
        except Exception:
            continue

    seasons: list[dict] = [
        {
            "id": "test",
            "label_pt": "Temporada Teste (até 31/12/2026)",
            "label_en": "Test Season (through Dec 31, 2026)",
            "starts_at": None,
            "ends_at": _brt_year_end_ts(2026),
            "is_current": active_id == "test",
        }
    ]
    for year in range(FIRST_ANNUAL_SEASON_YEAR, max_year + 1):
        num = year - FIRST_ANNUAL_SEASON_YEAR + 1
        sid = f"season_{num}"
        seasons.append(
            {
                "id": sid,
                "label_pt": f"Temporada {num} ({year})",
                "label_en": f"Season {num} ({year})",
                "starts_at": _brt_year_start_ts(year),
                "ends_at": _brt_year_end_ts(year),
                "is_current": active_id == sid,
            }
        )
    seasons.append(
        {
            "id": "all",
            "label_pt": "Geral (Todos os tempos)",
            "label_en": "All-Time",
            "starts_at": None,
            "ends_at": None,
            "is_current": False,
        }
    )
    return seasons


def resolve_season_bounds(
    season_id: str | None,
    now: int | None = None,
    match_timestamps: list[int] | None = None,
) -> tuple[str, int | None, int | None, list[dict]]:
    seasons = list_available_seasons(now=now, match_timestamps=match_timestamps)
    by_id = {s["id"]: s for s in seasons}
    raw = (season_id or "").strip().lower()
    if not raw:
        raw = get_active_season_id(now=now)
    chosen = by_id.get(raw) or by_id.get(get_active_season_id(now=now)) or seasons[0]
    return chosen["id"], chosen["starts_at"], chosen["ends_at"], seasons


def _empty_ranking_bucket() -> dict[str, int]:
    return {
        "wins": 0,
        "games": 0,
        "total_vp": 0,
        "longest_road": 0,
        "largest_army": 0,
    }


def _make_ranking_row(
    *,
    entry_id: str,
    username: str | None,
    display_name: str,
    is_bot: bool,
    avatar_config: dict,
    stats: dict[str, int],
) -> dict:
    games_played = stats["games"]
    wins = stats["wins"]
    losses = max(0, games_played - wins)
    win_rate = round((wins / games_played) * 100.0, 1) if games_played > 0 else 0.0
    total_vp = stats["total_vp"]
    avg_vp = round(total_vp / games_played, 2) if games_played > 0 else 0.0
    road = stats["longest_road"]
    army = stats["largest_army"]
    return {
        "id": entry_id,
        "username": username,
        "display_name": display_name,
        "is_bot": is_bot,
        "avatar_config": avatar_config,
        "wins": wins,
        "losses": losses,
        "games_played": games_played,
        "win_rate": win_rate,
        "total_vp": total_vp,
        "avg_vp": avg_vp,
        "longest_road_titles": road,
        "largest_army_titles": army,
        "total_awards": road + army,
    }


def _assign_ranks(rows: list[dict]) -> list[dict]:
    ranked: list[dict] = []
    for idx, item in enumerate(rows, start=1):
        copy = dict(item)
        copy["rank"] = idx
        ranked.append(copy)
    return ranked


def _generate_unique_league_invite_code(session) -> str:
    for _ in range(30):
        code = _random_league_invite_code()
        if session.query(StoredLeague).filter_by(invite_code=code).first() is None:
            return code
    return "LG-" + uuid.uuid4().hex[:6].upper()


def _serialize_league_members(
    member_rows: list[StoredLeagueMember],
) -> list[dict]:
    if not member_rows:
        return []
    usernames = [m.username for m in member_rows]
    users_by_name = {
        u.username: u
        for u in db.session.query(StoredUser)
        .filter(StoredUser.username.in_(usernames))
        .all()
    }
    ordered = sorted(
        member_rows,
        key=lambda m: (0 if m.role == "OWNER" else 1, int(m.joined_at or 0), m.username),
    )
    result = []
    for m in ordered:
        u = users_by_name.get(m.username)
        avatar_cfg = get_user_avatar_config(u) if u else {}
        result.append(
            {
                "username": m.username,
                "display_name": u.display_name if u else m.username,
                "role": m.role or "MEMBER",
                "avatar_config": avatar_cfg,
                "joined_at": int(m.joined_at or 0),
            }
        )
    return result


def serialize_league(
    league: StoredLeague,
    viewer_username: str | None = None,
    member_rows: list[StoredLeagueMember] | None = None,
    matches_count: int | None = None,
) -> dict:
    rows = (
        member_rows
        if member_rows is not None
        else db.session.query(StoredLeagueMember)
        .filter_by(league_id=league.id)
        .all()
    )
    members = _serialize_league_members(rows)
    if matches_count is None:
        matches_count = int(
            db.session.query(StoredMatch)
            .filter(
                StoredMatch.league_id == league.id,
                StoredMatch.edition == ILHA,
                StoredMatch.mode == "MULTIPLAYER",
                StoredMatch.is_ranked.is_(True),
            )
            .count()
        )
    is_owner = bool(
        viewer_username
        and any(
            m["username"] == viewer_username and m["role"] == "OWNER"
            for m in members
        )
    )
    return {
        "id": league.id,
        "name": league.name,
        "invite_code": league.invite_code,
        "created_by": league.created_by,
        "created_at": int(league.created_at or 0),
        "member_count": len(members),
        "max_members": MAX_LEAGUE_MEMBERS,
        "can_play": MIN_LEAGUE_MEMBERS_TO_PLAY <= len(members) <= MAX_LEAGUE_MEMBERS,
        "is_owner": is_owner,
        "matches_count": int(matches_count),
        "members": members,
    }


def list_user_leagues(username: str, archive_cutoff: int | None = None) -> list[dict]:
    clean = _normalize_username(username)
    if not clean:
        return []
    my_memberships = (
        db.session.query(StoredLeagueMember).filter_by(username=clean).all()
    )
    if not my_memberships:
        return []
    league_ids = [m.league_id for m in my_memberships]
    league_query = db.session.query(StoredLeague).filter(StoredLeague.id.in_(league_ids))
    match_query = db.session.query(StoredMatch.league_id).filter(
        StoredMatch.league_id.in_(league_ids),
        StoredMatch.edition == ILHA,
        StoredMatch.mode == "MULTIPLAYER",
        StoredMatch.is_ranked.is_(True),
    )
    if archive_cutoff is not None:
        league_query = league_query.filter(StoredLeague.created_at <= archive_cutoff)
        match_query = match_query.filter(StoredMatch.finished_at <= archive_cutoff)
    leagues = league_query.order_by(StoredLeague.created_at.asc(), StoredLeague.name.asc()).all()
    member_query = db.session.query(StoredLeagueMember).filter(
        StoredLeagueMember.league_id.in_(league_ids)
    )
    if archive_cutoff is not None:
        member_query = member_query.filter(StoredLeagueMember.joined_at <= archive_cutoff)
    all_members = member_query.all()
    members_by_lid: dict[str, list[StoredLeagueMember]] = {}
    for m in all_members:
        members_by_lid.setdefault(m.league_id, []).append(m)

    counts_by_lid: dict[str, int] = {}
    for row in match_query.all():
        if row[0]:
            counts_by_lid[row[0]] = counts_by_lid.get(row[0], 0) + 1

    return [
        serialize_league(
            lg,
            viewer_username=clean,
            member_rows=members_by_lid.get(lg.id, []),
            matches_count=counts_by_lid.get(lg.id, 0),
        )
        for lg in leagues
    ]


def get_league_for_member(league_id: str, username: str) -> StoredLeague:
    clean_lid = str(league_id or "").strip()
    league = db.session.get(StoredLeague, clean_lid)
    if league is None:
        abort(404, description="Liga não encontrada.")
    clean_user = _normalize_username(username)
    membership = (
        db.session.query(StoredLeagueMember)
        .filter_by(league_id=league.id, username=clean_user)
        .first()
    )
    if membership is None:
        abort(403, description="Você não faz parte desta liga.")
    return league


def get_league_member_usernames(league_id: str) -> list[str]:
    rows = (
        db.session.query(StoredLeagueMember)
        .filter_by(league_id=str(league_id or "").strip())
        .all()
    )
    return [r.username for r in rows]


def is_user_in_league(league_id: str, username: str | None) -> bool:
    if not league_id or not username:
        return False
    clean_user = _normalize_username(username)
    return (
        db.session.query(StoredLeagueMember)
        .filter_by(league_id=str(league_id).strip(), username=clean_user)
        .first()
        is not None
    )


def create_league(
    owner: StoredUser,
    name: str,
    member_usernames: list[str] | None = None,
) -> dict:
    clean_name = str(name or "").strip()[:64]
    if len(clean_name) < 2:
        abort(400, description="O nome da liga deve ter pelo menos 2 caracteres.")

    extra_usernames: list[str] = []
    seen = {owner.username}
    for raw in member_usernames or []:
        clean_u = _normalize_username(str(raw or ""))
        if not clean_u or clean_u in seen:
            continue
        target_user = db.session.get(StoredUser, clean_u)
        if target_user is None:
            abort(404, description=f"Jogador '@{clean_u}' não encontrado.")
        seen.add(clean_u)
        extra_usernames.append(clean_u)

    if 1 + len(extra_usernames) > MAX_LEAGUE_MEMBERS:
        abort(
            400,
            description=f"Uma liga pode ter no máximo {MAX_LEAGUE_MEMBERS} jogadores humanos.",
        )

    now_ts = int(time.time())
    league = StoredLeague(
        id=uuid.uuid4().hex[:16],
        name=clean_name,
        invite_code=_generate_unique_league_invite_code(db.session),
        created_by=owner.username,
        created_at=now_ts,
    )
    db.session.add(league)
    db.session.flush()

    db.session.add(
        StoredLeagueMember(
            league_id=league.id,
            username=owner.username,
            role="OWNER",
            joined_at=now_ts,
        )
    )
    for uname in extra_usernames:
        db.session.add(
            StoredLeagueMember(
                league_id=league.id,
                username=uname,
                role="MEMBER",
                joined_at=now_ts,
            )
        )
    db.session.commit()
    return serialize_league(league, viewer_username=owner.username)


def join_league_by_code(user: StoredUser, invite_code: str) -> dict:
    clean_code = str(invite_code or "").strip().upper()
    if not clean_code:
        abort(400, description="Informe o código de convite da liga.")
    league = (
        db.session.query(StoredLeague).filter_by(invite_code=clean_code).first()
    )
    if league is None:
        abort(404, description="Código de liga inválido ou não encontrado.")

    members = (
        db.session.query(StoredLeagueMember).filter_by(league_id=league.id).all()
    )
    if any(m.username == user.username for m in members):
        return serialize_league(league, viewer_username=user.username, member_rows=members)
    if len(members) >= MAX_LEAGUE_MEMBERS:
        abort(
            400,
            description=f"Esta liga já atingiu o limite de {MAX_LEAGUE_MEMBERS} jogadores.",
        )

    new_member = StoredLeagueMember(
        league_id=league.id,
        username=user.username,
        role="MEMBER",
        joined_at=int(time.time()),
    )
    db.session.add(new_member)
    db.session.commit()
    return serialize_league(league, viewer_username=user.username)


def add_league_member(
    caller: StoredUser, league_id: str, target_username: str
) -> dict:
    league = get_league_for_member(league_id, caller.username)
    members = (
        db.session.query(StoredLeagueMember).filter_by(league_id=league.id).all()
    )
    caller_row = next((m for m in members if m.username == caller.username), None)
    if caller_row is None or caller_row.role != "OWNER":
        abort(403, description="Apenas administradores da liga podem adicionar membros.")

    clean_target = _normalize_username(target_username)
    target_user = db.session.get(StoredUser, clean_target)
    if target_user is None:
        abort(404, description=f"Jogador '@{clean_target or target_username}' não encontrado.")

    if any(m.username == clean_target for m in members):
        return serialize_league(league, viewer_username=caller.username, member_rows=members)
    if len(members) >= MAX_LEAGUE_MEMBERS:
        abort(
            400,
            description=f"Uma liga pode ter no máximo {MAX_LEAGUE_MEMBERS} jogadores humanos.",
        )

    db.session.add(
        StoredLeagueMember(
            league_id=league.id,
            username=clean_target,
            role="MEMBER",
            joined_at=int(time.time()),
        )
    )
    db.session.commit()
    return serialize_league(league, viewer_username=caller.username)


def remove_league_member(
    caller: StoredUser, league_id: str, target_username: str
) -> dict:
    league = get_league_for_member(league_id, caller.username)
    members = (
        db.session.query(StoredLeagueMember).filter_by(league_id=league.id).all()
    )
    caller_row = next((m for m in members if m.username == caller.username), None)
    clean_target = _normalize_username(target_username)
    target_row = next((m for m in members if m.username == clean_target), None)
    if target_row is None:
        abort(404, description="Membro não encontrado nesta liga.")

    is_self = clean_target == caller.username
    if not is_self and (caller_row is None or caller_row.role != "OWNER"):
        abort(403, description="Apenas administradores da liga podem remover membros.")

    db.session.delete(target_row)
    remaining = [m for m in members if m.username != clean_target]
    if remaining and not any(m.role == "OWNER" for m in remaining):
        next_owner = sorted(remaining, key=lambda m: (int(m.joined_at or 0), m.username))[0]
        next_owner.role = "OWNER"
    db.session.commit()
    return {
        "removed": True,
        "league_id": league.id,
        "username": clean_target,
        "league": (
            serialize_league(league, viewer_username=caller.username)
            if not is_self
            else None
        ),
    }


def rename_league(caller: StoredUser, league_id: str, new_name: str) -> dict:
    league = get_league_for_member(league_id, caller.username)
    caller_row = (
        db.session.query(StoredLeagueMember)
        .filter_by(league_id=league.id, username=caller.username)
        .first()
    )
    if caller_row is None or caller_row.role != "OWNER":
        abort(403, description="Apenas administradores da liga podem renomear a liga.")
    clean_name = str(new_name or "").strip()[:64]
    if len(clean_name) < 2:
        abort(400, description="O nome da liga deve ter pelo menos 2 caracteres.")
    league.name = clean_name
    db.session.commit()
    return serialize_league(league, viewer_username=caller.username)


def validate_league_room_roster(league_id: str, seats: list[dict]) -> dict | None:
    """Inspect a room's seats against a league's exact roster requirement.
    Every member of the league MUST be seated as an authenticated human user,
    with no guests and no non-members."""
    league = db.session.get(StoredLeague, str(league_id or "").strip())
    if league is None:
        return None
    member_rows = (
        db.session.query(StoredLeagueMember).filter_by(league_id=league.id).all()
    )
    serialized_members = _serialize_league_members(member_rows)
    member_usernames = {m["username"] for m in serialized_members}

    seated_usernames: set[str] = set()
    has_guest_or_open = False
    for s in seats:
        if s.get("player_key") != "HUMAN":
            continue
        if (
            s.get("seat_token")
            and s.get("seat_kind") == "USER"
            and s.get("username")
        ):
            seated_usernames.add(str(s["username"]))
        else:
            has_guest_or_open = True

    outsiders = sorted(seated_usernames - member_usernames)
    missing_usernames = member_usernames - seated_usernames
    members_status = [
        {
            "username": m["username"],
            "display_name": m["display_name"],
            "avatar_config": m["avatar_config"],
            "seated": m["username"] in seated_usernames,
        }
        for m in serialized_members
    ]
    missing_names = [
        m["display_name"] for m in members_status if not m["seated"]
    ]
    all_members_seated = (
        MIN_LEAGUE_MEMBERS_TO_PLAY <= len(member_usernames) <= MAX_LEAGUE_MEMBERS
        and not has_guest_or_open
        and len(outsiders) == 0
        and len(missing_usernames) == 0
    )
    return {
        "id": league.id,
        "name": league.name,
        "invite_code": league.invite_code,
        "member_count": len(member_usernames),
        "seated_count": len(member_usernames & seated_usernames),
        "members": members_status,
        "missing_members": missing_names,
        "outsiders": outsiders,
        "has_guest_or_open": has_guest_or_open,
        "all_members_seated": all_members_seated,
    }


def _legacy_republica_account_names() -> dict[str, str]:
    config = os.environ.get("REPUBLICA_LEGACY_ACCOUNTS", "")
    usernames = {}
    for pair in config.split(","):
        source, _, target = pair.partition("=")
        source, target = _normalize_username(source), _normalize_username(target)
        if source and target and source != target:
            usernames[source] = target
    return usernames


def _ranking_matches(edition: str, archive_cutoff: int | None, league_id: str | None):
    query = db.session.query(StoredMatch)
    config = os.environ.get("REPUBLICA_LEGACY_ACCOUNTS", "")
    continuity_cutoff = (
        republica_archive_cutoff()
        if config and edition == REPUBLICA and archive_cutoff is None and not league_id
        else None
    )
    if continuity_cutoff is None:
        query = query.filter(StoredMatch.edition == edition)
        if archive_cutoff is not None:
            query = query.filter(StoredMatch.finished_at <= archive_cutoff)
        return query, None, {}

    usernames = _legacy_republica_account_names()
    if not usernames:
        return query.filter(StoredMatch.edition == edition), None, {}

    candidates = db.session.query(StoredUser).filter(StoredUser.username.in_(usernames.values()))
    verified = {user.username: user for user in candidates if can_access_republica(user)}
    linked = {source: verified[target] for source, target in usernames.items() if target in verified}
    return query.filter(or_(
        StoredMatch.edition == REPUBLICA,
        and_(StoredMatch.edition == ILHA, StoredMatch.finished_at <= continuity_cutoff),
    )), continuity_cutoff, linked


def get_leaderboard_bundle(
    season_id: str | None = None,
    limit: int = 100,
    now: int | None = None,
    league_id: str | None = None,
    viewer_username: str | None = None,
    edition: str = ILHA,
    archive_cutoff: int | None = None,
) -> dict:
    """Compute ranked Multiplayer leaderboards for the selected season.
    - When ``league_id`` is None: General App Ranking (aggregates ALL ranked Multiplayer
      matches across all leagues and open ranked games, excluding friendly matches).
    - When ``league_id`` is set: Isolated League Ranking (aggregates ONLY ranked Multiplayer
      matches played under that league)."""
    clean_lid = str(league_id or "").strip() or None
    league_obj: StoredLeague | None = None
    league_member_rows: list[StoredLeagueMember] = []
    if clean_lid:
        league_obj = db.session.get(StoredLeague, clean_lid)
        if league_obj is None:
            abort(404, description="Liga não encontrada.")
        league_member_query = db.session.query(StoredLeagueMember).filter_by(
            league_id=league_obj.id
        )
        if archive_cutoff is not None:
            league_member_query = league_member_query.filter(
                StoredLeagueMember.joined_at <= archive_cutoff
            )
        league_member_rows = league_member_query.all()

    match_query, continuity_cutoff, linked = _ranking_matches(edition, archive_cutoff, clean_lid)
    match_query = match_query.filter(
        StoredMatch.mode == "MULTIPLAYER", StoredMatch.is_ranked.is_(True)
    )
    if league_obj is not None:
        match_query = match_query.filter(StoredMatch.league_id == league_obj.id)
    if archive_cutoff is not None:
        now = archive_cutoff
    if continuity_cutoff is not None and not season_id:
        season_id = "all"

    all_mp_matches = match_query.all()
    match_timestamps = [m.finished_at for m in all_mp_matches]
    resolved_season, starts_at, ends_at, seasons = resolve_season_bounds(
        season_id, now=now, match_timestamps=match_timestamps
    )

    season_match_ids = [
        m.game_id
        for m in all_mp_matches
        if (starts_at is None or m.finished_at >= starts_at)
        and (ends_at is None or m.finished_at <= ends_at)
    ]

    participants: list[StoredMatchParticipant] = (
        db.session.query(StoredMatchParticipant)
        .filter(StoredMatchParticipant.game_id.in_(season_match_ids))
        .all()
        if season_match_ids
        else []
    )

    human_counts: dict[str, dict[str, int]] = {}
    bot_counts: dict[str, dict[str, int]] = {}
    bot_edition = REPUBLICA if archive_cutoff is not None else edition
    official_names = official_bot_names(bot_edition)
    official_bot_set = set(official_names)

    legacy_ids = {
        match.game_id for match in all_mp_matches if continuity_cutoff is not None and match.edition == ILHA
    }
    human_seats = {(p.game_id, p.username) for p in participants if p.seat_kind == "USER"} if linked else set()
    credited_seats = set()
    for p in participants:
        if p.seat_kind == "USER" and p.username:
            target = linked.get(p.username) if p.game_id in legacy_ids else None
            if target:
                seat = (p.game_id, target.username)
                if seat in human_seats or seat in credited_seats:
                    continue
                credited_seats.add(seat)
            username = target.username if target else p.username
            bucket = human_counts.setdefault(username, _empty_ranking_bucket())
        elif p.seat_kind == "BOT" and p.display_name in official_bot_set:
            bucket = bot_counts.setdefault(p.display_name, _empty_ranking_bucket())
        else:
            continue

        bucket["games"] += 1
        bucket["total_vp"] += int(p.victory_points or 0)
        if p.is_winner:
            bucket["wins"] += 1
        if getattr(p, "has_longest_road", False):
            bucket["longest_road"] += 1
        if getattr(p, "has_largest_army", False):
            bucket["largest_army"] += 1

    if league_obj is not None:
        relevant_usernames = {m.username for m in league_member_rows} | set(
            human_counts.keys()
        )
        users = (
            db.session.query(StoredUser)
            .filter(StoredUser.username.in_(list(relevant_usernames)))
            .all()
            if relevant_usernames
            else []
        )
    else:
        user_query = db.session.query(StoredUser)
        if archive_cutoff is not None:
            user_query = user_query.filter(
                or_(StoredUser.created_at <= archive_cutoff, StoredUser.username.in_(human_counts))
            )
        users = user_query.all()

    human_rows: list[dict] = []
    for u in users:
        if u.username in linked and u.username not in human_counts:
            continue
        stats = human_counts.get(u.username, _empty_ranking_bucket())
        avatar_cfg = get_user_avatar_config(u)
        human_rows.append(
            _make_ranking_row(
                entry_id=u.username,
                username=u.username,
                display_name=u.display_name,
                is_bot=False,
                avatar_config=avatar_cfg,
                stats=stats,
            )
        )

    bot_rows: list[dict] = []
    edition_avatars = bot_avatars(bot_edition)
    for bot_name in official_names:
        stats = bot_counts.get(bot_name)
        if not stats or stats["games"] <= 0:
            continue
        bot_rows.append(
            _make_ranking_row(
                entry_id=f"bot:{bot_name}",
                username=None,
                display_name=bot_name,
                is_bot=True,
                avatar_config=dict(edition_avatars.get(bot_name) or {}),
                stats=stats,
            )
        )

    def _wins_sort_key(item: dict):
        return (
            -item["wins"],
            -item["win_rate"],
            -item["games_played"],
            (item["username"] or item["display_name"]).lower(),
        )

    wins_humans_sorted = sorted(human_rows, key=_wins_sort_key)
    wins_all_sorted = sorted(human_rows + bot_rows, key=_wins_sort_key)

    active_all_rows = [r for r in (human_rows + bot_rows) if r["games_played"] > 0]
    points_sorted = sorted(
        active_all_rows,
        key=lambda item: (
            -item["total_vp"],
            -item["wins"],
            -item["avg_vp"],
            -item["games_played"],
            (item["username"] or item["display_name"]).lower(),
        ),
    )
    awards_sorted = sorted(
        active_all_rows,
        key=lambda item: (
            -item["total_awards"],
            -item["longest_road_titles"],
            -item["largest_army_titles"],
            -item["games_played"],
            (item["username"] or item["display_name"]).lower(),
        ),
    )

    wins_humans = _assign_ranks(wins_humans_sorted)[:limit]
    wins_all = _assign_ranks(wins_all_sorted)[:limit]
    points = _assign_ranks(points_sorted)[:limit]
    awards = _assign_ranks(awards_sorted)[:limit]

    return {
        "edition": edition,
        **({"archive_cutoff": archive_cutoff} if archive_cutoff is not None else {}),
        "season": resolved_season,
        "active_season": get_active_season_id(now=now),
        "seasons": seasons,
        "league_id": league_obj.id if league_obj is not None else None,
        "league": (
            serialize_league(
                league_obj,
                viewer_username=viewer_username,
                member_rows=league_member_rows,
                matches_count=len(all_mp_matches),
            )
            if league_obj is not None
            else None
        ),
        "leaderboard": wins_humans,
        "wins_humans": wins_humans,
        "wins_all": wins_all,
        "points": points,
        "awards": awards,
    }


def _build_leaderboard_rows(season_id: str | None = "all") -> list[dict]:
    return get_leaderboard_bundle(season_id=season_id, limit=10000)["wins_humans"]


def get_leaderboard(limit: int = 100, season_id: str | None = None) -> list[dict]:
    return get_leaderboard_bundle(season_id=season_id, limit=limit)["wins_humans"]


def get_user_rank(username: str) -> int | None:
    clean = _normalize_username(username)
    if not clean:
        return None
    for row in _build_leaderboard_rows(season_id="all"):
        if row["username"] == clean:
            return int(row["rank"])
    return None


def get_match_history(
    username: str | None = None,
    limit: int = 30,
    season_id: str | None = None,
    league_id: str | None = None,
    edition: str = ILHA,
    archive_cutoff: int | None = None,
) -> list[dict]:
    clean_lid = str(league_id or "").strip() or None
    query, continuity_cutoff, linked = _ranking_matches(edition, archive_cutoff, clean_lid)
    if clean_lid:
        query = query.filter(
            StoredMatch.league_id == clean_lid,
            StoredMatch.is_ranked.is_(True),
        )
    if season_id and season_id.strip().lower() != "all":
        _, starts_at, ends_at, _ = resolve_season_bounds(season_id, now=archive_cutoff)
        if starts_at is not None:
            query = query.filter(StoredMatch.finished_at >= starts_at)
        if ends_at is not None:
            query = query.filter(StoredMatch.finished_at <= ends_at)
    if username:
        clean_user = _normalize_username(username)
        participant = StoredMatchParticipant
        own_seat = participant.username == clean_user
        previous_names = [source for source, target in linked.items() if target.username == clean_user]
        if clean_user in linked:
            own_seat = and_(own_seat, StoredMatch.edition != ILHA)
        if previous_names:
            own_seat = or_(own_seat, and_(
                StoredMatch.edition == ILHA, participant.username.in_(previous_names)
            ))
        matching_seat = db.session.query(participant.game_id).filter(
            participant.game_id == StoredMatch.game_id, participant.seat_kind == "USER", own_seat
        )
        query = query.filter(matching_seat.exists())

    matches = query.order_by(StoredMatch.finished_at.desc()).limit(limit).all()
    if not matches:
        return []

    league_ids = list({m.league_id for m in matches if m.league_id})
    league_names: dict[str, str] = {}
    if league_ids:
        for lg in (
            db.session.query(StoredLeague)
            .filter(StoredLeague.id.in_(league_ids))
            .all()
        ):
            league_names[lg.id] = lg.name

    m_ids = [m.game_id for m in matches]
    all_parts = (
        db.session.query(StoredMatchParticipant)
        .filter(StoredMatchParticipant.game_id.in_(m_ids))
        .all()
    )
    legacy_ids = {
        match.game_id for match in matches if continuity_cutoff is not None and match.edition == ILHA
    }
    human_seats = {(p.game_id, p.username) for p in all_parts if p.seat_kind == "USER"} if linked else set()
    parts_by_game: dict[str, list[dict]] = {}
    linked_winners: dict[str, StoredUser] = {}
    for p in all_parts:
        target = linked.get(p.username) if p.game_id in legacy_ids and p.seat_kind == "USER" else None
        if target and (p.game_id, target.username) in human_seats:
            target = None
        if target and p.is_winner:
            linked_winners[p.game_id] = target
        parts_by_game.setdefault(p.game_id, []).append(
            {
                "color": p.color,
                "seat_kind": p.seat_kind,
                "username": target.username if target else p.username,
                "player_key": p.player_key,
                "display_name": target.display_name if target else p.display_name,
                "victory_points": p.victory_points,
                "is_winner": p.is_winner,
                "has_longest_road": bool(getattr(p, "has_longest_road", False)),
                "has_largest_army": bool(getattr(p, "has_largest_army", False)),
            }
        )

    result = []
    for m in matches:
        parts = parts_by_game.get(m.game_id, [])
        parts.sort(key=lambda item: (-int(item["is_winner"]), -item["victory_points"]))
        winner = linked_winners.get(m.game_id)
        result.append(
            {
                "game_id": m.game_id,
                "edition": m.edition,
                "room_code": m.room_code,
                "league_id": m.league_id,
                "league_name": league_names.get(m.league_id) if m.league_id else None,
                "is_ranked": bool(getattr(m, "is_ranked", True)),
                "mode": m.mode,
                "map_template": m.map_template,
                "vps_to_win": m.vps_to_win,
                "num_turns": m.num_turns,
                "winning_color": m.winning_color,
                "winner_name": winner.display_name if winner else m.winner_name,
                "winner_username": winner.username if winner else m.winner_username,
                "winner_is_bot": m.winner_is_bot,
                "finished_at": m.finished_at,
                "participants": parts,
            }
        )
    return result


def create_room(
    host_name: str = "Anfitrião",
    players: list[str] | None = None,
    map_template: str = "BASE",
    vps_to_win: int = 10,
    discard_limit: int = 7,
    friendly_robber: bool = False,
    host_token: str | None = None,
    host_username: str | None = None,
    host_avatar_config: dict | None = None,
    seats: list[dict] | None = None,
    seat_names: list | dict | None = None,
    bot_difficulty: str | None = None,
    dice_mode: str = "random",
    bot_speed: str = "normal",
    league_id: str | None = None,
    is_friendly: bool = False,
    edition: str = ILHA,
) -> tuple[StoredRoom, str]:
    session = db.session
    clean_league_id = str(league_id or "").strip() or None
    if edition == REPUBLICA and clean_league_id:
        abort(400, description="Uma sala da República não pode ser vinculada a uma liga da Ilha.")
    resolved_friendly = bool(is_friendly)
    league_obj: StoredLeague | None = None
    league_member_count = 0
    if resolved_friendly and clean_league_id:
        abort(400, description="Partida amistosa não pode ser vinculada a uma liga.")
    if clean_league_id:
        if not host_username:
            abort(
                401,
                description="Faça login para criar uma sala vinculada a uma liga.",
            )
        league_obj = get_league_for_member(clean_league_id, host_username)
        league_member_count = len(get_league_member_usernames(league_obj.id))
        if league_member_count < MIN_LEAGUE_MEMBERS_TO_PLAY:
            abort(
                400,
                description=(
                    f"A liga '{league_obj.name}' precisa de pelo menos "
                    f"{MIN_LEAGUE_MEMBERS_TO_PLAY} membros para iniciar partidas."
                ),
            )

    room_code = _generate_room_code(session)
    resolved_host_token = (host_token or "").strip() or uuid.uuid4().hex

    normalized_diff = normalize_bot_difficulty(bot_difficulty)
    default_bot_key = BOT_DIFFICULTY_TO_KEY[normalized_diff or "medium"]

    initial_specs: list[dict] = []
    if seats and 2 <= len(seats) <= 4:
        for idx, item in enumerate(seats):
            if not isinstance(item, dict):
                continue
            raw_key = str(item.get("player_key") or "HUMAN").strip() or "HUMAN"
            if raw_key != "HUMAN" and normalized_diff is not None and item.get("use_room_difficulty"):
                raw_key = default_bot_key
            initial_specs.append(
                {
                    "player_key": raw_key,
                    "player_name": (
                        str(item.get("player_name")).strip()[:32]
                        if item.get("player_name") is not None
                        else None
                    ),
                    "is_host": bool(item.get("is_host")),
                }
            )
    if not 2 <= len(initial_specs) <= 4:
        fallback_keys = (
            players
            if players and 2 <= len(players) <= 4
            else ["HUMAN", "HUMAN", default_bot_key, default_bot_key]
        )
        for idx, p_key in enumerate(fallback_keys):
            color = SEAT_COLORS[idx]
            req_name = None
            if isinstance(seat_names, dict):
                req_name = seat_names.get(color)
            elif isinstance(seat_names, list) and idx < len(seat_names):
                req_name = seat_names[idx]
            initial_specs.append(
                {
                    "player_key": str(p_key),
                    "player_name": (
                        str(req_name).strip()[:32] if req_name is not None else None
                    ),
                    "is_host": False,
                }
            )

    host_idx = next(
        (
            idx
            for idx, sp in enumerate(initial_specs)
            if sp["player_key"] == "HUMAN" and sp.get("is_host")
        ),
        None,
    )
    if host_idx is None:
        host_idx = next(
            (idx for idx, sp in enumerate(initial_specs) if sp["player_key"] == "HUMAN"),
            0,
        )
    if initial_specs[host_idx]["player_key"] != "HUMAN":
        initial_specs[host_idx]["player_key"] = "HUMAN"

    # For league rooms, guarantee the room has EXACTLY league_member_count HUMAN seats
    # (so every member of the league has a seat, and remaining seats up to total are bots).
    if league_obj is not None and league_member_count >= MIN_LEAGUE_MEMBERS_TO_PLAY:
        while len(initial_specs) < league_member_count:
            initial_specs.append(
                {"player_key": "HUMAN", "player_name": None, "is_host": False}
            )
        human_indices = [
            idx for idx, sp in enumerate(initial_specs) if sp["player_key"] == "HUMAN"
        ]
        if len(human_indices) < league_member_count:
            for idx, sp in enumerate(initial_specs):
                if len(human_indices) >= league_member_count:
                    break
                if sp["player_key"] != "HUMAN":
                    sp["player_key"] = "HUMAN"
                    sp["player_name"] = None
                    human_indices.append(idx)
        elif len(human_indices) > league_member_count:
            for idx in reversed(human_indices):
                if len(human_indices) <= league_member_count:
                    break
                if idx == host_idx:
                    continue
                initial_specs[idx]["player_key"] = default_bot_key
                initial_specs[idx]["player_name"] = None
                human_indices.remove(idx)

    explicit_bots, used_bot_names = prescan_requested_bot_names(
        [(sp["player_key"], sp.get("player_name")) for sp in initial_specs],
        edition=edition,
    )
    remaining_bots = sum(
        1
        for idx, sp in enumerate(initial_specs)
        if sp["player_key"] != "HUMAN" and idx not in explicit_bots
    )
    bot_names_iter = iter(
        pick_bot_names(remaining_bots, exclude=used_bot_names, edition=edition)
    )
    edition_avatars = bot_avatars(edition)

    safe_guest_avatar = (
        {} if host_username else filter_unlocked_avatar_config(host_avatar_config, wins=0)
    )
    resolved_seats = []
    first_bot_key: str | None = None
    for idx, sp in enumerate(initial_specs):
        color = SEAT_COLORS[idx]
        p_key = sp["player_key"]
        if p_key == "HUMAN" and idx == host_idx:
            resolved_seats.append(
                {
                    "color": color,
                    "player_key": "HUMAN",
                    "player_name": host_name.strip() or "Anfitrião",
                    "seat_token": resolved_host_token,
                    "seat_kind": "USER" if host_username else "GUEST",
                    "username": host_username,
                    "avatar_config": safe_guest_avatar,
                }
            )
        elif p_key == "HUMAN":
            resolved_seats.append(
                {
                    "color": color,
                    "player_key": "HUMAN",
                    "player_name": OPEN_SEAT_NAME,
                    "seat_token": None,
                    "seat_kind": "GUEST",
                    "username": None,
                    "avatar_config": {},
                }
            )
        else:
            if first_bot_key is None:
                first_bot_key = p_key
            bot_name = explicit_bots.get(idx) or next(bot_names_iter)
            resolved_seats.append(
                {
                    "color": color,
                    "player_key": p_key,
                    "player_name": bot_name,
                    "seat_token": None,
                    "seat_kind": "BOT",
                    "username": None,
                    "avatar_config": dict(edition_avatars.get(bot_name) or {}),
                }
            )

    resolved_difficulty = normalized_diff or (
        infer_bot_difficulty_from_key(first_bot_key) if first_bot_key else "medium"
    )
    resolved_dice_mode = dice_mode if dice_mode in VALID_DICE_MODES else "random"
    resolved_bot_speed = normalize_bot_speed(bot_speed) or "normal"
    config = {
        "map_template": map_template,
        "vps_to_win": vps_to_win,
        "discard_limit": discard_limit,
        "friendly_robber": friendly_robber,
        "bot_difficulty": resolved_difficulty,
        "bot_speed": resolved_bot_speed,
        "dice_mode": resolved_dice_mode,
        "league_id": league_obj.id if league_obj is not None else None,
        "league_name": league_obj.name if league_obj is not None else None,
        "is_friendly": resolved_friendly,
        "created_at": int(time.time()),
    }
    if host_username:
        config["host_username"] = host_username

    room = StoredRoom(
        room_code=room_code,
        edition=edition,
        host_token=resolved_host_token,
        status="WAITING",
        config_json=json.dumps(config),
        seats_json=json.dumps(resolved_seats),
        game_id=None,
    )
    session.add(room)
    session.commit()
    return room, resolved_host_token


def close_room(
    room_code: str,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
) -> dict:
    code = (room_code or "").strip().upper()
    room = db.session.get(StoredRoom, code)
    if room is None:
        abort(404, description="Sala não encontrada")
    if not _is_room_host(room, caller_tokens=caller_tokens, auth_user=auth_user):
        abort(403, description="Apenas o anfitrião pode encerrar esta sala.")

    closed_game_id = room.game_id
    db.session.delete(room)
    db.session.commit()
    return {
        "closed": True,
        "room_code": code,
        "game_id": closed_game_id,
    }


def leave_room(
    room_code: str,
    caller_tokens: list[str] | tuple[str, ...] | set[str] | None = None,
    auth_user: StoredUser | None = None,
) -> dict:
    code = (room_code or "").strip().upper()
    room = db.session.get(StoredRoom, code)
    if room is None:
        abort(404, description="Sala não encontrada")
    if room.status != "WAITING":
        abort(
            400,
            description="A partida já foi iniciada. Peça ao anfitrião para encerrar a sala ou use Sair (Bot Assume) na mesa.",
        )

    tokens = _collect_candidate_tokens(caller_tokens=caller_tokens)
    if _is_room_host(room, caller_tokens=tokens, auth_user=auth_user):
        abort(
            400,
            description="Você é o anfitrião desta sala. Use Encerrar Sala para fechá-la.",
        )

    seats = json.loads(room.seats_json)
    released = False
    for seat in seats:
        if seat.get("player_key") != "HUMAN":
            continue
        seat_tok = seat.get("seat_token")
        tok_match = bool(seat_tok and any(_tokens_equal(seat_tok, tok) for tok in tokens))
        user_match = bool(
            auth_user is not None
            and seat.get("seat_kind") == "USER"
            and seat.get("username") == auth_user.username
        )
        if tok_match or user_match:
            seat["seat_token"] = None
            seat["player_name"] = OPEN_SEAT_NAME
            seat["seat_kind"] = "GUEST"
            seat["username"] = None
            seat["avatar_config"] = {}
            released = True

    if not released:
        abort(403, description="Você não ocupa nenhum assento nesta sala.")

    room.seats_json = json.dumps(seats)
    db.session.commit()
    return {
        "left": True,
        "room": serialize_room(room, auth_user=auth_user, caller_tokens=tokens),
    }


def list_active_rooms(
    caller_token: str | None = None,
    limit: int = 20,
    auth_user: StoredUser | None = None,
    caller_tokens_by_room: dict[str, str] | None = None,
    edition: str = ILHA,
) -> list[dict]:
    session = db.session
    active_candidates = (
        session.query(StoredRoom).filter(
            StoredRoom.status != "CLOSED", StoredRoom.edition == edition
        ).all()
    )

    game_ids = [r.game_id for r in active_candidates if r.game_id]
    finished_game_ids: set[str] = set()
    if game_ids:
        finished_game_ids = {
            row.game_id
            for row in session.query(StoredMatch.game_id)
            .filter(StoredMatch.game_id.in_(game_ids))
            .all()
        }
        remaining_ids = [gid for gid in game_ids if gid not in finished_game_ids]
        if remaining_ids:
            stored_games = (
                session.query(StoredGame)
                .filter(StoredGame.uuid.in_(remaining_ids))
                .all()
            )
            for sg in stored_games:
                if _stored_game_is_finished(sg):
                    finished_game_ids.add(sg.uuid)

    tokens_map = caller_tokens_by_room or {}
    my_league_ids: set[str] = set()
    if auth_user is not None:
        my_league_ids = {
            row.league_id
            for row in session.query(StoredLeagueMember.league_id)
            .filter_by(username=auth_user.username)
            .all()
        }

    serialized = []
    for r in active_candidates:
        if r.game_id and r.game_id in finished_game_ids:
            continue
        try:
            r_cfg = json.loads(r.config_json or "{}")
        except Exception:
            r_cfg = {}
        room_lid = r_cfg.get("league_id")
        room_tok = tokens_map.get(r.room_code)
        extra_tokens = [room_tok] if room_tok else None
        room_view = serialize_room(
            r,
            caller_token=caller_token,
            auth_user=auth_user,
            caller_tokens=extra_tokens,
        )
        # Keep league rooms private to members of that league (or seated callers)
        if (
            room_lid
            and room_lid not in my_league_ids
            and not room_view.get("is_host")
            and not room_view.get("my_color")
        ):
            continue
        serialized.append(room_view)

    # Sort so host/seated rooms come first, then WAITING rooms, then newest created_at
    serialized.sort(
        key=lambda item: (
            1 if (item.get("is_host") or item.get("my_color")) else 0,
            1 if item.get("status") == "WAITING" else 0,
            int(item.get("config", {}).get("created_at", 0)),
        ),
        reverse=True,
    )
    return serialized[:limit]


def get_room_by_game_id(game_id: str) -> StoredRoom | None:
    session = db.session
    return session.query(StoredRoom).filter_by(game_id=game_id).first()


def serialize_game_message(msg: StoredGameMessage) -> dict:
    return {
        "id": int(msg.id),
        "game_id": msg.game_id,
        "color": msg.color,
        "sender_name": msg.sender_name,
        "kind": msg.kind or "CHAT",
        "body": msg.body,
        "created_at": int(msg.created_at),
    }


def list_game_messages(
    game_id: str, after_id: int = 0, limit: int = 100
) -> list[dict]:
    safe_after = max(0, int(after_id or 0))
    safe_limit = min(max(1, int(limit or 100)), 200)
    rows = (
        db.session.query(StoredGameMessage)
        .filter(
            StoredGameMessage.game_id == game_id,
            StoredGameMessage.id > safe_after,
        )
        .order_by(StoredGameMessage.id.asc())
        .limit(safe_limit)
        .all()
    )
    return [serialize_game_message(row) for row in rows]


def create_game_message(
    game_id: str,
    color: str,
    sender_name: str,
    body: str,
    kind: str = "CHAT",
) -> dict:
    clean_kind = str(kind or "CHAT").strip().upper()
    if clean_kind not in ("CHAT", "TAUNT"):
        clean_kind = "CHAT"
    clean_color = str(color or "RED").strip().upper()[:16]
    clean_sender = (
        str(sender_name or "").strip()
        or COLOR_LABELS_PT.get(clean_color, clean_color)
    )[:64]
    clean_body = str(body or "").strip()[:240]
    row = StoredGameMessage(
        game_id=game_id,
        color=clean_color,
        sender_name=clean_sender,
        kind=clean_kind,
        body=clean_body,
        created_at=int(time.time()),
    )
    db.session.add(row)
    db.session.commit()
    return serialize_game_message(row)
