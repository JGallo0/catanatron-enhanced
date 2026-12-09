import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  STAGE_EMOTES,
  getStageEmotePhrase,
  getStageTargetReaction,
  isValidStageEmoteId,
} from "./stageEmotes";
import { computeAimDirection } from "../hooks/useSharedStageRealtime";
import {
  applyRigEmoteAnimation,
  createEmoteBurstEffect,
  updateEmoteBurstEffect,
} from "../components/avatar3d/emoteAnimator";
import { createAvatarRig, disposeObjectTree } from "../components/avatar3d/sceneComposer";

const mockSend = vi.fn().mockResolvedValue("ok");
const mockRemoveChannel = vi.fn().mockResolvedValue("ok");
const mockBroadcastHandlers = new Map<string, (msg: { payload: unknown }) => void>();
let subscribeCallback: ((status: string) => void) | null = null;

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => ({
    channel: vi.fn(() => {
      const ch = {
        on: vi.fn(
          (
            _type: string,
            filter: { event: string },
            cb: (msg: { payload: unknown }) => void
          ) => {
            mockBroadcastHandlers.set(filter.event, cb);
            return ch;
          }
        ),
        subscribe: vi.fn((cb: (status: string) => void) => {
          subscribeCallback = cb;
          return ch;
        }),
        send: mockSend,
      };
      return ch;
    }),
    removeChannel: mockRemoveChannel,
  })),
}));

import {
  createStageChannel,
  isStageRealtimeConfigured,
  resetStageRealtimeClientForTests,
} from "./stageRealtime";

describe("stageEmotes & emoteAnimator", () => {
  test("provides 6 distinct localized emotes with lobby, victory, targeted phrases, and target reactions", () => {
    expect(STAGE_EMOTES).toHaveLength(6);
    for (const emote of STAGE_EMOTES) {
      expect(isValidStageEmoteId(emote.id)).toBe(true);
      expect(getStageEmotePhrase(emote.id, "pt", "lobby").length).toBeGreaterThan(2);
      expect(getStageEmotePhrase(emote.id, "en", "victory").length).toBeGreaterThan(2);
      expect(getStageEmotePhrase(emote.id, "pt", "lobby", "Creitu")).toContain("Creitu");
      expect(getStageEmotePhrase(emote.id, "en", "victory", "Angelim")).toContain("Angelim");
      const reaction = getStageTargetReaction(emote.id, "pt");
      expect(reaction.emoji.length).toBeGreaterThan(0);
    }
    expect(getStageEmotePhrase("wave", "pt", "lobby")).toBe("Faala Chalie");
    expect(getStageEmotePhrase("laugh", "pt", "lobby")).toBe("Quer tudo na vida");
    expect(getStageEmotePhrase("challenge", "pt", "lobby")).toBe("3x3");
    expect(getStageEmotePhrase("clap", "pt", "lobby")).toBe("Aí siiim!");
    expect(getStageEmotePhrase("celebrate", "pt", "victory")).toBe("Boa!! Chama!!");
    expect(getStageEmotePhrase("boo", "pt", "lobby")).toBe("Uuuuuuu");
    expect(isValidStageEmoteId("unknown_taunt")).toBe(false);
    expect(isValidStageEmoteId(null)).toBe(false);
    expect(computeAimDirection(["RED", "BLUE", "WHITE", "ORANGE"], "RED", "WHITE")).toBe(1);
    expect(computeAimDirection(["RED", "BLUE", "WHITE", "ORANGE"], "ORANGE", "BLUE")).toBe(-1);
    expect(computeAimDirection(["RED", "BLUE"], "RED", null)).toBe(0);
  });

  test("animates all 6 emotes smoothly on both sender (aimed) and target rigs with particle bursts", () => {
    const rig = createAvatarRig();
    for (const emote of STAGE_EMOTES) {
      for (const role of ["sender", "target"] as const) {
        const active = {
          id: emote.id,
          startedAtMs: 1000,
          durationMs: emote.durationMs,
          role,
          aimDirection: (role === "sender" ? 1 : -1) as -1 | 0 | 1,
        };
        expect(applyRigEmoteAnimation(rig, active, 1500)).toBe(true);
        expect(applyRigEmoteAnimation(rig, active, 1000 + emote.durationMs + 50)).toBe(false);
        expect(rig.riderPivot.position.y).toBeCloseTo(rig.baseRiderPos[1]);

        const burst = createEmoteBurstEffect(emote.id, { role, aimDirection: active.aimDirection });
        expect(burst.children.length).toBeGreaterThanOrEqual(8);
        updateEmoteBurstEffect(burst, 0.5, 0.25);
        disposeObjectTree(burst);
      }
    }
    disposeObjectTree(rig.root);
  });
});

describe("stageRealtime Broadcast channel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBroadcastHandlers.clear();
    subscribeCallback = null;
    resetStageRealtimeClientForTests();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetStageRealtimeClientForTests();
  });

  test("falls back to safe no-op handle when Supabase env vars are absent", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");

    expect(isStageRealtimeConfigured()).toBe(false);
    const ch = createStageChannel("stage:lobby:ABC123");
    expect(ch.enabled).toBe(false);
    expect(() => ch.sendOrbit("RED", 0.5, 1.2)).not.toThrow();
    expect(() => ch.sendEmote("RED", "wave")).not.toThrow();
    expect(() => ch.destroy()).not.toThrow();
  });

  test("broadcasts throttled orbit angles, emotes, and responds to sync_request", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test_123");

    expect(isStageRealtimeConfigured()).toBe(true);

    const onOrbit = vi.fn();
    const onEmote = vi.fn();
    const onStatusChange = vi.fn();
    const ch = createStageChannel("stage:lobby:FUCS9G", {
      onOrbit,
      onEmote,
      onStatusChange,
      getLocalOrbitSnapshot: () => ({ seatColor: "RED", yaw: 0.75, pitch: 1.3 }),
    });
    expect(ch.enabled).toBe(true);

    // Activate subscription -> notifies online & requests initial orbit snapshot from peers
    subscribeCallback?.("SUBSCRIBED");
    expect(onStatusChange).toHaveBeenCalledWith(true);
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ type: "broadcast", event: "sync_request" })
    );

    // Send targeted emote (to a specific human or bot seat)
    ch.sendEmote("RED", "celebrate", {
      senderName: "pomba",
      targetSeatColor: "ORANGE",
      targetName: "Creitu",
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "broadcast",
        event: "emote",
        payload: expect.objectContaining({
          seatColor: "RED",
          emoteId: "celebrate",
          senderName: "pomba",
          targetSeatColor: "ORANGE",
          targetName: "Creitu",
        }),
      })
    );

    // Receive remote orbit & emote (ignores self-echo)
    mockBroadcastHandlers.get("orbit")?.({
      payload: { seatColor: "BLUE", yaw: 1.1, pitch: 1.25, senderId: "peer-1", ts: 100 },
    });
    mockBroadcastHandlers.get("orbit")?.({
      payload: { seatColor: "RED", yaw: 0.2, pitch: 1.25, senderId: ch.clientId, ts: 101 },
    });
    expect(onOrbit).toHaveBeenCalledTimes(1);
    expect(onOrbit).toHaveBeenCalledWith(
      expect.objectContaining({ seatColor: "BLUE", yaw: 1.1, pitch: 1.25 })
    );

    mockBroadcastHandlers.get("emote")?.({
      payload: {
        seatColor: "BLUE",
        emoteId: "boo",
        senderId: "peer-1",
        targetSeatColor: "RED",
        targetName: "pomba",
        ts: 102,
      },
    });
    mockBroadcastHandlers.get("emote")?.({
      payload: { seatColor: "BLUE", emoteId: "invalid_id", senderId: "peer-1", ts: 103 },
    });
    expect(onEmote).toHaveBeenCalledTimes(1);
    expect(onEmote).toHaveBeenCalledWith(
      expect.objectContaining({
        seatColor: "BLUE",
        emoteId: "boo",
        targetSeatColor: "RED",
        targetName: "pomba",
      })
    );

    // Peer joining asks for sync_request -> responds with local orbit snapshot
    mockSend.mockClear();
    mockBroadcastHandlers.get("sync_request")?.({
      payload: { senderId: "peer-2", ts: 200 },
    });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "broadcast",
        event: "orbit",
        payload: expect.objectContaining({
          seatColor: "RED",
          yaw: 0.75,
          pitch: 1.3,
        }),
      })
    );

    ch.destroy();
    expect(mockRemoveChannel).toHaveBeenCalledTimes(1);
    expect(onStatusChange).toHaveBeenLastCalledWith(false);
  });
});
