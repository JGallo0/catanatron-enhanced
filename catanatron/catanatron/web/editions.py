import os
import time

from flask import abort


ILHA = "ilha"
REPUBLICA = "republica"


def parse_edition(value: object) -> str:
    if value is None:
        return ILHA
    if value in (ILHA, REPUBLICA):
        return value
    abort(400, description="Edição inválida.")


def can_access_republica(user) -> bool:
    if user is None or not user.google_sub or not user.email:
        return False
    allowed = os.environ.get("REPUBLICA_ALLOWED_EMAILS", "").split(",")
    return user.email.strip().casefold() in {
        email.strip().casefold() for email in allowed if email.strip()
    }


def require_edition_access(edition: str, user, *, hide: bool = False) -> None:
    if edition != REPUBLICA or can_access_republica(user):
        return
    if hide:
        abort(404, description="Sala ou partida não encontrada.")
    if user is None:
        abort(401, description="Entre com Google para acessar a República.")
    abort(403, description="Sua conta não tem acesso à República.")


def republica_archive_cutoff() -> int | None:
    try:
        cutoff = int(os.environ.get("REPUBLICA_ARCHIVE_CUTOFF", ""))
    except ValueError:
        return None
    return cutoff if 0 < cutoff <= int(time.time()) else None
