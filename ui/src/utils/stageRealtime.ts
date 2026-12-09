import {
  createClient,
  type RealtimeChannel,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { isValidStageEmoteId, type StageEmoteId } from "./stageEmotes";

export type StageOrbitPayload = {
  seatColor: string;
  yaw: number;
  pitch: number;
  senderId: string;
  ts: number;
};

export type StageEmotePayload = {
  seatColor: string;
  emoteId: StageEmoteId;
  senderId: string;
  senderName?: string;
  targetSeatColor?: string | null;
  targetName?: string | null;
  ts: number;
};

export type StageChannelCallbacks = {
  onOrbit?: (payload: StageOrbitPayload) => void;
  onEmote?: (payload: StageEmotePayload) => void;
  onStatusChange?: (connected: boolean) => void;
  getLocalOrbitSnapshot?: () => { seatColor: string; yaw: number; pitch: number } | null;
};

export type StageChannelHandle = {
  readonly enabled: boolean;
  readonly clientId: string;
  sendOrbit: (seatColor: string, yaw: number, pitch: number) => void;
  sendEmote: (
    seatColor: string,
    emoteId: StageEmoteId,
    options?: {
      senderName?: string;
      targetSeatColor?: string | null;
      targetName?: string | null;
    }
  ) => void;
  destroy: () => void;
};

const ORBIT_THROTTLE_MS = 65;

let cachedSupabaseClient: SupabaseClient | null = null;
let cachedEnvSignature = "";

function readSupabaseConfig(): { url: string; key: string } {
  const env = (import.meta.env ?? {}) as Record<string, string | undefined>;
  const url = (env.VITE_SUPABASE_URL ?? "").trim();
  const key = (
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY ??
    env.VITE_SUPABASE_ANON_KEY ??
    ""
  ).trim();
  return { url, key };
}

export function isStageRealtimeConfigured(): boolean {
  const { url, key } = readSupabaseConfig();
  return Boolean(url && key && url.startsWith("https://"));
}

function getSupabaseRealtimeClient(): SupabaseClient | null {
  const { url, key } = readSupabaseConfig();
  if (!url || !key || !url.startsWith("https://")) {
    return null;
  }
  const sig = `${url}|${key}`;
  if (!cachedSupabaseClient || cachedEnvSignature !== sig) {
    cachedSupabaseClient = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      realtime: {
        params: {
          eventsPerSecond: 20,
        },
      },
    });
    cachedEnvSignature = sig;
  }
  return cachedSupabaseClient;
}

export function resetStageRealtimeClientForTests(): void {
  cachedSupabaseClient = null;
  cachedEnvSignature = "";
}

function createClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `client_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function clampFinite(value: unknown, min: number, max: number): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return Math.max(min, Math.min(max, value));
}

export function createStageChannel(
  topic: string,
  callbacks: StageChannelCallbacks = {}
): StageChannelHandle {
  const clientId = createClientId();
  const client = getSupabaseRealtimeClient();

  if (!client || !topic.trim()) {
    return {
      enabled: false,
      clientId,
      sendOrbit: () => {},
      sendEmote: () => {},
      destroy: () => {},
    };
  }

  let disposed = false;
  let subscribed = false;
  let lastOrbitSentAt = 0;
  let pendingOrbitTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingOrbitArgs: { seatColor: string; yaw: number; pitch: number } | null = null;

  const channel: RealtimeChannel = client.channel(topic, {
    config: {
      broadcast: { self: false },
    },
  });

  const emitOrbitNow = (seatColor: string, yaw: number, pitch: number) => {
    if (disposed || !subscribed) return;
    lastOrbitSentAt = Date.now();
    const payload: StageOrbitPayload = {
      seatColor,
      yaw: Math.round(yaw * 1000) / 1000,
      pitch: Math.round(pitch * 1000) / 1000,
      senderId: clientId,
      ts: lastOrbitSentAt,
    };
    void channel.send({
      type: "broadcast",
      event: "orbit",
      payload,
    });
  };

  channel
    .on("broadcast", { event: "orbit" }, ({ payload }) => {
      if (disposed || !payload || typeof payload !== "object") return;
      const rec = payload as Record<string, unknown>;
      if (rec.senderId === clientId) return;
      if (typeof rec.seatColor !== "string" || !rec.seatColor) return;
      const yaw = clampFinite(rec.yaw, -Math.PI * 2, Math.PI * 2);
      const pitch = clampFinite(rec.pitch, 0.1, Math.PI - 0.1);
      if (yaw === null || pitch === null) return;
      callbacks.onOrbit?.({
        seatColor: rec.seatColor,
        yaw,
        pitch,
        senderId: String(rec.senderId ?? ""),
        ts: typeof rec.ts === "number" ? rec.ts : Date.now(),
      });
    })
    .on("broadcast", { event: "emote" }, ({ payload }) => {
      if (disposed || !payload || typeof payload !== "object") return;
      const rec = payload as Record<string, unknown>;
      if (rec.senderId === clientId) return;
      if (typeof rec.seatColor !== "string" || !rec.seatColor) return;
      if (!isValidStageEmoteId(rec.emoteId)) return;
      callbacks.onEmote?.({
        seatColor: rec.seatColor,
        emoteId: rec.emoteId,
        senderId: String(rec.senderId ?? ""),
        senderName:
          typeof rec.senderName === "string" ? rec.senderName : undefined,
        targetSeatColor:
          typeof rec.targetSeatColor === "string" && rec.targetSeatColor
            ? rec.targetSeatColor
            : null,
        targetName:
          typeof rec.targetName === "string" && rec.targetName
            ? rec.targetName
            : null,
        ts: typeof rec.ts === "number" ? rec.ts : Date.now(),
      });
    })
    .on("broadcast", { event: "sync_request" }, ({ payload }) => {
      if (disposed || !subscribed) return;
      const rec = payload as Record<string, unknown> | undefined;
      if (rec?.senderId === clientId) return;
      const snap = callbacks.getLocalOrbitSnapshot?.();
      if (snap) {
        emitOrbitNow(snap.seatColor, snap.yaw, snap.pitch);
      }
    })
    .subscribe((status) => {
      if (disposed) return;
      const isNowSubscribed = status === "SUBSCRIBED";
      subscribed = isNowSubscribed;
      callbacks.onStatusChange?.(isNowSubscribed);
      if (isNowSubscribed) {
        void channel.send({
          type: "broadcast",
          event: "sync_request",
          payload: { senderId: clientId, ts: Date.now() },
        });
      }
    });

  return {
    enabled: true,
    clientId,
    sendOrbit(seatColor: string, yaw: number, pitch: number) {
      if (disposed || !subscribed) return;
      const now = Date.now();
      const elapsed = now - lastOrbitSentAt;
      if (elapsed >= ORBIT_THROTTLE_MS) {
        if (pendingOrbitTimer) {
          clearTimeout(pendingOrbitTimer);
          pendingOrbitTimer = null;
        }
        pendingOrbitArgs = null;
        emitOrbitNow(seatColor, yaw, pitch);
      } else {
        pendingOrbitArgs = { seatColor, yaw, pitch };
        if (!pendingOrbitTimer) {
          pendingOrbitTimer = setTimeout(() => {
            pendingOrbitTimer = null;
            if (pendingOrbitArgs && !disposed) {
              const next = pendingOrbitArgs;
              pendingOrbitArgs = null;
              emitOrbitNow(next.seatColor, next.yaw, next.pitch);
            }
          }, ORBIT_THROTTLE_MS - elapsed);
        }
      }
    },
    sendEmote(
      seatColor: string,
      emoteId: StageEmoteId,
      options?: {
        senderName?: string;
        targetSeatColor?: string | null;
        targetName?: string | null;
      }
    ) {
      if (disposed || !subscribed) return;
      const payload: StageEmotePayload = {
        seatColor,
        emoteId,
        senderId: clientId,
        senderName: options?.senderName,
        targetSeatColor: options?.targetSeatColor ?? null,
        targetName: options?.targetName ?? null,
        ts: Date.now(),
      };
      void channel.send({
        type: "broadcast",
        event: "emote",
        payload,
      });
    },
    destroy() {
      disposed = true;
      subscribed = false;
      if (pendingOrbitTimer) {
        clearTimeout(pendingOrbitTimer);
        pendingOrbitTimer = null;
      }
      pendingOrbitArgs = null;
      callbacks.onStatusChange?.(false);
      void client.removeChannel(channel);
    },
  };
}
