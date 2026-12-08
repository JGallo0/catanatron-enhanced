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

export type SeatOrbitState = {
  yaw: number;
  pitch: number;
  ts: number;
};

export type SeatActiveEmote = {
  id: StageEmoteId;
  nonce: number;
  senderName?: string;
  expiresAt: number;
};

const EMOTE_COOLDOWN_MS = 1400;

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
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applySeatEmote = useCallback(
    (seatColor: string, emoteId: StageEmoteId, senderName?: string) => {
      const def = STAGE_EMOTE_MAP[emoteId];
      if (!def) return;
      nonceRef.current += 1;
      const nonce = nonceRef.current;
      const expiresAt = Date.now() + def.durationMs;

      setEmoteBySeat((prev) => ({
        ...prev,
        [seatColor]: { id: emoteId, nonce, senderName, expiresAt },
      }));
      playStageEmoteSound(emoteId);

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
      }, def.durationMs + 120);
    },
    []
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
        applySeatEmote(payload.seatColor, payload.emoteId, payload.senderName);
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
    (emoteId: StageEmoteId) => {
      if (!mySeatColor || onCooldown) return;
      applySeatEmote(mySeatColor, emoteId, myDisplayName ?? undefined);
      channelRef.current?.sendEmote(
        mySeatColor,
        emoteId,
        myDisplayName ?? undefined
      );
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
    onCooldown,
    handleSeatOrbitChange,
    triggerEmote,
  };
}
