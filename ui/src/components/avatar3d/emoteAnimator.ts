import * as THREE from "three";
import { STAGE_EMOTE_MAP, type StageEmoteId } from "../../utils/stageEmotes";
import type { AvatarRigInstance } from "./sceneComposer";

export type EmoteActorRole = "sender" | "target";

export type ActiveRigEmote = {
  id: StageEmoteId;
  startedAtMs: number;
  durationMs: number;
  role?: EmoteActorRole;
  /** -1 = partner is to the left on screen, 1 = partner is to the right, 0 = centered/everyone */
  aimDirection?: -1 | 0 | 1;
};

type BurstParticleMeta = {
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  baseY: number;
  gravity: number;
};

const CONFETTI_PALETTE = [0xfbbf24, 0x38bdf8, 0xf43f5e, 0x34d399, 0xa78bfa];

function smoothEnvelope(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const fadeIn = Math.min(1, clamped / 0.14);
  const fadeOut = Math.min(1, (1 - clamped) / 0.22);
  const sIn = fadeIn * fadeIn * (3 - 2 * fadeIn);
  const sOut = fadeOut * fadeOut * (3 - 2 * fadeOut);
  return sIn * sOut;
}

/**
 * Applies expressive procedural 3D animations on top of the base idle rig state.
 * Supports both the sender (aimed toward target) and the target (human or bot reaction).
 * Must be called immediately AFTER `updateAvatarAnimation(rig, elapsedSeconds)`.
 */
export function applyRigEmoteAnimation(
  rig: AvatarRigInstance,
  emote: ActiveRigEmote | null,
  nowMs: number
): boolean {
  if (!emote) return false;
  const elapsed = nowMs - emote.startedAtMs;
  if (elapsed < 0 || elapsed >= emote.durationMs) {
    rig.riderPivot.position.set(
      rig.baseRiderPos[0],
      rig.baseRiderPos[1],
      rig.baseRiderPos[2]
    );
    rig.riderPivot.rotation.set(0, rig.baseRiderRotY, 0);
    rig.sockets.socket_torso.rotation.set(0, 0, 0);
    return false;
  }

  const p = elapsed / emote.durationMs;
  const env = smoothEnvelope(p);
  const sec = elapsed / 1000;
  const isThrone = rig.stagePose === "throne";
  const role: EmoteActorRole = emote.role ?? "sender";
  const aimDir = emote.aimDirection ?? 0;
  // Positive Y rotation turns the avatar right toward +X (in front-facing camera view)
  const aimYaw = aimDir * 0.44 * env;

  rig.sockets.socket_torso.rotation.set(0, 0, 0);

  if (role === "target") {
    // Target reaction animations (works identically for human AND bot avatars!)
    rig.sockets.socket_torso.rotation.y = aimYaw * 0.55;
    rig.sockets.socket_head.rotation.y += aimYaw * 0.65;

    switch (emote.id) {
      case "boo": {
        // Flinch back from tomato splat + shake off indignantly
        const flinch = Math.sin(Math.min(1, p * 2.1) * Math.PI);
        rig.sockets.socket_torso.rotation.x = -0.22 * flinch * env;
        rig.sockets.socket_head.rotation.x = -0.18 * flinch * env;
        rig.sockets.socket_head.rotation.y += Math.sin(sec * 20) * 0.28 * env;
        rig.sockets.socket_hand_r.position.y += 0.22 * env;
        rig.sockets.socket_hand_r.position.z += 0.14 * env;
        rig.sockets.socket_hand_r.rotation.z = -0.55 * env;
        break;
      }

      case "challenge": {
        // Lock eyes with challenger & raise weapon/hand in ready guard
        rig.sockets.socket_torso.rotation.y = aimYaw * 0.85;
        rig.sockets.socket_hand_r.position.y += 0.24 * env;
        rig.sockets.socket_hand_r.position.z += 0.16 * env;
        rig.sockets.socket_hand_r.rotation.z = 0.42 * env + Math.sin(sec * 9) * 0.1 * env;
        rig.sockets.socket_head.rotation.x = 0.08 * env;
        break;
      }

      case "wave": {
        // Friendly wave back (even bots greet you back!)
        rig.sockets.socket_hand_r.position.y += 0.28 * env;
        rig.sockets.socket_hand_r.rotation.z =
          0.56 * env + Math.sin(sec * 12) * 0.34 * env;
        rig.sockets.socket_head.rotation.z = Math.sin(sec * 6) * 0.12 * env;
        break;
      }

      case "laugh": {
        // Offended double-take & head shake
        rig.sockets.socket_head.rotation.y += Math.sin(sec * 14) * 0.24 * env;
        rig.sockets.socket_head.rotation.z = 0.14 * env;
        rig.sockets.socket_torso.rotation.x = 0.09 * env;
        break;
      }

      case "clap": {
        // Gracious bow to the applause
        const bow = Math.sin(Math.min(1, p * 1.4) * Math.PI);
        rig.sockets.socket_torso.rotation.x = 0.28 * bow * env;
        rig.sockets.socket_head.rotation.x = 0.22 * bow * env;
        rig.sockets.socket_hand_r.position.y += 0.08 * env;
        break;
      }

      case "celebrate": {
        // Showered in confetti — look up & cheer along
        const bounce = Math.abs(Math.sin(sec * 7.5));
        rig.sockets.socket_head.rotation.x = -0.22 * env;
        rig.sockets.socket_hand_r.position.y += (0.2 + bounce * 0.08) * env;
        rig.sockets.socket_hand_r.rotation.z = 0.48 * env;
        if (!isThrone && !rig.isMounted) {
          rig.riderPivot.position.y = rig.baseRiderPos[1] + bounce * 0.06 * env;
        }
        break;
      }
    }
    return true;
  }

  // Sender animation (aimed subtly toward target when aimDir !== 0)
  if (aimDir !== 0 && !isThrone) {
    rig.sockets.socket_torso.rotation.y = aimYaw * 0.65;
    rig.sockets.socket_head.rotation.y += aimYaw * 0.5;
  } else if (aimDir !== 0) {
    rig.sockets.socket_head.rotation.y += aimYaw * 0.7;
  }

  switch (emote.id) {
    case "wave": {
      const waveSwing = Math.sin(sec * 13) * 0.42 * env;
      rig.sockets.socket_hand_r.position.y += 0.34 * env;
      rig.sockets.socket_hand_r.position.x -= 0.08 * env;
      rig.sockets.socket_hand_r.rotation.z = 0.68 * env + waveSwing;
      rig.sockets.socket_head.rotation.z = Math.sin(sec * 6.5) * 0.14 * env;
      rig.sockets.socket_head.rotation.y += Math.sin(sec * 4.5) * 0.18 * env;
      rig.sockets.socket_torso.rotation.z = -0.05 * env;
      break;
    }

    case "laugh": {
      const chuckle = Math.abs(Math.sin(sec * 15));
      rig.sockets.socket_head.rotation.x = -0.24 * env - chuckle * 0.14 * env;
      rig.sockets.socket_head.rotation.z = Math.sin(sec * 9) * 0.09 * env;
      rig.sockets.socket_torso.rotation.x = -0.11 * env - chuckle * 0.05 * env;
      rig.sockets.socket_shoulder_l.position.y += chuckle * 0.045 * env;
      rig.sockets.socket_hand_r.position.y += chuckle * 0.05 * env;
      if (!isThrone && !rig.isMounted) {
        rig.riderPivot.position.y = rig.baseRiderPos[1] + chuckle * 0.045 * env;
      }
      break;
    }

    case "challenge": {
      const thrust = Math.sin(Math.min(1, p * 2.4) * Math.PI);
      const pulse = Math.sin(sec * 10) * 0.12 * env;
      rig.sockets.socket_hand_r.position.y += (0.28 + thrust * 0.14) * env;
      rig.sockets.socket_hand_r.position.z += 0.18 * env;
      rig.sockets.socket_hand_r.rotation.z = 0.45 * env + pulse;
      rig.sockets.socket_torso.rotation.y += 0.18 * env;
      rig.sockets.socket_head.rotation.x = -0.1 * env;
      if (!isThrone && !rig.isMounted) {
        rig.riderPivot.position.y =
          rig.baseRiderPos[1] + Math.max(0, thrust) * 0.08 * env;
      }
      break;
    }

    case "clap": {
      const beat = Math.abs(Math.sin(sec * 11.5));
      rig.sockets.socket_hand_r.position.x += (0.14 + beat * 0.09) * env;
      rig.sockets.socket_hand_r.position.y += (0.12 + beat * 0.05) * env;
      rig.sockets.socket_hand_r.position.z += 0.15 * env;
      rig.sockets.socket_hand_r.rotation.z = -0.35 * env + beat * 0.25 * env;
      rig.sockets.socket_head.rotation.x = Math.sin(sec * 5.75) * 0.14 * env;
      rig.sockets.socket_torso.rotation.z = Math.sin(sec * 5.75) * 0.06 * env;
      break;
    }

    case "celebrate": {
      const hop = Math.abs(Math.sin(sec * 8.5));
      const spinProgress = Math.max(0, Math.min(1, (p - 0.1) / 0.65));
      const spinEased = spinProgress * spinProgress * (3 - 2 * spinProgress);
      rig.sockets.socket_hand_r.position.y += (0.34 + hop * 0.08) * env;
      rig.sockets.socket_hand_r.rotation.z =
        0.72 * env + Math.sin(sec * 14) * 0.2 * env;
      rig.sockets.socket_head.rotation.z = Math.sin(sec * 8.5) * 0.12 * env;
      if (!isThrone && !rig.isMounted) {
        rig.riderPivot.position.y = rig.baseRiderPos[1] + hop * 0.14 * env;
        rig.riderPivot.rotation.y = rig.baseRiderRotY + spinEased * Math.PI * 2;
      } else {
        rig.sockets.socket_torso.rotation.y += Math.sin(sec * 6) * 0.22 * env;
        rig.sockets.socket_head.rotation.y += Math.sin(sec * 6) * 0.18 * env;
      }
      break;
    }

    case "boo": {
      const headShake = Math.sin(sec * 18) * 0.34 * env;
      const throwArc = Math.sin(Math.min(1, p * 2.2) * Math.PI);
      rig.sockets.socket_head.rotation.y += headShake;
      rig.sockets.socket_head.rotation.x = 0.1 * env;
      rig.sockets.socket_torso.rotation.x = 0.08 * env;
      rig.sockets.socket_hand_r.position.y += (0.18 + throwArc * 0.16) * env;
      rig.sockets.socket_hand_r.position.z += throwArc * 0.26 * env;
      rig.sockets.socket_hand_r.rotation.z = -0.3 * env + throwArc * 0.6 * env;
      break;
    }
  }

  return true;
}

/**
 * Builds a lightweight 3D particle burst group for the triggered emote
 * (either launched by the sender or impacting the target).
 */
export function createEmoteBurstEffect(
  emoteId: StageEmoteId,
  options?: { role?: EmoteActorRole; aimDirection?: -1 | 0 | 1 }
): THREE.Group {
  const role: EmoteActorRole = options?.role ?? "sender";
  const aimDir = options?.aimDirection ?? 0;
  const group = new THREE.Group();
  group.name = `emote_burst_${role}_${emoteId}`;
  const def = STAGE_EMOTE_MAP[emoteId];
  const baseColor = new THREE.Color(def.particleHex);

  const count =
    emoteId === "celebrate"
      ? 26
      : emoteId === "boo"
        ? role === "target"
          ? 12
          : 8
        : 14;

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.21;
    let mesh: THREE.Object3D;
    let meta: BurstParticleMeta;

    if (emoteId === "boo") {
      // Stylized flying tomatoes (thrown toward target OR splatting on target!)
      const tomatoGroup = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(role === "target" ? 0.062 : 0.055, 10, 8),
        new THREE.MeshStandardMaterial({
          color: 0xdc2626,
          roughness: 0.35,
          metalness: 0.05,
        })
      );
      body.scale.set(1.14, 0.86, 1.14);
      const stem = new THREE.Mesh(
        new THREE.ConeGeometry(0.025, 0.035, 5),
        new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.6 })
      );
      stem.position.y = 0.052;
      tomatoGroup.add(body, stem);
      tomatoGroup.position.set(
        role === "target"
          ? -aimDir * 0.32 + Math.cos(angle) * 0.16
          : Math.cos(angle) * 0.24,
        role === "target"
          ? 1.32 + (i % 4) * 0.12
          : 1.18 + (i % 3) * 0.14,
        Math.sin(angle) * 0.22
      );
      mesh = tomatoGroup;
      meta = {
        vx:
          role === "sender" && aimDir !== 0
            ? aimDir * (0.95 + (i % 3) * 0.25)
            : Math.cos(angle) * (0.48 + (i % 3) * 0.18),
        vy:
          role === "target"
            ? 0.55 + (i % 4) * 0.18
            : 0.95 + (i % 4) * 0.18,
        vz: Math.sin(angle) * (0.45 + (i % 3) * 0.16),
        spinX: 5.0,
        spinY: 3.6,
        spinZ: 3.0,
        baseY: tomatoGroup.position.y,
        gravity: 1.65,
      };
    } else if (emoteId === "celebrate") {
      const color = CONFETTI_PALETTE[i % CONFETTI_PALETTE.length];
      mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.055, 0.012, 0.032),
        new THREE.MeshStandardMaterial({
          color,
          emissive: color,
          emissiveIntensity: 0.25,
          roughness: 0.3,
        })
      );
      mesh.position.set(
        Math.cos(angle) * (0.14 + (i % 4) * 0.08),
        role === "target" ? 2.05 + (i % 5) * 0.12 : 1.35 + (i % 5) * 0.1,
        Math.sin(angle) * (0.14 + (i % 4) * 0.08)
      );
      meta = {
        vx: Math.cos(angle) * (role === "target" ? 0.28 : 0.48 + (i % 4) * 0.14),
        vy: role === "target" ? -0.18 - (i % 3) * 0.08 : 1.15 + (i % 5) * 0.2,
        vz: Math.sin(angle) * (role === "target" ? 0.28 : 0.48 + (i % 4) * 0.14),
        spinX: 6 + (i % 3) * 2,
        spinY: 5 + (i % 4) * 1.5,
        spinZ: 4,
        baseY: mesh.position.y,
        gravity: role === "target" ? 0.65 : 1.35,
      };
    } else {
      const geom =
        emoteId === "challenge"
          ? new THREE.OctahedronGeometry(0.038, 0)
          : new THREE.SphereGeometry(0.03, 8, 6);
      mesh = new THREE.Mesh(
        geom,
        new THREE.MeshStandardMaterial({
          color: baseColor,
          emissive: baseColor,
          emissiveIntensity: 0.45,
          roughness: 0.25,
          transparent: true,
          opacity: 0.95,
        })
      );
      mesh.position.set(
        Math.cos(angle) * (0.24 + (i % 3) * 0.08),
        1.08 + (i % 4) * 0.15,
        Math.sin(angle) * (0.24 + (i % 3) * 0.08)
      );
      meta = {
        vx:
          role === "sender" && aimDir !== 0
            ? aimDir * (0.55 + (i % 3) * 0.14)
            : Math.cos(angle) * (0.26 + (i % 3) * 0.1),
        vy: 0.55 + (i % 4) * 0.15,
        vz: Math.sin(angle) * (0.26 + (i % 3) * 0.1),
        spinX: 3.5,
        spinY: 4.2,
        spinZ: 2.1,
        baseY: mesh.position.y,
        gravity: 0.35,
      };
    }

    mesh.userData.__emoteBurstMeta = meta;
    mesh.userData.__emoteBurstOrigin = mesh.position.clone();
    group.add(mesh);
  }

  return group;
}

export function updateEmoteBurstEffect(
  group: THREE.Group,
  elapsedSec: number,
  progress01: number
): void {
  const fade = Math.max(0, Math.min(1, (1 - progress01) / 0.3));
  for (const child of group.children) {
    const meta = child.userData.__emoteBurstMeta as
      | BurstParticleMeta
      | undefined;
    const origin = child.userData.__emoteBurstOrigin as
      | THREE.Vector3
      | undefined;
    if (!meta || !origin) continue;
    child.position.set(
      origin.x + meta.vx * elapsedSec,
      Math.max(
        0.06,
        origin.y +
          meta.vy * elapsedSec -
          0.5 * meta.gravity * elapsedSec * elapsedSec
      ),
      origin.z + meta.vz * elapsedSec
    );
    child.rotation.set(
      meta.spinX * elapsedSec,
      meta.spinY * elapsedSec,
      meta.spinZ * elapsedSec
    );
    const scale = 0.35 + 0.65 * fade;
    child.scale.setScalar(scale);
  }
}
