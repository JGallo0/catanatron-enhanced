import { getEffectsVolume } from "./gameAudio";

export type StageEmoteId =
  | "wave"
  | "laugh"
  | "challenge"
  | "clap"
  | "celebrate"
  | "boo";

export type StageContextKind = "lobby" | "victory";

export type StageEmoteDefinition = {
  id: StageEmoteId;
  emoji: string;
  labelPt: string;
  labelEn: string;
  phrasePt: string;
  phraseEn: string;
  victoryPhrasePt?: string;
  victoryPhraseEn?: string;
  targetedPhrasePt: (target: string) => string;
  targetedPhraseEn: (target: string) => string;
  targetedVictoryPhrasePt?: (target: string) => string;
  targetedVictoryPhraseEn?: (target: string) => string;
  targetReactionEmoji: string;
  targetReactionPt: string;
  targetReactionEn: string;
  accentHex: string;
  particleHex: string;
  durationMs: number;
};

export const STAGE_EMOTES: readonly StageEmoteDefinition[] = [
  {
    id: "wave",
    emoji: "👋",
    labelPt: "Saudar",
    labelEn: "Wave",
    phrasePt: "Saudações, ilha!",
    phraseEn: "Greetings, island!",
    victoryPhrasePt: "Bom jogo a todos!",
    victoryPhraseEn: "GG everyone!",
    targetedPhrasePt: (t) => `E aí, ${t}!`,
    targetedPhraseEn: (t) => `Hey there, ${t}!`,
    targetedVictoryPhrasePt: (t) => `Bom jogo, ${t}!`,
    targetedVictoryPhraseEn: (t) => `Good game, ${t}!`,
    targetReactionEmoji: "👋",
    targetReactionPt: "Salve!",
    targetReactionEn: "Hey!",
    accentHex: "#38bdf8",
    particleHex: "#7dd3fc",
    durationMs: 2400,
  },
  {
    id: "laugh",
    emoji: "😂",
    labelPt: "Deboche",
    labelEn: "Taunt",
    phrasePt: "Haha! Quero ver!",
    phraseEn: "Haha! Bring it on!",
    victoryPhrasePt: "Fácil demais! 😂",
    victoryPhraseEn: "Too easy! 😂",
    targetedPhrasePt: (t) => `Haha, prepara, ${t}!`,
    targetedPhraseEn: (t) => `Haha, watch out ${t}!`,
    targetedVictoryPhrasePt: (t) => `Fácil demais, ${t}! 😂`,
    targetedVictoryPhraseEn: (t) => `Too easy, ${t}! 😂`,
    targetReactionEmoji: "😤",
    targetReactionPt: "Quero ver na mesa!",
    targetReactionEn: "We'll see!",
    accentHex: "#facc15",
    particleHex: "#fde047",
    durationMs: 2500,
  },
  {
    id: "challenge",
    emoji: "⚔️",
    labelPt: "Desafiar",
    labelEn: "Challenge",
    phrasePt: "Essa ilha é minha!",
    phraseEn: "This island is mine!",
    victoryPhrasePt: "Quero revanche já!",
    victoryPhraseEn: "Rematch right now!",
    targetedPhrasePt: (t) => `Duelo marcado, ${t}!`,
    targetedPhraseEn: (t) => `You're on, ${t}!`,
    targetedVictoryPhrasePt: (t) => `Revanche já, ${t}!`,
    targetedVictoryPhraseEn: (t) => `Rematch now, ${t}!`,
    targetReactionEmoji: "⚡",
    targetReactionPt: "Aceito o desafio!",
    targetReactionEn: "Challenge accepted!",
    accentHex: "#f97316",
    particleHex: "#fb923c",
    durationMs: 2500,
  },
  {
    id: "clap",
    emoji: "👏",
    labelPt: "Palmas",
    labelEn: "Clap",
    phrasePt: "Bravo... 👏",
    phraseEn: "Bravo... 👏",
    victoryPhrasePt: "Palmas pro campeão... 👏",
    victoryPhraseEn: "Claps for the champ... 👏",
    targetedPhrasePt: (t) => `Bravo, ${t}... 👏`,
    targetedPhraseEn: (t) => `Bravo, ${t}... 👏`,
    targetedVictoryPhrasePt: (t) => `Parabéns, ${t}... 👏`,
    targetedVictoryPhraseEn: (t) => `Congrats, ${t}... 👏`,
    targetReactionEmoji: "🙇",
    targetReactionPt: "Obrigado!",
    targetReactionEn: "Thank you!",
    accentHex: "#a78bfa",
    particleHex: "#c4b5fd",
    durationMs: 2400,
  },
  {
    id: "celebrate",
    emoji: "👑",
    labelPt: "Festejar",
    labelEn: "Celebrate",
    phrasePt: "O trono me espera!",
    phraseEn: "The throne awaits!",
    victoryPhrasePt: "Rei da Ilha! 👑",
    victoryPhraseEn: "Ruler of the Isle! 👑",
    targetedPhrasePt: (t) => `Aprende aí, ${t}! 👑`,
    targetedPhraseEn: (t) => `Take notes, ${t}! 👑`,
    targetedVictoryPhrasePt: (t) => `Respeita o trono, ${t}! 👑`,
    targetedVictoryPhraseEn: (t) => `Bow to the crown, ${t}! 👑`,
    targetReactionEmoji: "✨",
    targetReactionPt: "Que cena!",
    targetReactionEn: "What a show!",
    accentHex: "#fbbf24",
    particleHex: "#fcd34d",
    durationMs: 2800,
  },
  {
    id: "boo",
    emoji: "🍅",
    labelPt: "Vaia",
    labelEn: "Boo",
    phrasePt: "Ladrão!! 🍅",
    phraseEn: "Robber!! 🍅",
    victoryPhrasePt: "Foi na sorte!! 🍅",
    victoryPhraseEn: "Pure luck!! 🍅",
    targetedPhrasePt: (t) => `Toma essa, ${t}!! 🍅`,
    targetedPhraseEn: (t) => `Take that, ${t}!! 🍅`,
    targetedVictoryPhrasePt: (t) => `Foi na sorte, ${t}!! 🍅`,
    targetedVictoryPhraseEn: (t) => `Pure luck, ${t}!! 🍅`,
    targetReactionEmoji: "💥",
    targetReactionPt: "Ei! Tomate não!!",
    targetReactionEn: "Hey! Not tomatoes!!",
    accentHex: "#ef4444",
    particleHex: "#f87171",
    durationMs: 2500,
  },
] as const;

export const STAGE_EMOTE_MAP: Record<StageEmoteId, StageEmoteDefinition> =
  STAGE_EMOTES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<StageEmoteId, StageEmoteDefinition>
  );

export function isValidStageEmoteId(value: unknown): value is StageEmoteId {
  return typeof value === "string" && value in STAGE_EMOTE_MAP;
}

export function getStageEmotePhrase(
  emoteId: StageEmoteId,
  language: "pt" | "en",
  context: StageContextKind = "lobby",
  targetName?: string | null
): string {
  const def = STAGE_EMOTE_MAP[emoteId];
  const cleanTarget = targetName?.trim();
  if (cleanTarget) {
    if (context === "victory") {
      return language === "pt"
        ? (def.targetedVictoryPhrasePt ?? def.targetedPhrasePt)(cleanTarget)
        : (def.targetedVictoryPhraseEn ?? def.targetedPhraseEn)(cleanTarget);
    }
    return language === "pt"
      ? def.targetedPhrasePt(cleanTarget)
      : def.targetedPhraseEn(cleanTarget);
  }
  if (context === "victory") {
    return language === "pt"
      ? def.victoryPhrasePt ?? def.phrasePt
      : def.victoryPhraseEn ?? def.phraseEn;
  }
  return language === "pt" ? def.phrasePt : def.phraseEn;
}

export function getStageTargetReaction(
  emoteId: StageEmoteId,
  language: "pt" | "en"
): { emoji: string; text: string } {
  const def = STAGE_EMOTE_MAP[emoteId];
  return {
    emoji: def.targetReactionEmoji,
    text: language === "pt" ? def.targetReactionPt : def.targetReactionEn,
  };
}

let emoteAudioCtx: AudioContext | null = null;

function getEmoteAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (getEffectsVolume() <= 0) return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  try {
    if (!emoteAudioCtx) {
      emoteAudioCtx = new Ctx();
    }
    if (emoteAudioCtx.state === "suspended") {
      emoteAudioCtx.resume().catch(() => {});
    }
    return emoteAudioCtx;
  } catch {
    return null;
  }
}

type ToneStep = {
  freq: number;
  endFreq?: number;
  delay: number;
  dur: number;
  type?: OscillatorType;
  gain?: number;
};

const EMOTE_MELODIES: Record<StageEmoteId, ToneStep[]> = {
  wave: [
    { freq: 440, delay: 0, dur: 0.11, type: "sine", gain: 0.16 },
    { freq: 587.33, delay: 0.1, dur: 0.15, type: "sine", gain: 0.18 },
  ],
  laugh: [
    { freq: 520, endFreq: 660, delay: 0, dur: 0.09, type: "triangle", gain: 0.16 },
    { freq: 490, endFreq: 630, delay: 0.12, dur: 0.09, type: "triangle", gain: 0.16 },
    { freq: 460, endFreq: 600, delay: 0.24, dur: 0.11, type: "triangle", gain: 0.17 },
  ],
  challenge: [
    { freq: 293.66, delay: 0, dur: 0.11, type: "sawtooth", gain: 0.11 },
    { freq: 440, delay: 0.1, dur: 0.12, type: "sawtooth", gain: 0.12 },
    { freq: 587.33, delay: 0.2, dur: 0.22, type: "triangle", gain: 0.18 },
  ],
  clap: [
    { freq: 920, endFreq: 260, delay: 0, dur: 0.055, type: "square", gain: 0.09 },
    { freq: 940, endFreq: 280, delay: 0.15, dur: 0.055, type: "square", gain: 0.09 },
    { freq: 960, endFreq: 290, delay: 0.3, dur: 0.06, type: "square", gain: 0.1 },
  ],
  celebrate: [
    { freq: 523.25, delay: 0, dur: 0.1, type: "triangle", gain: 0.16 },
    { freq: 659.25, delay: 0.09, dur: 0.1, type: "triangle", gain: 0.16 },
    { freq: 783.99, delay: 0.18, dur: 0.11, type: "triangle", gain: 0.17 },
    { freq: 1046.5, delay: 0.28, dur: 0.24, type: "sine", gain: 0.19 },
  ],
  boo: [
    { freq: 311.13, endFreq: 261.63, delay: 0, dur: 0.18, type: "sawtooth", gain: 0.11 },
    { freq: 246.94, endFreq: 185.0, delay: 0.17, dur: 0.26, type: "sawtooth", gain: 0.12 },
  ],
};

export function playStageEmoteSound(emoteId: StageEmoteId): void {
  const ctx = getEmoteAudioContext();
  if (!ctx) return;
  const volScale = Math.max(0, Math.min(1, getEffectsVolume() / 100));
  if (volScale <= 0) return;

  const now = ctx.currentTime;
  const steps = EMOTE_MELODIES[emoteId] ?? EMOTE_MELODIES.wave;
  for (const step of steps) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = step.type ?? "sine";
      const t0 = now + step.delay;
      const t1 = t0 + step.dur;
      osc.frequency.setValueAtTime(step.freq, t0);
      if (step.endFreq) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(40, step.endFreq),
          t1
        );
      }
      const peak = (step.gain ?? 0.14) * volScale;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, peak), t0 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t1 + 0.01);
    } catch {
      /* ignore Web Audio quirks in headless environments */
    }
  }
}
