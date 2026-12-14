export type Card = ResourceCard | DevelopmentCard | VictoryPointCard;
export type DevelopmentCard =
  | "KNIGHT"
  | "MONOPOLY"
  | "YEAR_OF_PLENTY"
  | "ROAD_BUILDING";

export type Color = "RED" | "BLUE" | "ORANGE" | "WHITE";
export type TileCoordinate = [number, number, number];

export type TradeOfferTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];
export type ActiveTradeTuple = [...TradeOfferTuple, number];
export type ConfirmTradeTuple = [...TradeOfferTuple, Color];

export type GameActionRecord =
  | [RollGameAction, [number, number]]
  | [DiscardGameAction, ResourceCard]
  | [MoveRobberAction, ResourceCard | null]
  | [BuyDevelopmentCardAction, DevelopmentCard]
  | [BuildSettlementAction, null]
  | [BuildCityAction, null]
  | [BuildRoadAction, null]
  | [PlayKnightCardAction, null]
  | [PlayRoadBuildingAction, null]
  | [PlayMonopolyAction, null]
  | [PlayYearOfPlentyAction, null]
  | [MaritimeTradeAction, null]
  | [OfferTradeAction, null]
  | [AcceptTradeAction, null]
  | [RejectTradeAction, null]
  | [ConfirmTradeAction, null]
  | [CancelTradeAction, null]
  | [EndTurnAction, null];

export type RollGameAction = [Color, "ROLL", null];
export type DiscardGameAction = [Color, "DISCARD_RESOURCE", ResourceCard];
export type BuyDevelopmentCardAction = [Color, "BUY_DEVELOPMENT_CARD", null];
export type BuildSettlementAction = [Color, "BUILD_SETTLEMENT", number];
export type BuildCityAction = [Color, "BUILD_CITY", number];
export type BuildRoadAction = [Color, "BUILD_ROAD", [number, number]];
export type PlayKnightCardAction = [Color, "PLAY_KNIGHT_CARD", null];
export type PlayRoadBuildingAction = [Color, "PLAY_ROAD_BUILDING", null];
export type PlayMonopolyAction = [Color, "PLAY_MONOPOLY", ResourceCard];
export type PlayYearOfPlentyAction = [
  Color,
  "PLAY_YEAR_OF_PLENTY",
  [ResourceCard] | [ResourceCard, ResourceCard],
];
export type MoveRobberAction = [
  Color,
  "MOVE_ROBBER",
  [TileCoordinate, string?],
];
export type MaritimeTradeAction = [
  Color,
  "MARITIME_TRADE",
  (ResourceCard | null)[],
];
export type OfferTradeAction = [Color, "OFFER_TRADE", TradeOfferTuple];
export type AcceptTradeAction = [
  Color,
  "ACCEPT_TRADE",
  ActiveTradeTuple | TradeOfferTuple | number[],
];
export type RejectTradeAction = [
  Color,
  "REJECT_TRADE",
  ActiveTradeTuple | TradeOfferTuple | number[],
];
export type ConfirmTradeAction = [
  Color,
  "CONFIRM_TRADE",
  ConfirmTradeTuple | [...number[], Color],
];
export type CancelTradeAction = [Color, "CANCEL_TRADE", null];
export type EndTurnAction = [Color, "END_TURN", null];

export type GameAction =
  | RollGameAction
  | DiscardGameAction
  | BuyDevelopmentCardAction
  | BuildSettlementAction
  | BuildCityAction
  | BuildRoadAction
  | PlayKnightCardAction
  | PlayRoadBuildingAction
  | PlayMonopolyAction
  | PlayYearOfPlentyAction
  | MoveRobberAction
  | MaritimeTradeAction
  | OfferTradeAction
  | AcceptTradeAction
  | RejectTradeAction
  | ConfirmTradeAction
  | CancelTradeAction
  | EndTurnAction;

export type PlayerState = any;
export type VictoryPointCard = "VICTORY_POINT";
export type ResourceCard = "WOOD" | "BRICK" | "SHEEP" | "WHEAT" | "ORE";
export type Building = "SETTLEMENT" | "CITY";

type ResourceTile = {
  id: number;
  type: "RESOURCE_TILE";
  resource: ResourceCard;
  number: number;
};

type DesertTile = {
  id: number;
  type: "DESERT";
};

type WaterTile = {
  type: "WATER";
};

type PortTile = {
  id: number;
  type: "PORT";
  direction: Direction;
  resource: ResourceCard | null;
};

export type Tile = ResourceTile | DesertTile | WaterTile | PortTile;

export type PlacedTile = {
  coordinate: TileCoordinate;
  tile: Tile;
};

export type GameNode = {
  id: number;
  tile_coordinate: TileCoordinate;
  direction: Direction;
  building: Building | null;
  color: Color | null;
};

export type GameEdge = {
  id: [number, number];
  color: Color | null;
  direction: Direction;
  tile_coordinate: TileCoordinate;
};

export type AvatarSkin = "porcelain" | "fair" | "warm" | "tan" | "brown" | "deep";
export type AvatarEyes = "calm" | "cheerful" | "sharp" | "wise";
export type AvatarHair = "none" | "short" | "wavy" | "bun" | "braids" | "curly" | "long";
export type AvatarHairColor = "brown" | "black" | "blonde" | "red" | "silver" | "navy";
export type AvatarBeard = "none" | "goatee" | "full" | "mustache";
export type AvatarHat = "none" | "captain" | "explorer" | "bandana" | "helm" | "crown_gold";
export type AvatarOutfit = "settler" | "captain" | "armor" | "merchant";
export type AvatarOutfitColor = "crimson" | "royal" | "emerald" | "amber" | "slate";
export type AvatarBackground = "ocean" | "sunset" | "forest" | "mountain" | "gold" | "crimson" | "plain";
export type AvatarFrame = "wood" | "bronze" | "silver" | "gold" | "imperial";

export type AvatarColors = {
  mouth?: string;
  background?: string;
  skin: string;
  hair: string;
  eyes: string;
  outfitPrimary: string;
  outfitSecondary: string;
  outfitTrim: string;
  mount: string;
  backpack?: string;
};

export type AvatarBodyType = "athletic" | "sturdy" | "slender";
export type AvatarHeadShape = "oval" | "square" | "heart" | "chiseled";
export type AvatarEyeStyle = "noble" | "fierce" | "wise" | "cheerful" | "calm" | "sharp";
export type AvatarBrowStyle = "arched" | "thick" | "calm" | "scarred";
export type AvatarNoseStyle = "straight" | "aquiline" | "broad" | "button";
export type AvatarMouthStyle = "confident" | "smile" | "serious" | "smirk";

export type AvatarItemTier = "free" | "earnable" | "vip";
export type AvatarItemRarity = "common" | "rare" | "epic" | "legendary";

export type AvatarItemSlot =
  | "bodyType"
  | "headShape"
  | "eyeStyle"
  | "browStyle"
  | "noseStyle"
  | "mouthStyle"
  | "hair"
  | "beard"
  | "outfit"
  | "legsBoots"
  | "cape"
  | "hat"
  | "handProp"
  | "backProp"
  | "pet"
  | "mount"
  | "pedestal"
  | "aura"
  | "background"
  | "frame";

export type AvatarCatalogEntry = {
  slot: AvatarItemSlot;
  id: string;
  label: string;
  labelEn: string;
  tier: AvatarItemTier;
  rarity: AvatarItemRarity;
  requiredWins: number;
  sku?: string | null;
  priceBrlCents?: number | null;
  modelPath?: string | null;
  swatch?: string;
  secondarySwatch?: string;
  subtitle?: string;
  subtitleEn?: string;
};

export type LockedAvatarItem = {
  slot: AvatarItemSlot;
  id: string;
  tier: AvatarItemTier;
  required_wins: number;
  sku?: string | null;
};

export type AvatarConfigV2 = {
  version: 2;
  bodyType: AvatarBodyType;
  headShape: AvatarHeadShape;
  eyeStyle: AvatarEyeStyle;
  browStyle: AvatarBrowStyle;
  noseStyle: AvatarNoseStyle;
  mouthStyle: AvatarMouthStyle;
  hair: string;
  beard: string;
  outfit: string;
  legsBoots: string;
  cape: string;
  hat: string;
  handProp: string;
  backProp: string;
  pet: string;
  mount: string;
  pedestal: string;
  aura: string;
  background: AvatarBackground;
  frame: string;
  colors: AvatarColors;
  portraitSnapshot?: string;
  skin?: AvatarSkin;
  eyes?: AvatarEyes;
  hairColor?: AvatarHairColor;
  outfitColor?: AvatarOutfitColor;
};

export type AvatarConfigV1 = {
  skin: AvatarSkin;
  eyes: AvatarEyes;
  hair: AvatarHair;
  hairColor: AvatarHairColor;
  beard: AvatarBeard;
  hat: AvatarHat;
  outfit: AvatarOutfit;
  outfitColor: AvatarOutfitColor;
  background: AvatarBackground;
  frame: AvatarFrame;
};

export type AvatarConfig = {
  skin: AvatarSkin;
  eyes: AvatarEyes;
  hair: string;
  hairColor: AvatarHairColor;
  beard: string;
  hat: string;
  outfit: string;
  outfitColor: AvatarOutfitColor;
  background: AvatarBackground;
  frame: string;
} & Partial<
  Omit<
    AvatarConfigV2,
    | "skin"
    | "eyes"
    | "hair"
    | "hairColor"
    | "beard"
    | "hat"
    | "outfit"
    | "outfitColor"
    | "background"
    | "frame"
    | "colors"
  >
> & {
  colors?: Partial<AvatarColors>;
};

export type SeatAvatarMeta = {
  seat_kind: "USER" | "GUEST" | "BOT";
  username: string | null;
  avatar_config?: Partial<AvatarConfig> | null;
};

export type RoomSeat = {
  color: Color;
  player_key: string;
  player_name: string;
  is_bot: boolean;
  claimed: boolean;
  is_me: boolean;
  seat_kind?: "USER" | "GUEST" | "BOT";
  username?: string | null;
  avatar_config?: Partial<AvatarConfig> | null;
  resume_present?: boolean;
  victory_points?: number;
};

export type RoomSavedInfo = {
  saved_at?: number | null;
  saved_by_name?: string | null;
  saved_by_color?: Color | null;
  num_turns?: number;
  vps_by_color?: Partial<Record<Color, number>>;
};

export type BotDifficulty = "easy" | "medium" | "hard";
export type BotSpeed = "slow" | "normal" | "fast" | "turbo";
export type DiceMode = "random" | "balanced";

export type LeagueMember = {
  username: string;
  display_name: string;
  role: "OWNER" | "MEMBER";
  avatar_config?: Partial<AvatarConfig> | null;
  joined_at?: number;
};

export type LeagueSummary = {
  id: string;
  name: string;
  invite_code: string;
  created_by: string | null;
  created_at: number;
  member_count: number;
  max_members: number;
  can_play: boolean;
  is_owner: boolean;
  matches_count: number;
  members: LeagueMember[];
};

export type RoomLeagueMemberStatus = {
  username: string;
  display_name: string;
  avatar_config?: Partial<AvatarConfig> | null;
  seated: boolean;
};

export type RoomLeagueInfo = {
  id: string;
  name: string;
  invite_code: string;
  member_count: number;
  seated_count: number;
  members: RoomLeagueMemberStatus[];
  missing_members: string[];
  outsiders: string[];
  has_guest_or_open: boolean;
  all_members_seated: boolean;
};

export type Edition = "ilha" | "republica";

export type RoomState = {
  edition?: Edition;
  room_code: string;
  status: "WAITING" | "IN_PROGRESS" | "PAUSED";
  game_id: string | null;
  is_host: boolean;
  my_color: Color | null;
  all_humans_present?: boolean;
  saved_info?: RoomSavedInfo;
  league_info?: RoomLeagueInfo | null;
  config: {
    map_template: "BASE" | "MINI" | "TOURNAMENT";
    vps_to_win: number;
    discard_limit: number;
    friendly_robber: boolean;
    bot_difficulty?: BotDifficulty;
    bot_speed?: BotSpeed;
    dice_mode?: DiceMode;
    league_id?: string | null;
    league_name?: string | null;
    is_friendly?: boolean;
    created_at?: number;
  };
  seats: RoomSeat[];
};

export type SeatTakeoverInfo = {
  taken_over: boolean;
  reason: "ABANDONED" | "DISCONNECTED" | string | null;
  original_username?: string | null;
  original_display_name?: string | null;
};

export type GameState = {
  edition?: Edition;
  tiles: PlacedTile[];
  adjacent_tiles: Record<string, Tile[]>;
  bot_colors: Color[];
  colors: Color[];
  current_color: Color;
  winning_color: Color | null;
  current_prompt: string;
  player_state: Record<string, PlayerState>;
  action_records: GameActionRecord[];
  robber_coordinate: TileCoordinate;
  current_discard_count: number;
  nodes: Record<string, GameNode>;
  edges: GameEdge[];
  current_playable_actions: GameAction[];
  is_initial_build_phase: boolean;
  is_road_building?: boolean;
  free_roads_available?: number;
  road_building_edges?: [number, number][];
  is_resolving_trade?: boolean;
  trade_auto_decline_colors?: Color[];
  current_trade?: number[];
  acceptees?: boolean[];
  longest_roads_by_player: Partial<Record<Color, number>>;
  edgeActions?: GameAction[];
  nodeActions?: GameAction[];
  state_index: number;
  seat_names?: Partial<Record<Color, string>>;
  seat_avatars?: Partial<Record<Color, SeatAvatarMeta>>;
  room_code?: string;
  bot_speed?: BotSpeed;
  taken_over_colors?: Color[];
  seat_takeover?: Partial<Record<Color, SeatTakeoverInfo>>;
  is_paused?: boolean;
  paused_by?: string | null;
  paused_at?: number | null;

  // Also present, from the state document itself.
  schema_version: number;
  game: {
    id: string;
    vps_to_win: number;
    discard_limit: number;
    friendly_robber: boolean;
    dice_mode?: DiceMode;
  };
  dice_deck_remaining?: number;
  num_turns: number;
  current_player_index: number;
  current_turn_index: number;
  resource_freqdeck: number[];
  development_listdeck: Record<string, number>;
};

const DIRECTIONS = [
  "NORTH",
  "NORTHEAST",
  "SOUTHEAST",
  "SOUTH",
  "SOUTHWEST",
  "NORTHWEST",
  "EAST",
  "WEST",
] as const;

export type Direction = (typeof DIRECTIONS)[number];

export type AccountStats = {
  wins: number;
  losses: number;
  games_played: number;
  win_rate: number;
};

export type SeasonInfo = {
  id: string;
  label_pt: string;
  label_en: string;
  start_ts: number | null;
  end_ts: number | null;
  is_active: boolean;
  is_all_time: boolean;
};

export type LeaderboardEntry = {
  rank: number;
  id?: string;
  username: string | null;
  display_name: string;
  is_bot?: boolean;
  avatar_config?: Partial<AvatarConfig>;
  wins: number;
  losses: number;
  games_played: number;
  win_rate: number;
  total_vp?: number;
  avg_vp?: number;
  longest_road_titles?: number;
  largest_army_titles?: number;
  total_awards?: number;
};

export type LeaderboardBundle = {
  archive_cutoff?: number;
  season: string;
  active_season: string;
  seasons: SeasonInfo[];
  league_id?: string | null;
  league?: LeagueSummary | null;
  leaderboard: LeaderboardEntry[];
  wins_humans: LeaderboardEntry[];
  wins_all: LeaderboardEntry[];
  points: LeaderboardEntry[];
  awards: LeaderboardEntry[];
};

export type MatchParticipant = {
  color: Color;
  seat_kind: "USER" | "GUEST" | "BOT";
  username: string | null;
  player_key: string;
  display_name: string;
  victory_points: number;
  is_winner: boolean;
  has_longest_road?: boolean;
  has_largest_army?: boolean;
};

export type MatchRecord = {
  edition?: Edition;
  game_id: string;
  room_code?: string | null;
  league_id?: string | null;
  league_name?: string | null;
  is_ranked?: boolean;
  mode: "SOLO" | "MULTIPLAYER";
  map_template: string;
  vps_to_win: number;
  num_turns: number;
  winning_color: Color;
  winner_name: string;
  winner_username: string | null;
  winner_is_bot: boolean;
  finished_at: number;
  participants: MatchParticipant[];
};

export type GameMessageKind = "CHAT" | "TAUNT";

export type GameMessage = {
  id: number;
  game_id: string;
  color: Color;
  sender_name: string;
  kind: GameMessageKind;
  body: string;
  created_at: number;
};

