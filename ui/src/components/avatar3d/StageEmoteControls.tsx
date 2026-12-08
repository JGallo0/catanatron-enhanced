import type { CSSProperties } from "react";
import cn from "classnames";
import {
  STAGE_EMOTES,
  STAGE_EMOTE_MAP,
  getStageEmotePhrase,
  type StageContextKind,
  type StageEmoteId,
} from "../../utils/stageEmotes";
import "./StageEmoteControls.scss";

export function StageEmoteBubble({
  emoteId,
  nonce,
  language,
  context = "lobby",
  compact = false,
}: {
  emoteId: StageEmoteId;
  nonce: number;
  language: "pt" | "en";
  context?: StageContextKind;
  compact?: boolean;
}) {
  const def = STAGE_EMOTE_MAP[emoteId];
  if (!def) return null;
  const phrase = getStageEmotePhrase(emoteId, language, context);

  return (
    <div
      key={`${emoteId}-${nonce}`}
      className={cn("stage-emote-bubble", {
        "stage-emote-bubble--compact": compact,
      })}
      style={{ "--emote-accent": def.accentHex } as CSSProperties}
      data-testid={`stage-emote-bubble-${emoteId}`}
      role="status"
      aria-live="polite"
    >
      <span className="stage-emote-bubble__emoji" aria-hidden="true">
        {def.emoji}
      </span>
      <span className="stage-emote-bubble__text">{phrase}</span>
    </div>
  );
}

export function StageEmoteBar({
  language,
  context = "lobby",
  connected,
  disabled = false,
  onCooldown = false,
  onTrigger,
  className,
}: {
  language: "pt" | "en";
  context?: StageContextKind;
  connected: boolean;
  disabled?: boolean;
  onCooldown?: boolean;
  onTrigger: (emoteId: StageEmoteId) => void;
  className?: string;
}) {
  const isPt = language === "pt";

  return (
    <div
      className={cn(
        "stage-emote-bar",
        `stage-emote-bar--${context}`,
        className
      )}
      data-testid={`stage-emote-bar-${context}`}
      role="toolbar"
      aria-label={isPt ? "Provocações do avatar" : "Avatar taunts"}
    >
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
          const phrase = getStageEmotePhrase(emote.id, language, context);
          return (
            <button
              key={emote.id}
              type="button"
              className="stage-emote-bar__btn"
              style={{ "--emote-accent": emote.accentHex } as CSSProperties}
              disabled={disabled || onCooldown}
              onClick={() => onTrigger(emote.id)}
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
  );
}
