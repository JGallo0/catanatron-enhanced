import { sanitizeAvatarConfig } from "./avatarCatalog";
import { resolveSeatAvatarProps as resolveSharedSeatAvatarProps } from "./botCatalog";
import type { AvatarConfig } from "../utils/api.types";

export const OFFICIAL_BOT_NAMES = [
  "Creitu",
  "Felire",
  "Guire",
  "Jaó",
  "Angeleri",
  "Alefs Man",
  "Cassão",
  "Trança",
] as const;

export type OfficialBotName = (typeof OFFICIAL_BOT_NAMES)[number];

export const BOT_AVATAR_PROFILES: Record<OfficialBotName, AvatarConfig> = {
  Creitu: {
    skin: "warm",
    eyes: "sharp",
    hair: "short",
    hairColor: "navy",
    beard: "goatee",
    hat: "captain",
    outfit: "captain",
    outfitColor: "crimson",
    colors: { outfitPrimary: "#dc2626" },
    background: "ocean",
    frame: "bronze",
  },
  Felire: {
    skin: "fair",
    eyes: "cheerful",
    hair: "wavy",
    hairColor: "red",
    beard: "none",
    hat: "explorer",
    outfit: "settler",
    outfitColor: "emerald",
    colors: { outfitPrimary: "#4ade80" },
    background: "forest",
    frame: "bronze",
  },
  Guire: {
    skin: "tan",
    eyes: "wise",
    hair: "curly",
    hairColor: "brown",
    beard: "mustache",
    hat: "bandana",
    outfit: "merchant",
    outfitColor: "amber",
    background: "sunset",
    frame: "bronze",
  },
  Jaó: {
    skin: "brown",
    eyes: "sharp",
    hair: "short",
    hairColor: "silver",
    beard: "full",
    hat: "helm",
    outfit: "armor",
    outfitColor: "slate",
    background: "mountain",
    frame: "silver",
  },
  Angeleri: {
    skin: "porcelain",
    eyes: "calm",
    hair: "braids",
    hairColor: "blonde",
    beard: "none",
    hat: "none",
    outfit: "merchant",
    outfitColor: "crimson",
    background: "gold",
    frame: "silver",
  },
  "Alefs Man": {
    skin: "warm",
    eyes: "cheerful",
    hair: "curly",
    hairColor: "black",
    beard: "goatee",
    hat: "bandana",
    outfit: "settler",
    outfitColor: "royal",
    background: "sunset",
    frame: "bronze",
  },
  Cassão: {
    skin: "fair",
    eyes: "wise",
    hair: "short",
    hairColor: "brown",
    beard: "full",
    hat: "captain",
    outfit: "armor",
    outfitColor: "emerald",
    background: "forest",
    frame: "silver",
  },
  Trança: {
    skin: "tan",
    eyes: "calm",
    hair: "braids",
    hairColor: "black",
    beard: "mustache",
    hat: "explorer",
    outfit: "merchant",
    outfitColor: "amber",
    background: "ocean",
    frame: "bronze",
  },
};

export function normalizeLegacyBotName(name?: string | null): string {
  const clean = (name ?? "").trim();
  if (clean === "Guiri") return "Guire";
  return clean;
}

export function isOfficialBotName(name?: string | null): name is OfficialBotName {
  if (!name) return false;
  return (OFFICIAL_BOT_NAMES as readonly string[]).includes(name);
}

export function pickBotNameDeterministic(
  seatIndex: number,
  exclude?: Iterable<string | null | undefined>
): OfficialBotName {
  const used = new Set<string>();
  if (exclude) {
    for (const item of exclude) {
      if (typeof item === "string" && item) used.add(item);
    }
  }
  const len = OFFICIAL_BOT_NAMES.length;
  for (let offset = 0; offset < len; offset++) {
    const candidate = OFFICIAL_BOT_NAMES[(Math.max(0, seatIndex) + offset) % len];
    if (!used.has(candidate)) {
      return candidate;
    }
  }
  return OFFICIAL_BOT_NAMES[Math.max(0, seatIndex) % len];
}

export function resolveSeatAvatarProps(options: Parameters<typeof resolveSharedSeatAvatarProps>[0]) {
  if (options.isTakenOver || (!options.isBot && options.seatAvatar?.seat_kind !== "BOT")) {
    return resolveSharedSeatAvatarProps(options);
  }
  const name = normalizeLegacyBotName(options.seatName);
  const botName = isOfficialBotName(name) ? name : pickBotNameDeterministic(options.seatIndex);
  const avatar = sanitizeAvatarConfig(options.seatAvatar?.avatar_config);
  return {
    config: Object.keys(avatar).length > 0 ? avatar : BOT_AVATAR_PROFILES[botName],
    username: botName,
    isCustomUserOrGuest: false,
  };
}
