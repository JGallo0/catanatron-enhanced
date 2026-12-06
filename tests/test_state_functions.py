import pytest

from catanatron.state import State
from catanatron.apply_action import apply_action
from catanatron.state_functions import (
    buy_dev_card,
    get_actual_victory_points,
    get_largest_army,
    play_dev_card,
    player_deck_random_select,
    player_deck_replenish,
)
from catanatron.models.enums import (
    KNIGHT,
    ORE,
    SHEEP,
    WHEAT,
    Action,
    ActionType,
)
from catanatron.models.player import Color, SimplePlayer


def test_cant_steal_devcards():
    # Arrange: Have RED buy 1 dev card (and have no resource cards)
    players = [SimplePlayer(Color.RED), SimplePlayer(Color.BLUE)]
    state = State(players)
    player_deck_replenish(state, Color.RED, WHEAT)
    player_deck_replenish(state, Color.RED, ORE)
    player_deck_replenish(state, Color.RED, SHEEP)
    buy_dev_card(state, Color.RED, KNIGHT)

    # Act: Attempt to steal a resource
    with pytest.raises(IndexError):  # no resource cards in hand
        player_deck_random_select(state, Color.RED)


def test_defeating_your_own_largest_army_doesnt_give_more_vps():
    # Arrange: Buy all dev cards
    players = [SimplePlayer(Color.RED), SimplePlayer(Color.BLUE)]
    state = State(players)
    player_deck_replenish(state, players[0].color, SHEEP, 26)
    player_deck_replenish(state, players[0].color, WHEAT, 26)
    player_deck_replenish(state, players[0].color, ORE, 26)
    for i in range(25):
        apply_action(
            state, Action(players[0].color, ActionType.BUY_DEVELOPMENT_CARD, None)
        )
    assert get_largest_army(state) == (None, None)
    assert get_actual_victory_points(state, Color.RED) == 5

    # Act - Assert
    play_dev_card(state, Color.RED, KNIGHT)
    play_dev_card(state, Color.RED, KNIGHT)
    play_dev_card(state, Color.RED, KNIGHT)
    assert get_largest_army(state) == (Color.RED, 3)
    assert get_actual_victory_points(state, Color.RED) == 7

    # Act - Assert
    play_dev_card(state, Color.RED, KNIGHT)
    assert get_largest_army(state) == (Color.RED, 4)
    assert get_actual_victory_points(state, Color.RED) == 7


def test_maintain_longest_road_revokes_vp_when_holder_loses_title_to_none():
    from catanatron.state_functions import (
        get_longest_road_color,
        get_visible_victory_points,
        maintain_longest_road,
    )

    players = [SimplePlayer(Color.RED), SimplePlayer(Color.BLUE)]
    state = State(players)

    # RED gains Longest Road (+2 VP)
    maintain_longest_road(
        state,
        previous_road_color=None,
        road_color=Color.RED,
        road_lengths={Color.RED: 5, Color.BLUE: 2},
    )
    assert get_longest_road_color(state) == Color.RED
    assert get_visible_victory_points(state, Color.RED) == 2
    assert get_actual_victory_points(state, Color.RED) == 2

    # RED is plowed down to 3 and nobody has >= 5 -> road_color becomes None
    maintain_longest_road(
        state,
        previous_road_color=Color.RED,
        road_color=None,
        road_lengths={Color.RED: 3, Color.BLUE: 2},
    )
    assert get_longest_road_color(state) is None
    assert get_visible_victory_points(state, Color.RED) == 0
    assert get_actual_victory_points(state, Color.RED) == 0
    assert get_visible_victory_points(state, Color.BLUE) == 0
    assert get_actual_victory_points(state, Color.BLUE) == 0
