import pytest

from catanatron.models.map import MINI_MAP_TEMPLATE, CatanMap
from catanatron.models.enums import RESOURCES
from catanatron.models.board import Board, get_node_distances
from catanatron.models.player import Color


def test_initial_build_phase_bypasses_restrictions():
    board = Board()
    with pytest.raises(ValueError):  # not connected and not initial-placement
        board.build_settlement(Color.RED, 3)
    with pytest.raises(ValueError):  # not connected to settlement
        board.build_road(Color.RED, (3, 2))

    board.build_settlement(Color.RED, 3, initial_build_phase=True)


def test_roads_must_always_be_connected():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)

    with pytest.raises(ValueError):  # not connected to settlement
        board.build_road(Color.RED, (2, 1))
    board.build_road(Color.RED, (3, 2))
    board.build_road(Color.RED, (2, 1))
    board.build_road(Color.RED, (3, 4))


def test_must_build_distance_two():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))

    with pytest.raises(ValueError):  # distance less than 2
        board.build_settlement(Color.BLUE, 4, initial_build_phase=True)
    board.build_settlement(Color.BLUE, 1, initial_build_phase=True)


def test_placements_must_be_connected():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))

    with pytest.raises(ValueError):  # distance less than 2 (even if connected)
        board.build_settlement(Color.RED, 2)
    with pytest.raises(ValueError):  # not connected
        board.build_settlement(Color.RED, 1)

    board.build_road(Color.RED, (2, 1))
    board.build_settlement(Color.RED, 1)


def test_city_requires_settlement_first():
    board = Board()
    with pytest.raises(ValueError):  # no settlement there
        board.build_city(Color.RED, 3)

    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_city(Color.RED, 3)


def test_calling_the_edge_differently_is_not_a_problem():
    """Tests building on (0,0,0), East is the same as (1,-1,0), West"""
    pass


def test_get_ports():
    board = Board()
    ports = board.map.port_nodes
    for resource in RESOURCES:
        assert len(ports[resource]) == 2
    assert len(ports[None]) == 8


def test_node_distances():
    node_distances = get_node_distances()
    assert node_distances[2][3] == 1

    # Test are symmetric
    assert node_distances[0][3] == 3
    assert node_distances[3][0] == 3

    assert node_distances[3][9] == 2
    assert node_distances[3][29] == 4

    assert node_distances[34][32] == 2
    assert node_distances[31][45] == 11


# ===== Buildable nodes
def test_buildable_nodes():
    board = Board()
    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 0
    nodes = board.buildable_node_ids(Color.RED, initial_build_phase=True)
    assert len(nodes) == 54


def test_buildable_nodes_in_mini_map():
    board = Board(catan_map=CatanMap.from_template(MINI_MAP_TEMPLATE, "random"))
    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 0
    nodes = board.buildable_node_ids(Color.RED, initial_build_phase=True)
    assert len(nodes) == 24


def test_placing_settlement_removes_four_buildable_nodes():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 0
    nodes = board.buildable_node_ids(Color.RED, initial_build_phase=True)
    assert len(nodes) == 50
    nodes = board.buildable_node_ids(Color.BLUE, initial_build_phase=True)
    assert len(nodes) == 50


def test_buildable_nodes_respects_distance_two():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)

    board.build_road(Color.RED, (3, 4))
    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 0

    board.build_road(Color.RED, (4, 5))
    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 1
    assert nodes.pop() == 5


def test_cant_use_enemy_roads_to_connect():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))

    board.build_settlement(Color.BLUE, 1, initial_build_phase=True)
    board.build_road(Color.BLUE, (1, 2))
    board.build_road(Color.BLUE, (0, 1))
    board.build_road(Color.BLUE, (0, 20))  # north out of center tile

    nodes = board.buildable_node_ids(Color.RED)
    assert len(nodes) == 0

    nodes = board.buildable_node_ids(Color.BLUE)
    assert len(nodes) == 1


# ===== Buildable edges
def test_buildable_edges_simple():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    buildable = board.buildable_edges(Color.RED)
    assert len(buildable) == 3


def test_buildable_edges_in_mini():
    board = Board(catan_map=CatanMap.from_template(MINI_MAP_TEMPLATE, "random"))
    board.build_settlement(Color.RED, 19, initial_build_phase=True)
    buildable = board.buildable_edges(Color.RED)
    assert len(buildable) == 2


def test_buildable_edges():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 4))
    buildable = board.buildable_edges(Color.RED)
    assert len(buildable) == 4


def test_water_edge_is_not_buildable():
    board = Board()
    top_left_north_edge = 45
    board.build_settlement(Color.RED, top_left_north_edge, initial_build_phase=True)
    buildable = board.buildable_edges(Color.RED)
    assert len(buildable) == 2


# ===== Find connected components
def test_connected_components_empty_board():
    board = Board()
    components = board.find_connected_components(Color.RED)
    assert len(components) == 0


def test_one_connected_component():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))
    board.build_settlement(Color.RED, 1, initial_build_phase=True)
    board.build_road(Color.RED, (1, 2))
    components = board.find_connected_components(Color.RED)
    assert len(components) == 1

    board.build_road(Color.RED, (0, 1))
    components = board.find_connected_components(Color.RED)
    assert len(components) == 1


def test_two_connected_components():
    board = Board()
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 4))
    components = board.find_connected_components(Color.RED)
    assert len(components) == 1

    board.build_settlement(Color.RED, 1, initial_build_phase=True)
    board.build_road(Color.RED, (0, 1))
    components = board.find_connected_components(Color.RED)
    assert len(components) == 2


def test_three_connected_components_bc_enemy_cut_road():
    board = Board()
    # Initial Building Phase of 2 players:
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 4))

    board.build_settlement(Color.BLUE, 15, initial_build_phase=True)
    board.build_road(Color.BLUE, (15, 4))
    board.build_settlement(Color.BLUE, 34, initial_build_phase=True)
    board.build_road(Color.BLUE, (34, 13))

    board.build_settlement(Color.RED, 1, initial_build_phase=True)
    board.build_road(Color.RED, (0, 1))

    # Extend road in a risky way
    board.build_road(Color.RED, (5, 0))
    board.build_road(Color.RED, (5, 16))

    # Plow </3
    board.build_road(Color.BLUE, (5, 4))
    board.build_settlement(Color.BLUE, 5)

    components = board.find_connected_components(Color.RED)
    assert len(components) == 3


def test_connected_components():
    board = Board()
    assert board.find_connected_components(Color.RED) == []

    # Simple test: roads stay at component, disconnected settlement creates new
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))
    assert len(board.find_connected_components(Color.RED)) == 1
    assert len(board.find_connected_components(Color.RED)[0]) == 2

    # This is just to be realistic
    board.build_settlement(Color.BLUE, 13, initial_build_phase=True)
    board.build_road(Color.BLUE, (13, 14))
    board.build_settlement(Color.BLUE, 37, initial_build_phase=True)
    board.build_road(Color.BLUE, (37, 14))

    board.build_settlement(Color.RED, 0, initial_build_phase=True)
    board.build_road(Color.RED, (0, 1))
    assert len(board.find_connected_components(Color.RED)) == 2
    assert len(board.find_connected_components(Color.RED)[0]) == 2
    assert len(board.find_connected_components(Color.RED)[1]) == 2

    # Merging subcomponents
    board.build_road(Color.RED, (1, 2))
    assert len(board.find_connected_components(Color.RED)) == 1
    assert len(board.find_connected_components(Color.RED)[0]) == 4

    board.build_road(Color.RED, (3, 4))
    board.build_road(Color.RED, (4, 15))
    board.build_road(Color.RED, (15, 17))
    assert len(board.find_connected_components(Color.RED)) == 1

    # Enemy cutoff
    board.build_road(Color.BLUE, (14, 15))
    board.build_settlement(Color.BLUE, 15)
    assert len(board.find_connected_components(Color.RED)) == 2


def test_building_road_to_enemy_works_well():
    board = Board()

    board.build_settlement(Color.BLUE, 0, initial_build_phase=True)
    board.build_settlement(Color.RED, 3, initial_build_phase=True)
    board.build_road(Color.RED, (3, 2))
    board.build_road(Color.RED, (2, 1))
    board.build_road(Color.RED, (1, 0))

    # Test building towards enemy works well.
    assert len(board.find_connected_components(Color.RED)) == 1
    assert len(board.find_connected_components(Color.RED)[0]) == 3


def test_building_into_enemy_doesnt_merge_components():
    board = Board()

    board.build_settlement(Color.BLUE, 0, initial_build_phase=True)
    board.build_settlement(Color.RED, 16, initial_build_phase=True)
    board.build_settlement(Color.RED, 6, initial_build_phase=True)
    board.build_road(Color.RED, (16, 5))
    board.build_road(Color.RED, (5, 0))
    board.build_road(Color.RED, (6, 1))
    board.build_road(Color.RED, (1, 0))
    assert len(board.find_connected_components(Color.RED)) == 2


def test_enemy_edge_not_buildable():
    board = Board()
    board.build_settlement(Color.BLUE, 0, initial_build_phase=True)
    board.build_road(Color.BLUE, (0, 1))

    board.build_settlement(Color.RED, 2, initial_build_phase=True)
    board.build_road(Color.RED, (2, 1))
    buildable_edges = board.buildable_edges(Color.RED)
    assert len(buildable_edges) == 3


def test_many_buildings():
    board = Board()
    board.build_settlement(Color.ORANGE, 7, True)
    board.build_settlement(Color.ORANGE, 12, True)
    board.build_road(Color.ORANGE, (6, 7))
    board.build_road(Color.ORANGE, (7, 8))
    board.build_road(Color.ORANGE, (8, 9))
    board.build_road(Color.ORANGE, (8, 27))
    board.build_road(Color.ORANGE, (26, 27))
    board.build_road(Color.ORANGE, (9, 10))
    board.build_road(Color.ORANGE, (10, 11))
    board.build_road(Color.ORANGE, (11, 12))
    board.build_road(Color.ORANGE, (12, 13))
    board.build_road(Color.ORANGE, (13, 34))
    assert len(board.find_connected_components(Color.ORANGE)) == 1

    board.build_settlement(Color.WHITE, 30, True)
    board.build_road(Color.WHITE, (29, 30))
    board.build_road(Color.WHITE, (10, 29))
    board.build_road(Color.WHITE, (28, 29))
    board.build_road(Color.WHITE, (27, 28))
    board.build_settlement(Color.WHITE, 10)  # cut
    board.build_road(Color.WHITE, (30, 31))
    board.build_road(Color.WHITE, (31, 32))
    board.build_settlement(Color.WHITE, 32)
    board.build_road(Color.WHITE, (11, 32))
    board.build_road(Color.WHITE, (32, 33))
    board.build_road(Color.WHITE, (33, 34))
    board.build_settlement(Color.WHITE, 34)
    board.build_road(Color.WHITE, (34, 35))
    board.build_road(Color.WHITE, (35, 36))

    board.build_settlement(Color.WHITE, 41, True)
    board.build_city(Color.WHITE, 41)
    board.build_road(Color.WHITE, (41, 42))
    board.build_road(Color.WHITE, (40, 42))
    board.build_settlement(Color.WHITE, 27)  # cut

    assert len(board.find_connected_components(Color.WHITE)) == 2
    assert len(board.find_connected_components(Color.ORANGE)) == 3


def test_plow_does_not_award_longest_road_under_five():
    """Regression: cutting an opponent road when max road length is < 5 must never grant Longest Road."""
    board = Board()
    # ORANGE builds 4 roads (longest on board, but below the 5-road threshold)
    board.build_settlement(Color.ORANGE, 45, initial_build_phase=True)
    board.build_road(Color.ORANGE, (45, 46))
    board.build_road(Color.ORANGE, (46, 48))
    board.build_road(Color.ORANGE, (48, 49))
    board.build_road(Color.ORANGE, (49, 50))
    assert board.road_lengths[Color.ORANGE] == 4
    assert board.road_color is None
    assert board.road_length == 0

    # WHITE builds 2 connected roads passing through node 27
    board.build_settlement(Color.WHITE, 25, initial_build_phase=True)
    board.build_road(Color.WHITE, (25, 26))
    board.build_road(Color.WHITE, (26, 27))
    board.build_road(Color.WHITE, (27, 28))

    # RED reaches node 27 and cuts WHITE's road with a settlement
    board.build_settlement(Color.RED, 9, initial_build_phase=True)
    board.build_road(Color.RED, (9, 8))
    board.build_road(Color.RED, (8, 27))
    prev_color, new_color, _ = board.build_settlement(Color.RED, 27)

    assert prev_color is None
    assert new_color is None
    assert board.road_color is None
    assert board.road_length == 0


def test_plow_revokes_longest_road_when_nobody_has_five():
    board = Board()
    # ORANGE builds 5 roads and earns Longest Road
    board.build_settlement(Color.ORANGE, 24, initial_build_phase=True)
    board.build_road(Color.ORANGE, (24, 25))
    board.build_road(Color.ORANGE, (25, 26))
    board.build_road(Color.ORANGE, (26, 27))
    board.build_road(Color.ORANGE, (27, 28))
    board.build_road(Color.ORANGE, (28, 29))
    assert board.road_color == Color.ORANGE
    assert board.road_length == 5

    # BLUE has 4 roads (not enough)
    board.build_settlement(Color.BLUE, 45, initial_build_phase=True)
    board.build_road(Color.BLUE, (45, 46))
    board.build_road(Color.BLUE, (46, 48))
    board.build_road(Color.BLUE, (48, 49))
    board.build_road(Color.BLUE, (49, 50))

    # RED cuts ORANGE at node 27 -> ORANGE drops to length 3
    board.build_settlement(Color.RED, 9, initial_build_phase=True)
    board.build_road(Color.RED, (9, 8))
    board.build_road(Color.RED, (8, 27))
    prev_color, new_color, road_lengths = board.build_settlement(Color.RED, 27)

    assert prev_color == Color.ORANGE
    assert new_color is None
    assert road_lengths[Color.ORANGE] == 3
    assert board.road_color is None
    assert board.road_length == 0

    # BLUE builds a 5th road and claims Longest Road cleanly
    prev_color, new_color, _ = board.build_road(Color.BLUE, (50, 51))
    assert prev_color is None
    assert new_color == Color.BLUE
    assert board.road_color == Color.BLUE
    assert board.road_length == 5


def test_plow_transfers_longest_road_to_unique_leader():
    board = Board()
    # ORANGE builds 6 roads (holder)
    board.build_settlement(Color.ORANGE, 24, initial_build_phase=True)
    for edge in [(24, 25), (25, 26), (26, 27), (27, 28), (28, 29), (29, 30)]:
        board.build_road(Color.ORANGE, edge)
    assert board.road_color == Color.ORANGE
    assert board.road_length == 6

    # BLUE builds 5 roads
    board.build_settlement(Color.BLUE, 33, initial_build_phase=True)
    for edge in [(33, 34), (34, 35), (35, 36), (36, 37), (37, 38)]:
        board.build_road(Color.BLUE, edge)
    assert board.road_color == Color.ORANGE

    # WHITE cuts ORANGE at node 27 -> ORANGE drops to 3, BLUE is unique leader at 5
    board.build_settlement(Color.WHITE, 9, initial_build_phase=True)
    board.build_road(Color.WHITE, (9, 8))
    board.build_road(Color.WHITE, (8, 27))
    prev_color, new_color, _ = board.build_settlement(Color.WHITE, 27)

    assert prev_color == Color.ORANGE
    assert new_color == Color.BLUE
    assert board.road_color == Color.BLUE
    assert board.road_length == 5


def test_plow_keeps_holder_when_tied_for_longest():
    board = Board()
    # ORANGE builds 6 roads (holder)
    board.build_settlement(Color.ORANGE, 24, initial_build_phase=True)
    for edge in [(24, 25), (25, 26), (26, 27), (27, 28), (28, 29), (29, 30)]:
        board.build_road(Color.ORANGE, edge)
    assert board.road_color == Color.ORANGE

    # BLUE builds 5 roads
    board.build_settlement(Color.BLUE, 33, initial_build_phase=True)
    for edge in [(33, 34), (34, 35), (35, 36), (36, 37), (37, 38)]:
        board.build_road(Color.BLUE, edge)

    # WHITE cuts ORANGE at node 29 -> ORANGE drops from 6 to 5 (tied with BLUE at 5)
    board.build_settlement(Color.WHITE, 11, initial_build_phase=True)
    board.build_road(Color.WHITE, (11, 10))
    board.build_road(Color.WHITE, (10, 29))
    prev_color, new_color, _ = board.build_settlement(Color.WHITE, 29)

    assert prev_color == Color.ORANGE
    assert new_color == Color.ORANGE
    assert board.road_color == Color.ORANGE
    assert board.road_length == 5


def test_plow_sets_aside_longest_road_on_non_holder_tie():
    board = Board()
    # ORANGE builds 6 roads (holder)
    board.build_settlement(Color.ORANGE, 24, initial_build_phase=True)
    for edge in [(24, 25), (25, 26), (26, 27), (27, 28), (28, 29), (29, 30)]:
        board.build_road(Color.ORANGE, edge)
    assert board.road_color == Color.ORANGE

    # BLUE builds 5 roads, RED builds 5 roads
    board.build_settlement(Color.BLUE, 33, initial_build_phase=True)
    for edge in [(33, 34), (34, 35), (35, 36), (36, 37), (37, 38)]:
        board.build_road(Color.BLUE, edge)
    board.build_settlement(Color.RED, 45, initial_build_phase=True)
    for edge in [(45, 46), (46, 48), (48, 49), (49, 50), (50, 51)]:
        board.build_road(Color.RED, edge)

    # WHITE cuts ORANGE at node 27 -> ORANGE drops to 3, BLUE and RED tie at 5
    board.build_settlement(Color.WHITE, 9, initial_build_phase=True)
    board.build_road(Color.WHITE, (9, 8))
    board.build_road(Color.WHITE, (8, 27))
    prev_color, new_color, _ = board.build_settlement(Color.WHITE, 27)

    assert prev_color == Color.ORANGE
    assert new_color is None
    assert board.road_color is None
    assert board.road_length == 5

    # BLUE builds a 6th road and breaks the tie to claim Longest Road
    prev_color, new_color, _ = board.build_road(Color.BLUE, (38, 39))
    assert prev_color is None
    assert new_color == Color.BLUE
    assert board.road_color == Color.BLUE
    assert board.road_length == 6


def test_plow_on_cycle_does_not_duplicate_connected_component():
    board = Board()
    board.build_settlement(Color.RED, 0, initial_build_phase=True)
    for edge in [(0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 0)]:
        board.build_road(Color.RED, edge)
    assert len(board.find_connected_components(Color.RED)) == 1

    board.build_settlement(Color.BLUE, 13, initial_build_phase=True)
    board.build_road(Color.BLUE, (13, 12))
    board.build_road(Color.BLUE, (12, 3))
    board.build_settlement(Color.BLUE, 3)

    assert len(board.find_connected_components(Color.RED)) == 1
    assert board.road_lengths[Color.RED] == 6
    assert board.road_color == Color.RED


def test_road_ending_at_enemy_settlement_counts_toward_longest_road():
    """Regression: a road built directly into an opponent's settlement still counts in Longest Road."""
    board = Board()
    # ORANGE has a settlement at node 30 (end of RED's future road)
    board.build_settlement(Color.ORANGE, 30, initial_build_phase=True)

    # RED builds a 6-road continuous chain whose 6th road terminates at ORANGE's settlement (node 30)
    board.build_settlement(Color.RED, 24, initial_build_phase=True)
    for edge in [(24, 25), (25, 26), (26, 27), (27, 28), (28, 29)]:
        board.build_road(Color.RED, edge)
    assert board.road_lengths[Color.RED] == 5
    assert board.road_color == Color.RED
    assert board.road_length == 5

    # 6th road ends at ORANGE's settlement (node 30) -> must count as 6!
    board.build_road(Color.RED, (29, 30))
    assert board.road_lengths[Color.RED] == 6
    assert board.road_color == Color.RED
    assert board.road_length == 6

    # BLUE builds 6 roads -> tie at 6 must NOT steal Longest Road from RED!
    board.build_settlement(Color.BLUE, 45, initial_build_phase=True)
    for edge in [(45, 46), (46, 48), (48, 49), (49, 50), (50, 51), (51, 52)]:
        board.build_road(Color.BLUE, edge)
    assert board.road_lengths[Color.BLUE] == 6
    assert board.road_color == Color.RED
    assert board.road_length == 6


def test_road_between_two_enemy_settlements_counts_all_edges():
    """A continuous road touching enemy settlements on BOTH ends counts every road segment without crossing them."""
    board = Board()
    # Enemy settlements at both ends: node 24 (ORANGE) and node 29 (BLUE)
    board.build_settlement(Color.ORANGE, 24, initial_build_phase=True)
    board.build_settlement(Color.BLUE, 29, initial_build_phase=True)

    # RED starts in the middle at node 26 and builds to BOTH enemy settlements:
    # 24 - 25 - 26 - 27 - 28 - 29 = 5 roads total
    board.build_settlement(Color.RED, 26, initial_build_phase=True)
    board.build_road(Color.RED, (26, 25))
    board.build_road(Color.RED, (25, 24))
    board.build_road(Color.RED, (26, 27))
    board.build_road(Color.RED, (27, 28))
    board.build_road(Color.RED, (28, 29))

    assert board.road_lengths[Color.RED] == 5
    assert board.road_color == Color.RED
    assert board.road_length == 5


def test_enemy_settlement_built_at_road_endpoint_preserves_road_length():
    """When an opponent settles on the tip of your 5-road path, your 5th road still counts."""
    board = Board()
    board.build_settlement(Color.RED, 24, initial_build_phase=True)
    for edge in [(24, 25), (25, 26), (26, 27), (27, 28), (28, 29)]:
        board.build_road(Color.RED, edge)
    assert board.road_lengths[Color.RED] == 5
    assert board.road_color == Color.RED

    # BLUE reaches node 29 (tip of RED's road) and builds a settlement there
    board.build_settlement(Color.BLUE, 11, initial_build_phase=True)
    board.build_road(Color.BLUE, (11, 10))
    board.build_road(Color.BLUE, (10, 29))
    board.build_settlement(Color.BLUE, 29)

    # RED's road was blocked at the tip, NOT shortened; still 5 roads!
    assert board.road_lengths[Color.RED] == 5
    assert board.road_color == Color.RED
    # And RED cannot build past node 29 (blocked by BLUE's settlement)
    assert (29, 30) not in board.buildable_edges(Color.RED)
    # Extending from the other end still counts all 6 roads including (28, 29)
    board.build_road(Color.RED, (24, 53))
    assert board.road_lengths[Color.RED] == 6


# TODO: Test super long road, cut at many places, to yield 5+ component graph
