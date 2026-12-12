"""Strategic trade evaluation for AI players during domestic P2P negotiation.

Handles ActionPrompt.DECIDE_TRADE (ACCEPT_TRADE vs REJECT_TRADE) and
ActionPrompt.DECIDE_ACCEPTEES (CONFIRM_TRADE vs CANCEL_TRADE) by simulating the
post-swap resource hand rather than the intermediate pre-confirmation state.
"""

from typing import Optional, Sequence

from catanatron.models.decks import (
    CITY_COST_FREQDECK,
    DEVELOPMENT_CARD_COST_FREQDECK,
    ROAD_COST_FREQDECK,
    SETTLEMENT_COST_FREQDECK,
    freqdeck_contains,
    starting_devcard_bank,
)
from catanatron.models.enums import (
    Action,
    ActionPrompt,
    ActionType,
    CITY,
    KNIGHT,
    SETTLEMENT,
)
from catanatron.state_functions import (
    get_largest_army,
    get_player_buildings,
    get_player_freqdeck,
    get_played_dev_cards,
    get_visible_victory_points,
    player_key,
    player_num_resource_cards,
)

STARTING_KNIGHT_COUNT = starting_devcard_bank().count(KNIGHT)
DEVELOPMENT_CARD_PLAYS = {
    ActionType.PLAY_KNIGHT_CARD,
    ActionType.PLAY_MONOPOLY,
    ActionType.PLAY_ROAD_BUILDING,
    ActionType.PLAY_YEAR_OF_PLENTY,
}


def _trade_cost_estimate(state, proposer_color, offering, asking):
    remaining_cards = player_num_resource_cards(state, proposer_color) - sum(offering)

    # The proposer could already hold the missing part of the cost. Their
    # public hand size bounds that possibility without inspecting its contents.
    def could_complete_cost(cost):
        received = sum(min(received, needed) for received, needed in zip(asking, cost))
        return received > 0 and remaining_cards + received >= sum(cost)

    return could_complete_cost


def _offer_can_unlock_award(state, proposer_color, could_complete_cost):
    proposer_key = player_key(state, proposer_color)
    army_holder, army_size = get_largest_army(state)
    knights_played = get_played_dev_cards(state, proposer_color, KNIGHT)
    if (
        army_holder != proposer_color
        and knights_played + 1 >= max(3, (army_size or 0) + 1)
        and len(state.development_listdeck) > 0
        and sum(get_played_dev_cards(state, color, KNIGHT) for color in state.colors)
        < STARTING_KNIGHT_COUNT
        and could_complete_cost(DEVELOPMENT_CARD_COST_FREQDECK)
    ):
        return True

    board = state.board
    if (
        board.road_color == proposer_color
        or state.player_state[f"{proposer_key}_ROADS_AVAILABLE"] == 0
        or not could_complete_cost(ROAD_COST_FREQDECK)
    ):
        return False

    # Roads are stored in both directions. Four pieces are needed before one
    # more can win, even when the new edge joins two disconnected routes.
    road_count = sum(
        left < right and owner == proposer_color
        for (left, right), owner in board.roads.items()
    )
    if road_count < 4:
        return False

    for edge in board.buildable_edges(proposer_color):
        candidate = board.copy()
        candidate.build_road(proposer_color, edge)
        if candidate.road_color == proposer_color:
            return True
    return False


def _older_development_cards(state, color):
    # Assume each public play used the oldest card. This is a conservative
    # lower bound, and the purchase's private result is never inspected.
    turns_ago = 0
    plays = 0
    old_cards = 0
    for record in reversed(state.action_records):
        action = record.action
        if action.color != color:
            continue
        if action.action_type == ActionType.END_TURN:
            turns_ago += 1
        elif action.action_type in DEVELOPMENT_CARD_PLAYS:
            plays += 1
        elif action.action_type == ActionType.BUY_DEVELOPMENT_CARD and turns_ago >= 2:
            if plays > 0:
                plays -= 1
            else:
                old_cards += 1
                if old_cards == 2:
                    break
    return old_cards


def public_win_distance(state, color, vps_to_win):
    """Estimate distance to victory from visible points and unplayed old cards."""
    points_needed = vps_to_win - get_visible_victory_points(state, color)
    if points_needed <= 1 or points_needed > 4:
        return max(1, points_needed)
    return max(1, points_needed - _older_development_cards(state, color))


def _public_trade_risk(
    state, proposer_color, proposer_vp, points_needed, could_complete_cost
):
    next_best = max(
        get_visible_victory_points(state, color)
        for color in state.colors
        if color != proposer_color
    )
    lead = proposer_vp - next_best
    leader_pressure = min(3, max(0, lead - 1)) if proposer_vp >= points_needed else 0
    old_cards = (
        _older_development_cards(state, proposer_color) if points_needed <= 4 else 0
    )
    hidden_point_pressure = 1.5 * old_cards if points_needed <= old_cards + 2 else 0
    pressure = leader_pressure + hidden_point_pressure
    if not pressure:
        return 0

    key = player_key(state, proposer_color)
    board = state.board
    if _offer_can_unlock_award(state, proposer_color, could_complete_cost):
        return pressure + 3.5
    if (
        could_complete_cost(CITY_COST_FREQDECK)
        and state.player_state[f"{key}_CITIES_AVAILABLE"] > 0
        and get_player_buildings(state, proposer_color, SETTLEMENT)
    ):
        return pressure + 3
    if (
        could_complete_cost(SETTLEMENT_COST_FREQDECK)
        and state.player_state[f"{key}_SETTLEMENTS_AVAILABLE"] > 0
        and board.buildable_node_ids(proposer_color)
    ):
        return pressure + 2.5
    if could_complete_cost(DEVELOPMENT_CARD_COST_FREQDECK) and state.development_listdeck:
        return pressure + 2
    return 0


def _score_hand_utility(state, color, hand: Sequence[int]) -> float:
    """Compute a normalized strategic utility score for a resource freqdeck."""
    key = player_key(state, color)
    cities_avail = state.player_state[f"{key}_CITIES_AVAILABLE"]
    settlements_avail = state.player_state[f"{key}_SETTLEMENTS_AVAILABLE"]
    roads_avail = state.player_state[f"{key}_ROADS_AVAILABLE"]
    owned_settlements = len(get_player_buildings(state, color, SETTLEMENT))
    can_expand_settlement = (
        settlements_avail > 0 and len(state.board.buildable_node_ids(color)) > 0
    )
    can_expand_road = roads_avail > 0 and len(state.board.buildable_edges(color)) > 0
    can_upgrade_city = cities_avail > 0 and owned_settlements > 0
    has_dev_deck = len(state.development_listdeck) > 0

    dist_city = (max(2 - hand[3], 0) + max(3 - hand[4], 0)) / 5.0
    dist_settlement = (
        max(1 - hand[0], 0)
        + max(1 - hand[1], 0)
        + max(1 - hand[2], 0)
        + max(1 - hand[3], 0)
    ) / 4.0
    dist_dev = (
        max(1 - hand[2], 0) + max(1 - hand[3], 0) + max(1 - hand[4], 0)
    ) / 3.0
    dist_road = (max(1 - hand[0], 0) + max(1 - hand[1], 0)) / 2.0

    city_weight = 8.0 if can_upgrade_city else 1.5
    settlement_weight = 7.5 if can_expand_settlement else 1.5
    dev_weight = 3.5 if has_dev_deck else 0.5
    road_weight = 2.5 if can_expand_road else 0.5

    unlock_bonus = 0.0
    if can_upgrade_city and freqdeck_contains(hand, CITY_COST_FREQDECK):
        unlock_bonus += 12.0
    if can_expand_settlement and freqdeck_contains(hand, SETTLEMENT_COST_FREQDECK):
        unlock_bonus += 10.0
    if has_dev_deck and freqdeck_contains(hand, DEVELOPMENT_CARD_COST_FREQDECK):
        unlock_bonus += 4.0
    if can_expand_road and freqdeck_contains(hand, ROAD_COST_FREQDECK):
        unlock_bonus += 2.5

    total_cards = sum(hand)
    discard_limit = max(1, int(getattr(state, "discard_limit", 7)))
    excess = max(0, total_cards - discard_limit)
    discard_penalty = (4.5 + excess * 2.5) if excess > 0 else 0.0
    surplus_penalty = sum(max(count - 2, 0) * 0.45 for count in hand)

    return (
        unlock_bonus
        + total_cards * 1.4
        - dist_city * city_weight
        - dist_settlement * settlement_weight
        - dist_dev * dev_weight
        - dist_road * road_weight
        - discard_penalty
        - surplus_penalty
    )


def evaluate_trade_decision(
    player_color,
    game,
    playable_actions,
    accept_threshold: float = 0.4,
    *,
    protect_endgame: bool = False,
) -> Optional[Action]:
    """Return a strategic domestic trade decision, or None outside trade prompts."""
    prompt = game.state.current_prompt
    if prompt not in (ActionPrompt.DECIDE_TRADE, ActionPrompt.DECIDE_ACCEPTEES):
        return None
    if not playable_actions:
        return None
    if len(playable_actions) == 1:
        return playable_actions[0]

    if prompt == ActionPrompt.DECIDE_TRADE:
        accept_action = next(
            (a for a in playable_actions if a.action_type == ActionType.ACCEPT_TRADE),
            None,
        )
        reject_action = next(
            (a for a in playable_actions if a.action_type == ActionType.REJECT_TRADE),
            None,
        )
        if accept_action is None:
            return reject_action or playable_actions[0]
        if reject_action is None:
            return accept_action

        trade_value = accept_action.value or game.state.current_trade
        offering = trade_value[:5]
        asking = trade_value[5:10]
        proposer_idx = (
            trade_value[10] if len(trade_value) > 10 else game.state.current_turn_index
        )
        proposer_color = game.state.colors[proposer_idx]
        proposer_vp = get_visible_victory_points(game.state, proposer_color)
        points_needed = game.vps_to_win - proposer_vp
        public_risk = 0
        if protect_endgame:
            could_complete_cost = _trade_cost_estimate(
                game.state, proposer_color, offering, asking
            )
            if points_needed <= 1 or (
                points_needed == 2
                and _offer_can_unlock_award(game.state, proposer_color, could_complete_cost)
            ) or (
                points_needed <= 3
                and game.state.development_listdeck
                and could_complete_cost(DEVELOPMENT_CARD_COST_FREQDECK)
                and public_win_distance(game.state, proposer_color, game.vps_to_win) == 1
            ):
                return reject_action
            public_risk = _public_trade_risk(
                game.state, proposer_color, proposer_vp, points_needed, could_complete_cost
            )

        my_hand = get_player_freqdeck(game.state, player_color)
        after_hand = [
            held + gain - give for held, gain, give in zip(my_hand, offering, asking)
        ]
        if any(c < 0 for c in after_hand):
            return reject_action

        before_score = _score_hand_utility(game.state, player_color, my_hand)
        after_score = _score_hand_utility(game.state, player_color, after_hand)

        if proposer_vp >= game.vps_to_win - 1:
            leader_penalty = 5.5
        elif proposer_vp >= game.vps_to_win - 2:
            leader_penalty = 2.0
        else:
            leader_penalty = 0.0

        net_gain = (after_score - before_score) - leader_penalty - public_risk
        return accept_action if net_gain >= accept_threshold else reject_action

    # ActionPrompt.DECIDE_ACCEPTEES
    cancel_action = next(
        (a for a in playable_actions if a.action_type == ActionType.CANCEL_TRADE),
        None,
    )
    confirm_actions = [
        a for a in playable_actions if a.action_type == ActionType.CONFIRM_TRADE
    ]
    if not confirm_actions:
        return cancel_action or playable_actions[0]

    my_hand = get_player_freqdeck(game.state, player_color)
    before_score = _score_hand_utility(game.state, player_color, my_hand)

    best_action = None
    best_combined_score = float("-inf")
    best_hand_delta = float("-inf")

    for action in confirm_actions:
        offering = action.value[:5]
        asking = action.value[5:10]
        partner_color = action.value[10]
        after_hand = [
            held - give + gain for held, give, gain in zip(my_hand, offering, asking)
        ]
        if any(c < 0 for c in after_hand):
            continue
        after_score = _score_hand_utility(game.state, player_color, after_hand)
        hand_delta = after_score - before_score
        partner_vp = get_visible_victory_points(game.state, partner_color)
        partner_penalty = 0.75 * partner_vp + (
            4.0 if partner_vp >= game.vps_to_win - 1 else 0.0
        )
        combined = hand_delta - partner_penalty
        if combined > best_combined_score:
            best_combined_score = combined
            best_hand_delta = hand_delta
            best_action = action

    if best_action is None or (cancel_action is not None and best_hand_delta < -2.0):
        return cancel_action or playable_actions[0]
    return best_action
