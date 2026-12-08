import * as THREE from "three";
import { STAGE_EMOTE_MAP, type StageEmoteId } from "../../utils/stageEmotes";
import type { AvatarRigInstance } from "./sceneComposer";

export type ActiveRigEmote = {
  id: StageEmoteId;
  startedAtMs: number;
  durationMs: number;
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
    // Restore base rider transform cleanly when emote ends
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

  // Reset additive torso rotation before layering emote offsets
  rig.sockets.socket_torso.rotation.set(0, 0, 0);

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
      rig.sockets.socket_torso.rotation.y = 0.22 * env;
      rig.sockets.socket_head.rotation.x = -0.1 * env;
      rig.sockets.socket_head.rotation.y = -0.14 * env;
      if (!isThrone && !rig.isMounted) {
        rig.riderPivot.position.y = rig.baseRiderPos[1] + Math.max(0, thrust) * 0.08 * env;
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
      const spinEased =
        spinProgress * spinProgress * (3 - 2 * spinProgress);
      rig.sockets.socket_hand_r.position.y += (0.34 + hop * 0.08) * env;
      rig.sockets.socket_hand_r.rotation.z = 0.72 * env + Math.sin(sec * 14) * 0.2 * env;
      rig.sockets.socket_head.rotation.z = Math.sin(sec * 8.5) * 0.12 * env;
      if (!isThrone && !rig.isMounted) {
        rig.riderPivot.position.y = rig.baseRiderPos[1] + hop * 0.14 * env;
        rig.riderPivot.rotation.y = rig.baseRiderRotY + spinEased * Math.PI * 2;
      } else {
        rig.sockets.socket_torso.rotation.y = Math.sin(sec * 6) * 0.22 * env;
        rig.sockets.socket_head.rotation.y += Math.sin(sec * 6) * 0.18 * env;
      }
      break;
    }

    case "boo": {
      const headShake = Math.sin(sec * 18) * 0.34 * env;
      const throwArc = Math.sin(Math.min(1, p * 2.2) * Math.PI);
      rig.sockets.socket_head.rotation.y = headShake;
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
 * Builds a lightweight 3D particle burst group for the triggered emote.
 */
export function createEmoteBurstEffect(emoteId: StageEmoteId): THREE.Group {
  const group = new THREE.Group();
  group.name = `emote_burst_${emoteId}`;
  const def = STAGE_EMOTE_MAP[emoteId];
  const baseColor = new THREE.Color(def.particleHex);

  const count =
    emoteId === "celebrate" ? 26 : emoteId === "boo" ? 8 : 14;

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (i % 3) * 0.21;
    let mesh: THREE.Object3D;
    let meta: BurstParticleMeta;

    if (emoteId === "boo") {
      // Miniature stylized flying tomatoes!
      const tomatoGroup = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.SphereGeometry(0.055, 10, 8),
        new THREE.MeshStandardMaterial({
          color: 0xdc2626,
          roughness: 0.38,
          metalness: 0.05,
        })
      );
      body.scale.set(1.12, 0.88, 1.12);
      const stem = new THREE.Mesh(
        new THREE.ConeGeometry(0.025, 0.035, 5),
        new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.6 })
      );
      stem.position.y = 0.052;
      tomatoGroup.add(body, stem);
      tomatoGroup.position.set(
        Math.cos(angle) * 0.24,
        1.18 + (i % 3) * 0.14,
        Math.sin(angle) * 0.24
      );
      mesh = tomatoGroup;
      meta = {
        vx: Math.cos(angle) * (0.45 + (i % 3) * 0.16),
        vy: 0.95 + (i % 4) * 0.18,
        vz: Math.sin(angle) * (0.45 + (i % 3) * 0.16),
        spinX: 4.5,
        spinY: 3.2,
        spinZ: 2.8,
        baseY: tomatoGroup.position.y,
        gravity: 1.55,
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
        Math.cos(angle) * (0.14 + (i % 4) * 0.06),
        1.35 + (i % 5) * 0.1,
        Math.sin(angle) * (0.14 + (i % 4) * 0.06)
      );
      meta = {
        vx: Math.cos(angle) * (0.48 + (i % 4) * 0.14),
        vy: 1.15 + (i % 5) * 0.2,
        vz: Math.sin(angle) * (0.48 + (i % 4) * 0.14),
        spinX: 6 + (i % 3) * 2,
        spinY: 5 + (i % 4) * 1.5,
        spinZ: 4,
        baseY: mesh.position.y,
        gravity: 1.35,
      };
    } else {
      const geom =
        emoteId === "challenge"
          ? new THREE.OctahedronGeometry(0.036, 0)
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
        1.05 + (i % 4) * 0.15,
        Math.sin(angle) * (0.24 + (i % 3) * 0.08)
      );
      meta = {
        vx: Math.cos(angle) * (0.26 + (i % 3) * 0.1),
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
    const meta = child.userData.__emoteBurstMeta as BurstParticleMeta | undefined;
    const origin = child.userData.__emoteBurstOrigin as THREE.Vector3 | undefined;
    if (!meta || !origin) continue;
    child.position.set(
      origin.x + meta.vx * elapsedSec,
      Math.max(0.06, origin.y + meta.vy * elapsedSec - 0.5 * meta.gravity * elapsedSec * elapsedSec),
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
