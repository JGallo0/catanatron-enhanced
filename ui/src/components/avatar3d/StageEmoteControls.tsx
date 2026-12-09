import type { CSSProperties } from "react";
import cn from "classnames";
import {
  STAGE_EMOTES,
  STAGE_EMOTE_MAP,
  getStageEmotePhrase,
  getStageTargetReaction,
  type StageContextKind,
  type StageEmoteId,
} from "../../utils/stageEmotes";
import type { EmoteActorRole } from "./emoteAnimator";
import type { StageTargetOption } from "../../hooks/useSharedStageRealtime";
import "./StageEmoteControls.scss";

export function StageEmoteBubble({
  emoteId,
  nonce,
  language,
  context = "lobby",
  role = "sender",
  targetName = null,
  compact = false,
}: {
  emoteId: StageEmoteId;
  nonce: number;
  language: "pt" | "en";
  context?: StageContextKind;
  role?: EmoteActorRole;
  targetName?: string | null;
  compact?: boolean;
}) {
  const def = STAGE_EMOTE_MAP[emoteId];
  if (!def) return null;

  const isTarget = role === "target";
  const targetReaction = isTarget
    ? getStageTargetReaction(emoteId, language)
    : null;
  const emoji = targetReaction ? targetReaction.emoji : def.emoji;
  const text = targetReaction
    ? targetReaction.text
    : getStageEmotePhrase(emoteId, language, context, targetName);

  return (
    <div
      key={`${role}-${emoteId}-${nonce}`}
      className={cn("stage-emote-bubble", {
        "stage-emote-bubble--compact": compact,
        "stage-emote-bubble--target": isTarget,
      })}
      style={{ "--emote-accent": def.accentHex } as CSSProperties}
      data-testid={
        isTarget
          ? `stage-emote-reaction-${emoteId}`
          : `stage-emote-bubble-${emoteId}`
      }
      role="status"
      aria-live="polite"
    >
      <span className="stage-emote-bubble__emoji" aria-hidden="true">
        {emoji}
      </span>
      <span className="stage-emote-bubble__text">{text}</span>
    </div>
  );
}

export function StageEmoteBar({
  language,
  context = "lobby",
  connected,
  disabled = false,
  onCooldown = false,
  targets = [],
  selectedTargetColor = null,
  onSelectTarget,
  onTrigger,
  className,
}: {
  language: "pt" | "en";
  context?: StageContextKind;
  connected: boolean;
  disabled?: boolean;
  onCooldown?: boolean;
  targets?: StageTargetOption[];
  selectedTargetColor?: string | null;
  onSelectTarget?: (color: string | null) => void;
  onTrigger: (
    emoteId: StageEmoteId,
    target?: { color: string; name: string } | null
  ) => void;
  className?: string;
}) {
  const isPt = language === "pt";
  const activeTarget =
    targets.find((t) => t.color === selectedTargetColor) ?? null;

  return (
    <div
      className={cn(
        "stage-emote-bar",
        `stage-emote-bar--${context}`,
        { "stage-emote-bar--has-targets": targets.length > 0 },
        className
      )}
      data-testid={`stage-emote-bar-${context}`}
      role="toolbar"
      aria-label={isPt ? "Provocações do avatar" : "Avatar taunts"}
    >
      {targets.length > 0 && onSelectTarget && (
        <div
          className="stage-emote-bar__targets"
          role="group"
          aria-label={isPt ? "Alvo da animação" : "Emote target"}
        >
          <span className="stage-emote-bar__targets-label">
            🎯 {isPt ? "Para:" : "To:"}
          </span>
          <button
            type="button"
            className={cn("stage-emote-bar__target-chip", {
              "is-selected": !activeTarget,
            })}
            onClick={() => onSelectTarget(null)}
            data-testid="stage-target-all"
          >
            {isPt ? "Todos" : "Everyone"}
          </button>
          {targets.map((target) => {
            const selected = activeTarget?.color === target.color;
            return (
              <button
                key={target.color}
                type="button"
                className={cn("stage-emote-bar__target-chip", {
                  "is-selected": selected,
                })}
                style={{ "--target-color": target.colorHex } as CSSProperties}
                onClick={() => onSelectTarget(selected ? null : target.color)}
                data-testid={`stage-target-${target.color}`}
                title={
                  isPt
                    ? `Direcionar animação para ${target.name}`
                    : `Aim emote at ${target.name}`
                }
              >
                <span
                  className="stage-emote-bar__target-dot"
                  style={{ backgroundColor: target.colorHex }}
                  aria-hidden="true"
                />
                <span className="stage-emote-bar__target-name">
                  {target.name}
                </span>
                {target.isBot && (
                  <span
                    className="stage-emote-bar__target-bot"
                    aria-hidden="true"
                  >
                    🤖
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="stage-emote-bar__main-row">
        <div className="stage-emote-bar__meta">
          <span
            className={cn("stage-emote-bar__live-pill", {
              "stage-emote-bar__live-pill--online": connected,
            })}
            data-testid="stage-realtime-status"
            title={
              connected
                ? isPt
                  ? "Palco sincronizado ao vivo — todos veem suas provocações e giros"
                  : "Live synced stage — everyone sees your taunts and turns"
                : isPt
                  ? "Modo local — suas animações aparecem na sua tela"
                  : "Local mode — animations play on your screen"
            }
          >
            <span className="stage-emote-bar__live-dot" aria-hidden="true" />
            {connected
              ? isPt
                ? "Ao vivo"
                : "Live"
              : isPt
                ? "Reações"
                : "Emotes"}
          </span>
        </div>

        <div className="stage-emote-bar__buttons">
          {STAGE_EMOTES.map((emote) => {
            const label = isPt ? emote.labelPt : emote.labelEn;
            const phrase = getStageEmotePhrase(
              emote.id,
              language,
              context,
              activeTarget?.name ?? null
            );
            return (
              <button
                key={emote.id}
                type="button"
                className="stage-emote-bar__btn"
                style={{ "--emote-accent": emote.accentHex } as CSSProperties}
                disabled={disabled || onCooldown}
                onClick={() =>
                  onTrigger(
                    emote.id,
                    activeTarget
                      ? { color: activeTarget.color, name: activeTarget.name }
                      : null
                  )
                }
                title={`${emote.emoji} ${phrase}`}
                data-testid={`stage-emote-btn-${emote.id}`}
              >
                <span className="stage-emote-bar__btn-emoji" aria-hidden="true">
                  {emote.emoji}
                </span>
                <span className="stage-emote-bar__btn-label">{label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
