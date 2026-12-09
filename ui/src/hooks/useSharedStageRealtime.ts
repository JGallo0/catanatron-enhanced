import { useCallback, useEffect, useRef, useState } from "react";
import {
  STAGE_EMOTE_MAP,
  playStageEmoteSound,
  type StageEmoteId,
} from "../utils/stageEmotes";
import {
  createStageChannel,
  type StageChannelHandle,
} from "../utils/stageRealtime";
import type { EmoteActorRole } from "../components/avatar3d/emoteAnimator";

export type SeatOrbitState = {
  yaw: number;
  pitch: number;
  ts: number;
};

export type SeatActiveEmote = {
  id: StageEmoteId;
  nonce: number;
  role: EmoteActorRole;
  senderName?: string;
  targetSeatColor?: string | null;
  targetName?: string | null;
  /** The other seat involved in a targeted interaction (used to compute left/right 3D aim direction) */
  partnerSeatColor?: string | null;
  expiresAt: number;
};

export type StageTargetOption = {
  color: string;
  name: string;
  colorHex: string;
  isBot?: boolean;
};

const EMOTE_COOLDOWN_MS = 1400;
const TARGET_IMPACT_DELAY_MS = 320;

export function computeAimDirection(
  visualOrder: readonly string[],
  actorColor: string,
  partnerColor?: string | null
): -1 | 0 | 1 {
  if (!partnerColor || partnerColor === actorColor) return 0;
  const fromIdx = visualOrder.indexOf(actorColor);
  const toIdx = visualOrder.indexOf(partnerColor);
  if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return 0;
  return toIdx > fromIdx ? 1 : -1;
}

export function useSharedStageRealtime({
  topic,
  mySeatColor,
  myDisplayName,
  enabled = true,
}: {
  topic: string | null;
  mySeatColor: string | null;
  myDisplayName?: string | null;
  enabled?: boolean;
}) {
  const [connected, setConnected] = useState(false);
  const [orbitBySeat, setOrbitBySeat] = useState<Record<string, SeatOrbitState>>(
    {}
  );
  const [emoteBySeat, setEmoteBySeat] = useState<
    Record<string, SeatActiveEmote>
  >({});
  const [selectedTargetSeat, setSelectedTargetSeat] = useState<string | null>(
    null
  );
  const [onCooldown, setOnCooldown] = useState(false);

  const channelRef = useRef<StageChannelHandle | null>(null);
  const localOrbitRef = useRef<{
    seatColor: string;
    yaw: number;
    pitch: number;
  } | null>(null);
  const nonceRef = useRef(0);
  const clearTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const impactTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleSeatEmote = useCallback(
    (
      seatColor: string,
      entry: Omit<SeatActiveEmote, "nonce" | "expiresAt">,
      durationMs: number
    ) => {
      nonceRef.current += 1;
      const nonce = nonceRef.current;
      const expiresAt = Date.now() + durationMs;

      setEmoteBySeat((prev) => ({
        ...prev,
        [seatColor]: { ...entry, nonce, expiresAt },
      }));

      const prevTimer = clearTimersRef.current[seatColor];
      if (prevTimer) clearTimeout(prevTimer);
      clearTimersRef.current[seatColor] = setTimeout(() => {
        setEmoteBySeat((prev) => {
          const current = prev[seatColor];
          if (!current || current.nonce !== nonce) return prev;
          const next = { ...prev };
          delete next[seatColor];
          return next;
        });
        delete clearTimersRef.current[seatColor];
      }, durationMs + 120);
    },
    []
  );

  const applySeatEmote = useCallback(
    (
      seatColor: string,
      emoteId: StageEmoteId,
      options?: {
        senderName?: string;
        targetSeatColor?: string | null;
        targetName?: string | null;
      }
    ) => {
      const def = STAGE_EMOTE_MAP[emoteId];
      if (!def) return;
      const targetColor =
        options?.targetSeatColor && options.targetSeatColor !== seatColor
          ? options.targetSeatColor
          : null;

      scheduleSeatEmote(
        seatColor,
        {
          id: emoteId,
          role: "sender",
          senderName: options?.senderName,
          targetSeatColor: targetColor,
          targetName: targetColor ? options?.targetName ?? null : null,
          partnerSeatColor: targetColor,
        },
        def.durationMs
      );
      playStageEmoteSound(emoteId);

      // Trigger synchronized 3D reaction on the targeted human or bot after projectile/gesture travel delay
      if (targetColor) {
        const prevImpact = impactTimersRef.current[targetColor];
        if (prevImpact) clearTimeout(prevImpact);
        const targetDuration = Math.max(1700, def.durationMs - 450);
        impactTimersRef.current[targetColor] = setTimeout(() => {
          delete impactTimersRef.current[targetColor];
          scheduleSeatEmote(
            targetColor,
            {
              id: emoteId,
              role: "target",
              senderName: options?.senderName,
              targetSeatColor: targetColor,
              targetName: options?.targetName ?? null,
              partnerSeatColor: seatColor,
            },
            targetDuration
          );
        }, TARGET_IMPACT_DELAY_MS);
      }
    },
    [scheduleSeatEmote]
  );

  useEffect(() => {
    if (!enabled || !topic) {
      setConnected(false);
      channelRef.current = null;
      return;
    }

    const handle = createStageChannel(topic, {
      onOrbit: (payload) => {
        setOrbitBySeat((prev) => ({
          ...prev,
          [payload.seatColor]: {
            yaw: payload.yaw,
            pitch: payload.pitch,
            ts: payload.ts,
          },
        }));
      },
      onEmote: (payload) => {
        applySeatEmote(payload.seatColor, payload.emoteId, {
          senderName: payload.senderName,
          targetSeatColor: payload.targetSeatColor,
          targetName: payload.targetName,
        });
      },
      onStatusChange: (isLive) => {
        setConnected(isLive);
      },
      getLocalOrbitSnapshot: () => localOrbitRef.current,
    });
    channelRef.current = handle;

    return () => {
      handle.destroy();
      if (channelRef.current === handle) {
        channelRef.current = null;
      }
      setConnected(false);
    };
  }, [enabled, topic, applySeatEmote]);

  useEffect(() => {
    return () => {
      Object.values(clearTimersRef.current).forEach(clearTimeout);
      clearTimersRef.current = {};
      Object.values(impactTimersRef.current).forEach(clearTimeout);
      impactTimersRef.current = {};
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
    };
  }, []);

  const handleSeatOrbitChange = useCallback(
    (seatColor: string, angles: { yaw: number; pitch: number }) => {
      if (!mySeatColor || seatColor !== mySeatColor) return;
      localOrbitRef.current = {
        seatColor,
        yaw: angles.yaw,
        pitch: angles.pitch,
      };
      channelRef.current?.sendOrbit(seatColor, angles.yaw, angles.pitch);
    },
    [mySeatColor]
  );

  const triggerEmote = useCallback(
    (
      emoteId: StageEmoteId,
      target?: { color: string; name: string } | null
    ) => {
      if (!mySeatColor || onCooldown) return;
      const targetSeatColor =
        target?.color && target.color !== mySeatColor ? target.color : null;
      const targetName = targetSeatColor ? target?.name ?? null : null;

      applySeatEmote(mySeatColor, emoteId, {
        senderName: myDisplayName ?? undefined,
        targetSeatColor,
        targetName,
      });
      channelRef.current?.sendEmote(mySeatColor, emoteId, {
        senderName: myDisplayName ?? undefined,
        targetSeatColor,
        targetName,
      });
      setOnCooldown(true);
      if (cooldownTimerRef.current) clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = setTimeout(() => {
        setOnCooldown(false);
        cooldownTimerRef.current = null;
      }, EMOTE_COOLDOWN_MS);
    },
    [mySeatColor, myDisplayName, onCooldown, applySeatEmote]
  );

  return {
    connected,
    orbitBySeat,
    emoteBySeat,
    selectedTargetSeat,
    setSelectedTargetSeat,
    onCooldown,
    handleSeatOrbitChange,
    triggerEmote,
  };
}
