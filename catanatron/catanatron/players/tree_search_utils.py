import math
from collections import defaultdict

from catanatron.game import Game
from catanatron.models.map import number_probability
from catanatron.models.enums import (
    DEVELOPMENT_CARDS,
    RESOURCES,
    SETTLEMENT,
    CITY,
    Action,
    ActionRecord,
    ActionType,
)
from catanatron.players.trade_evaluator import public_win_distance
from catanatron.state_functions import (
    get_player_buildings,
    get_dev_cards_in_hand,
    get_player_freqdeck,
    get_enemy_colors,
    get_visible_victory_points,
    player_num_resource_cards,
)
from catanatron.features import build_production_features
from catanatron.players.value import value_production

DETERMINISTIC_ACTIONS = set(
    [
        ActionType.END_TURN,
        ActionType.BUILD_SETTLEMENT,
        ActionType.BUILD_ROAD,
        ActionType.BUILD_CITY,
        ActionType.PLAY_KNIGHT_CARD,
        ActionType.PLAY_YEAR_OF_PLENTY,
        ActionType.PLAY_ROAD_BUILDING,
        ActionType.MARITIME_TRADE,
        ActionType.OFFER_TRADE,
        ActionType.ACCEPT_TRADE,
        ActionType.REJECT_TRADE,
        ActionType.CONFIRM_TRADE,
        ActionType.CANCEL_TRADE,
        ActionType.DISCARD_RESOURCE,  # for simplicity... ok if reality is slightly different
        ActionType.PLAY_MONOPOLY,  # for simplicity... we assume good card-counting and bank is visible...
    ]
)


def execute_deterministic(game, action):
    copy = game.copy()
    copy.execute(action, validate_action=False)
    return [(copy, 1)]


def execute_spectrum(game: Game, action: Action):
    """Returns [(game_copy, proba), ...] tuples for result of given action.
    Result probas should add up to 1. Does not modify self"""
    if action.action_type in DETERMINISTIC_ACTIONS:
        return execute_deterministic(game, action)
    elif action.action_type == ActionType.BUY_DEVELOPMENT_CARD:
        results = []

        # Get the possible deck from the perspective of the current player
        # by getting all face down cards
        current_deck = game.state.development_listdeck.copy()
        for color in get_enemy_colors(game.state.colors, action.color):
            for card in DEVELOPMENT_CARDS:
                number = get_dev_cards_in_hand(game.state, color, card)
                current_deck += [card] * number

        for card in set(current_deck):
            option_action = Action(action.color, action.action_type, card)
            option_game = game.copy()
            try:
                option_game.execute(option_action, validate_action=False)
            except Exception:
                # ignore exceptions, since player might imagine impossible outcomes.
                # ignoring means the value function of this node will be flattened,
                # to the one before.
                pass
            results.append((option_game, current_deck.count(card) / len(current_deck)))
        return results
    elif action.action_type == ActionType.ROLL:
        results = []
        for roll in range(2, 13):
            outcome = (roll // 2, math.ceil(roll / 2))

            option_action = Action(action.color, action.action_type, outcome)
            option_game = game.copy()
            option_game.execute(option_action, validate_action=False)
            results.append((option_game, number_probability(roll)))
        return results
    elif action.action_type == ActionType.MOVE_ROBBER:
        (coordinate, robbed_color) = action.value
        if robbed_color is None:  # no one to steal, then deterministic
            return execute_deterministic(game, action)

        results = []
        opponent_hand = get_player_freqdeck(game.state, robbed_color)
        opponent_hand_size = sum(opponent_hand)
        if opponent_hand_size == 0:
            # Nothing to steal
            return execute_deterministic(game, action)

        for card in RESOURCES:
            option_action = Action(
                action.color,
                action.action_type,
                (coordinate, robbed_color),
            )
            option_action_record = ActionRecord(action=option_action, result=card)
            option_game = game.copy()
            try:
                option_game.execute(
                    option_action,
                    validate_action=False,
                    action_record=option_action_record,
                )
            except Exception:
                # ignore exceptions, since player might imagine impossible outcomes.
                # ignoring means the value function of this node will be flattened,
                # to the one before.
                pass
            results.append((option_game, 1 / 5.0))
        return results
    else:
        raise RuntimeError("Unknown ActionType " + str(action.action_type))


def expand_spectrum(game, actions):
    """Consumes game if playable_actions not specified"""
    children = defaultdict(list)
    for action in actions:
        outprobas = execute_spectrum(game, action)
        children[action] = outprobas
    return children  # action => (game, proba)[]


def list_prunned_actions(game: Game):
    current_color = game.state.current_color()
    playable_actions = game.playable_actions
    actions = playable_actions.copy()
    types = set(map(lambda a: a.action_type, playable_actions))

    # Prune Initial Settlements at 1-tile places
    if ActionType.BUILD_SETTLEMENT in types and game.state.is_initial_build_phase:
        actions = filter(
            lambda a: len(game.state.board.map.adjacent_tiles[a.value]) != 1, actions
        )

    # Prune Trading if can hold for resources. Only for rare resources.
    if ActionType.MARITIME_TRADE in types:
        port_resources = game.state.board.get_player_port_resources(current_color)
        has_three_to_one = None in port_resources
        # TODO: for 2:1 ports, skip any 3:1 or 4:1 trades
        # TODO: if can_safely_hold, prune all
        tmp_actions = []
        for action in actions:
            if action.action_type != ActionType.MARITIME_TRADE:
                tmp_actions.append(action)
                continue
            # has 3:1, skip any 4:1 trades
            if has_three_to_one and action.value[3] is not None:
                continue
            tmp_actions.append(action)
        actions = tmp_actions

    if ActionType.MOVE_ROBBER in types:
        actions = prune_robber_actions(current_color, game, actions)

    return list(actions)


def choose_hard_robber_action(game, actions):
    """Rank legal placements and victims using only public information."""
    state = game.state
    actor = state.current_color()
    distances = {
        color: public_win_distance(state, color, game.vps_to_win)
        for color in state.colors
        if color != actor
    }
    threat = {
        color: (4, 2.6, 1.8, 1.3, 1)[min(distance, 5) - 1]
        for color, distance in distances.items()
    }
    hand_sizes = {
        color: player_num_resource_cards(state, color) for color in distances
    }
    blocked_production = {}

    def score(action):
        coordinate, victim = action.value
        if coordinate not in blocked_production:
            tile = state.board.map.tiles[coordinate]
            pips = 6 - abs(7 - tile.number) if tile.number is not None else 0
            impact = 0
            for node in tile.nodes.values():
                building = state.board.buildings.get(node)
                if building is not None:
                    color, kind = building
                    weight = -4 if color == actor else threat[color]
                    impact += weight * (2 if kind == CITY else 1)
            blocked_production[coordinate] = pips * impact

        # One stolen card matters more to a close contender with a small hand.
        # Keep this bonus small relative to the production denied by the tile.
        steal = 0
        if victim is not None and hand_sizes[victim] > 0:
            steal = threat[victim] + 1 / hand_sizes[victim]
        return blocked_production[coordinate] + steal

    return max(actions, key=score)


def prune_robber_actions(current_color, game, actions):
    """Eliminate all but the most impactful robber placement across all enemies."""
    enemy_colors = list(get_enemy_colors(game.state.colors, current_color))
    enemy_owned_tiles = set()
    for enemy_color in enemy_colors:
        for node_id in get_player_buildings(game.state, enemy_color, SETTLEMENT):
            enemy_owned_tiles.update(game.state.board.map.adjacent_tiles[node_id])
        for node_id in get_player_buildings(game.state, enemy_color, CITY):
            enemy_owned_tiles.update(game.state.board.map.adjacent_tiles[node_id])

    robber_moves = [
        a
        for a in actions
        if a.action_type == ActionType.MOVE_ROBBER
        and game.state.board.map.tiles[a.value[0]] in enemy_owned_tiles
    ]

    if len(robber_moves) == 0:
        return actions

    board = game.state.board
    discard_limit = max(1, int(getattr(game.state, "discard_limit", 7)))
    vps_to_win = getattr(game, "vps_to_win", 10)
    visible_vps = {
        c: get_visible_victory_points(game.state, c) for c in game.state.colors
    }
    hand_sizes = {
        c: player_num_resource_cards(game.state, c) for c in game.state.colors
    }

    def impact(action):
        coordinate, robbed_color = action.value
        tile = board.map.tiles[coordinate]
        tile_proba = 0.0 if tile.resource is None else number_probability(tile.number)

        self_loss = 0.0
        enemy_impact = 0.0
        for node_id in tile.nodes.values():
            building = board.buildings.get(node_id)
            if building is None:
                continue
            b_color, b_type = building
            mult = 2.0 if b_type == CITY else 1.0
            if b_color == current_color:
                self_loss += mult * tile_proba
            else:
                vp = visible_vps[b_color]
                threat = 2.2 if vp >= vps_to_win - 2 else (1.0 + 0.15 * vp)
                enemy_impact += mult * max(tile_proba, 0.01) * threat

        steal_bonus = 0.0
        if robbed_color is not None:
            cards = hand_sizes.get(robbed_color, 0)
            if cards > 0:
                v_vp = visible_vps.get(robbed_color, 0)
                steal_bonus = (
                    0.05
                    + 0.012 * v_vp
                    + 0.004 * min(cards, 12)
                    + (0.04 if cards > discard_limit else 0.0)
                )

        return enemy_impact - 5.0 * self_loss + steal_bonus

    most_impactful_robber_action = max(robber_moves, key=impact)
    return [
        a
        for a in actions
        if a.action_type != ActionType.MOVE_ROBBER or a == most_impactful_robber_action
    ]
