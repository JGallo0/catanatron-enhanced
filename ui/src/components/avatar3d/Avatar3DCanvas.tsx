import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import cn from "classnames";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { AvatarConfig, AvatarConfigV2 } from "../../utils/api.types";
import {
  AVATAR_BACKGROUND_OPTIONS,
  MAX_PORTRAIT_SNAPSHOT_CHARS,
  resolveAvatarConfig,
} from "../../config/avatarCatalog";
import PlayerAvatar from "../PlayerAvatar";
import AvatarStageBackdrop from "./AvatarStageBackdrop";
import { applyAvatarMaterials } from "./materialTint";
import {
  applyRigEmoteAnimation,
  createEmoteBurstEffect,
  updateEmoteBurstEffect,
  type ActiveRigEmote,
  type EmoteActorRole,
} from "./emoteAnimator";
import { STAGE_EMOTE_MAP, type StageEmoteId } from "../../utils/stageEmotes";
import {
  MOUNT_PROFILES,
  applyAvatarCombinationAndPose,
  clearAvatarGltfCache,
  clearGroupChildren,
  createAuraEffect,
  createAvatarRig,
  createStudioLights,
  disposeObjectTree,
  getResolvedModelAssignments,
  populateAvatarRig,
  updateAvatarAnimation,
  updateAvatarBodyProportions,
  updateAvatarFacialFeatures,
  type AvatarRigInstance,
  type AvatarStagePose,
} from "./sceneComposer";
import "./Avatar3DCanvas.scss";

export type Avatar3DCanvasHandle = {
  capturePortraitSnapshot: () => string | null;
};

export type Avatar3DCanvasProps = {
  config: AvatarConfigV2 | Partial<AvatarConfig> | Record<string, unknown>;
  mode?: "studio" | "hero" | "card";
  cameraFocus?: "full" | "portrait";
  stagePose?: AvatarStagePose;
  interactive?: boolean;
  className?: string;
  backgroundMode?: "themed" | "transparent";
  username?: string | null;
  fallbackSize?: number;
  fallbackTestId?: string | null;
  onReady?: () => void;
  activeEmote?: {
    id: StageEmoteId;
    nonce: number;
    role?: EmoteActorRole;
    aimDirection?: -1 | 0 | 1;
  } | null;
  syncedAngles?: { yaw: number; pitch: number; ts?: number } | null;
  onOrbitChange?: (angles: { yaw: number; pitch: number }) => void;
};

const CAMERA_PRESETS = {
  full: {
    fov: 36,
    position: [0.34, 1.18, 3.65] as const,
    target: [0, 0.88, 0] as const,
  },
  throneFull: {
    fov: 37,
    position: [0.16, 1.24, 3.85] as const,
    target: [0, 0.96, -0.02] as const,
  },
  mountedFull: {
    fov: 38,
    position: [1.35, 1.46, 4.35] as const,
    target: [0.02, 1.04, 0.04] as const,
  },
  portrait: {
    fov: 32,
    position: [0.11, 1.61, 0.86] as const,
    target: [0, 1.59, 0] as const,
  },
};

export function isWebGLSupported(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ||
      canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    // Immediately release the probe context so mounting multiple 3D avatars never leaks WebGL contexts.
    gl.getExtension?.("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function getBackgroundSwatches(bgId: string): {
  primary: string;
  secondary: string;
} {
  const found = AVATAR_BACKGROUND_OPTIONS.find((opt) => opt.value === bgId);
  return {
    primary: found?.swatch ?? "#0e4d7a",
    secondary: found?.secondarySwatch ?? "#06213c",
  };
}

function resolvePortraitCameraCoords(mountId: string): {
  fov: number;
  position: [number, number, number];
  target: [number, number, number];
} {
  const mp = mountId && mountId !== "none" ? MOUNT_PROFILES[mountId] : undefined;
  if (!mp) {
    return {
      fov: CAMERA_PRESETS.portrait.fov,
      position: [...CAMERA_PRESETS.portrait.position],
      target: [...CAMERA_PRESETS.portrait.target],
    };
  }
  const yaw = mp.turnY + 0.12;
  const dist = 0.87;
  return {
    fov: CAMERA_PRESETS.portrait.fov,
    position: [
      Math.sin(yaw) * dist,
      CAMERA_PRESETS.portrait.position[1] + mp.riderY,
      mp.riderZ + Math.cos(yaw) * dist,
    ],
    target: [0, CAMERA_PRESETS.portrait.target[1] + mp.riderY, mp.riderZ],
  };
}

function applyCameraPreset(
  camera: THREE.PerspectiveCamera,
  controls: OrbitControls | null,
  focus: "full" | "portrait",
  mountId: string = "none",
  stagePose: AvatarStagePose = "standing"
): void {
  const isThrone = stagePose === "throne";
  const isMounted =
    !isThrone && Boolean(mountId && mountId !== "none" && MOUNT_PROFILES[mountId]);
  const preset =
    focus === "portrait"
      ? resolvePortraitCameraCoords(isThrone ? "none" : mountId)
      : isThrone
        ? CAMERA_PRESETS.throneFull
        : isMounted
          ? CAMERA_PRESETS.mountedFull
          : CAMERA_PRESETS.full;
  camera.fov = preset.fov;
  camera.position.set(
    preset.position[0],
    preset.position[1],
    preset.position[2]
  );
  if (controls) {
    controls.target.set(preset.target[0], preset.target[1], preset.target[2]);
    controls.update();
  } else {
    camera.lookAt(preset.target[0], preset.target[1], preset.target[2]);
  }
  camera.updateProjectionMatrix();
}

export const Avatar3DCanvas = forwardRef<
  Avatar3DCanvasHandle,
  Avatar3DCanvasProps
>(function Avatar3DCanvas(
  {
    config,
    mode = "studio",
    cameraFocus = "full",
    stagePose = "standing",
    interactive = false,
    className,
    backgroundMode,
    username,
    fallbackSize,
    fallbackTestId = "player-avatar",
    onReady,
    activeEmote = null,
    syncedAngles = null,
    onOrbitChange,
  },
  ref
) {
  const rawResolved = resolveAvatarConfig(config, username);
  const resolvedKey = JSON.stringify(rawResolved);
  // Stabilize resolved reference by content so API polls passing fresh config objects never abort GLB loads.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const resolved = useMemo(() => rawResolved, [resolvedKey]);

  const effectiveBgMode =
    backgroundMode ?? (mode === "hero" ? "transparent" : "themed");
  const bgSwatches = useMemo(
    () => resolved.background === "plain" && resolved.colors.background
      ? { primary: resolved.colors.background, secondary: resolved.colors.background }
      : getBackgroundSwatches(resolved.background),
    [resolved.background, resolved.colors.background]
  );

  const [webglFailed, setWebglFailed] = useState(() => !isWebGLSupported());
  const [contextGeneration, setContextGeneration] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const rigRef = useRef<AvatarRigInstance | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onOrbitChangeRef = useRef(onOrbitChange);
  onOrbitChangeRef.current = onOrbitChange;
  const latestResolvedRef = useRef(resolved);
  latestResolvedRef.current = resolved;

  const activeRigEmoteRef = useRef<ActiveRigEmote | null>(null);
  const emoteBurstGroupRef = useRef<THREE.Group | null>(null);
  const lastEmoteNonceRef = useRef<number>(-1);
  const syncedAnglesRef = useRef<{ yaw: number; pitch: number } | null>(null);
  const isLocalDraggingRef = useRef<boolean>(false);

  const loadedModelKeyRef = useRef<string>("");
  const lastFaceKeyRef = useRef<string>("");
  const lastAuraRef = useRef<string>("");
  const hasSignaledReadyRef = useRef<boolean>(false);

  const modelSignature = useMemo(
    () =>
      `${stagePose}::` +
      getResolvedModelAssignments(resolved)
        .map((a) => `${a.slot}:${a.modelPath}`)
        .join("|"),
    [resolved, stagePose]
  );

  const faceSignature = `${stagePose}|${resolved.eyeStyle}|${resolved.browStyle}|${resolved.noseStyle}|${resolved.mouthStyle}|${resolved.bodyType}`;

  useImperativeHandle(
    ref,
    () => ({
      capturePortraitSnapshot: () => {
        const renderer = rendererRef.current;
        const scene = sceneRef.current;
        const camera = cameraRef.current;
        if (webglFailed || !renderer || !scene || !camera) {
          return null;
        }

        const prevSize = new THREE.Vector2();
        renderer.getSize(prevSize);
        const prevPixelRatio = renderer.getPixelRatio();
        const prevAspect = camera.aspect;
        const prevFov = camera.fov;
        const prevPos = camera.position.clone();
        const prevQuat = camera.quaternion.clone();
        const prevBackground = scene.background;

        try {
          const portraitPreset = resolvePortraitCameraCoords(resolved.mount);
          camera.fov = portraitPreset.fov;
          camera.aspect = 1;
          camera.position.set(
            portraitPreset.position[0],
            portraitPreset.position[1],
            portraitPreset.position[2]
          );
          camera.lookAt(
            portraitPreset.target[0],
            portraitPreset.target[1],
            portraitPreset.target[2]
          );
          camera.updateProjectionMatrix();

          scene.background = new THREE.Color(bgSwatches.secondary);
          renderer.setPixelRatio(1);
          renderer.setSize(256, 256, false);
          renderer.render(scene, camera);

          const canvas = renderer.domElement;
          let dataUrl = canvas.toDataURL("image/webp", 0.86);
          if (dataUrl.length > MAX_PORTRAIT_SNAPSHOT_CHARS) {
            dataUrl = canvas.toDataURL("image/webp", 0.72);
          }
          if (
            !dataUrl ||
            dataUrl.length > MAX_PORTRAIT_SNAPSHOT_CHARS ||
            !dataUrl.startsWith("data:image/")
          ) {
            const pngFallback = canvas.toDataURL("image/png");
            if (pngFallback && pngFallback.length <= MAX_PORTRAIT_SNAPSHOT_CHARS) {
              dataUrl = pngFallback;
            }
          }

          return dataUrl && dataUrl.length <= MAX_PORTRAIT_SNAPSHOT_CHARS
            ? dataUrl
            : null;
        } catch {
          return null;
        } finally {
          camera.fov = prevFov;
          camera.aspect = prevAspect;
          camera.position.copy(prevPos);
          camera.quaternion.copy(prevQuat);
          camera.updateProjectionMatrix();
          scene.background = prevBackground;
          renderer.setPixelRatio(prevPixelRatio);
          renderer.setSize(
            Math.max(1, prevSize.x),
            Math.max(1, prevSize.y),
            false
          );
          renderer.render(scene, camera);
        }
      },
    }),
    [webglFailed, bgSwatches.secondary, resolved.mount]
  );

  // Initialize Three.js WebGLRenderer, Scene, Lights, Camera, Controls, RAF, ResizeObserver
  useEffect(() => {
    if (webglFailed) return;
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(container.clientWidth || 320, 64);
    const height = Math.max(container.clientHeight || 320, 64);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.className = "avatar-3d-canvas__viewport";

    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const lights = createStudioLights();
    scene.add(lights);

    const rig = createAvatarRig();
    scene.add(rig.root);

    const camera = new THREE.PerspectiveCamera(
      CAMERA_PRESETS[cameraFocus].fov,
      width / height,
      0.1,
      50
    );

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 0.7;
    controls.maxDistance = 6.2;
    controls.minPolarAngle = Math.PI * 0.22;
    controls.maxPolarAngle = Math.PI * 0.52;
    controls.enableZoom = interactive && mode === "studio";
    controls.enabled = interactive;
    applyCameraPreset(camera, controls, cameraFocus, resolved.mount, stagePose);

    rendererRef.current = renderer;
    sceneRef.current = scene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    rigRef.current = rig;
    loadedModelKeyRef.current = "";
    lastFaceKeyRef.current = "";
    lastAuraRef.current = "";
    hasSignaledReadyRef.current = false;

    let contextLostTimer: ReturnType<typeof setTimeout> | null = null;
    const handleContextLost = (event: Event) => {
      event.preventDefault();
      loadedModelKeyRef.current = "";
      if (contextLostTimer) clearTimeout(contextLostTimer);
      // If the browser doesn't restore the WebGL context promptly, fall back to crisp 2D avatar instead of staying blank.
      contextLostTimer = setTimeout(() => {
        setWebglFailed(true);
      }, 1500);
    };
    const handleContextRestored = () => {
      if (contextLostTimer) {
        clearTimeout(contextLostTimer);
        contextLostTimer = null;
      }
      loadedModelKeyRef.current = "";
      lastFaceKeyRef.current = "";
      lastAuraRef.current = "";
      setContextGeneration((g) => g + 1);
    };
    renderer.domElement.addEventListener("webglcontextlost", handleContextLost);
    renderer.domElement.addEventListener(
      "webglcontextrestored",
      handleContextRestored
    );

    const handleResize = () => {
      const nextW = Math.max(container.clientWidth || 320, 64);
      const nextH = Math.max(container.clientHeight || 320, 64);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(nextW, nextH, false);
    };

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(handleResize)
        : null;
    resizeObserver?.observe(container);

    const controlsWithEvents = controls as OrbitControls & {
      addEventListener?: (type: string, listener: () => void) => void;
      removeEventListener?: (type: string, listener: () => void) => void;
    };
    const emitCurrentOrbitAngles = () => {
      if (!onOrbitChangeRef.current) return;
      const offset = new THREE.Vector3().subVectors(
        camera.position,
        controls.target
      );
      if (offset.lengthSq() < 1e-6) return;
      const spherical = new THREE.Spherical().setFromVector3(offset);
      onOrbitChangeRef.current({
        yaw: spherical.theta,
        pitch: spherical.phi,
      });
    };
    const handleControlStart = () => {
      isLocalDraggingRef.current = true;
      syncedAnglesRef.current = null;
    };
    const handleControlChange = () => {
      if (isLocalDraggingRef.current) {
        emitCurrentOrbitAngles();
      }
    };
    const handleControlEnd = () => {
      if (isLocalDraggingRef.current) {
        emitCurrentOrbitAngles();
        isLocalDraggingRef.current = false;
      }
    };
    controlsWithEvents.addEventListener?.("start", handleControlStart);
    controlsWithEvents.addEventListener?.("change", handleControlChange);
    controlsWithEvents.addEventListener?.("end", handleControlEnd);

    let rafId = 0;
    const startMs = performance.now();
    const syncOffsetVec = new THREE.Vector3();
    const syncSpherical = new THREE.Spherical();
    const animate = (nowMs: number) => {
      rafId = requestAnimationFrame(animate);
      const elapsedSeconds = (nowMs - startMs) / 1000;
      updateAvatarAnimation(rig, elapsedSeconds);
      if (activeRigEmoteRef.current) {
        const currentEmote = activeRigEmoteRef.current;
        const stillActive = applyRigEmoteAnimation(rig, currentEmote, nowMs);
        const burst = emoteBurstGroupRef.current;
        if (stillActive) {
          if (burst) {
            const eMs = Math.max(0, nowMs - currentEmote.startedAtMs);
            updateEmoteBurstEffect(
              burst,
              eMs / 1000,
              Math.min(1, eMs / currentEmote.durationMs)
            );
          }
        } else {
          if (burst) {
            burst.parent?.remove(burst);
            disposeObjectTree(burst);
            emoteBurstGroupRef.current = null;
          }
          activeRigEmoteRef.current = null;
        }
      }
      if (syncedAnglesRef.current && !isLocalDraggingRef.current) {
        const targetAngles = syncedAnglesRef.current;
        syncOffsetVec.subVectors(camera.position, controls.target);
        if (syncOffsetVec.lengthSq() > 1e-6) {
          syncSpherical.setFromVector3(syncOffsetVec);
          const yawDiff = Math.atan2(
            Math.sin(targetAngles.yaw - syncSpherical.theta),
            Math.cos(targetAngles.yaw - syncSpherical.theta)
          );
          const pitchDiff = targetAngles.pitch - syncSpherical.phi;
          if (Math.abs(yawDiff) < 0.002 && Math.abs(pitchDiff) < 0.002) {
            syncSpherical.theta = targetAngles.yaw;
            syncSpherical.phi = targetAngles.pitch;
            syncedAnglesRef.current = null;
          } else {
            syncSpherical.theta += yawDiff * 0.22;
            syncSpherical.phi += pitchDiff * 0.22;
          }
          syncSpherical.makeSafe();
          syncOffsetVec.setFromSpherical(syncSpherical);
          camera.position.copy(controls.target).add(syncOffsetVec);
          camera.lookAt(controls.target);
        }
      } else if (controls.enabled) {
        controls.update();
      }
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      if (contextLostTimer) clearTimeout(contextLostTimer);
      controlsWithEvents.removeEventListener?.("start", handleControlStart);
      controlsWithEvents.removeEventListener?.("change", handleControlChange);
      controlsWithEvents.removeEventListener?.("end", handleControlEnd);
      renderer.domElement.removeEventListener(
        "webglcontextlost",
        handleContextLost
      );
      renderer.domElement.removeEventListener(
        "webglcontextrestored",
        handleContextRestored
      );
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      if (emoteBurstGroupRef.current) {
        emoteBurstGroupRef.current.parent?.remove(emoteBurstGroupRef.current);
        disposeObjectTree(emoteBurstGroupRef.current);
        emoteBurstGroupRef.current = null;
      }
      activeRigEmoteRef.current = null;
      controls.dispose();
      disposeObjectTree(rig.root);
      disposeObjectTree(lights);
      scene.clear();
      renderer.dispose();
      (
        renderer as THREE.WebGLRenderer & { forceContextLoss?: () => void }
      ).forceContextLoss?.();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      rigRef.current = null;
      loadedModelKeyRef.current = "";
    };
  }, [webglFailed]);

  // Update camera focus & interactivity without destroying WebGLRenderer
  useEffect(() => {
    const camera = cameraRef.current;
    const controls = controlsRef.current;
    if (!camera || !controls) return;
    controls.enabled = interactive;
    controls.enableZoom = interactive && mode === "studio";
    applyCameraPreset(camera, controls, cameraFocus, resolved.mount, stagePose);
  }, [cameraFocus, interactive, mode, resolved.mount, stagePose, contextGeneration]);

  // Apply remote synced camera orbit angles smoothly when received over Realtime
  useEffect(() => {
    if (!syncedAngles) return;
    if (isLocalDraggingRef.current) return;
    syncedAnglesRef.current = {
      yaw: syncedAngles.yaw,
      pitch: syncedAngles.pitch,
    };
  }, [syncedAngles?.yaw, syncedAngles?.pitch, syncedAngles?.ts]);

  // Trigger 3D emote animation + particle burst when activeEmote nonce increments
  useEffect(() => {
    if (!activeEmote) return;
    if (activeEmote.nonce === lastEmoteNonceRef.current) return;
    lastEmoteNonceRef.current = activeEmote.nonce;

    const def = STAGE_EMOTE_MAP[activeEmote.id];
    if (!def) return;

    activeRigEmoteRef.current = {
      id: activeEmote.id,
      startedAtMs: performance.now(),
      durationMs:
        activeEmote.role === "target"
          ? Math.max(1700, def.durationMs - 450)
          : def.durationMs,
      role: activeEmote.role ?? "sender",
      aimDirection: activeEmote.aimDirection ?? 0,
    };

    const rig = rigRef.current;
    if (rig && !webglFailed) {
      if (emoteBurstGroupRef.current) {
        emoteBurstGroupRef.current.parent?.remove(emoteBurstGroupRef.current);
        disposeObjectTree(emoteBurstGroupRef.current);
        emoteBurstGroupRef.current = null;
      }
      const burst = createEmoteBurstEffect(activeEmote.id, {
        role: activeEmote.role ?? "sender",
        aimDirection: activeEmote.aimDirection ?? 0,
      });
      rig.root.add(burst);
      emoteBurstGroupRef.current = burst;
    }
  }, [
    activeEmote?.id,
    activeEmote?.nonce,
    activeEmote?.role,
    activeEmote?.aimDirection,
    webglFailed,
  ]);

  // Load/swap modular 3D GLB meshes ONLY when modelSignature/stagePose/context actually changes.
  // Crucially, mark loadedModelKeyRef ONLY after populateAvatarRig finishes without abort so an
  // aborted load (e.g. from a mid-load poll or StrictMode remount) can never leave an empty rig.
  useEffect(() => {
    const rig = rigRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (webglFailed || !rig) return;
    if (loadedModelKeyRef.current === modelSignature) return;

    const controller = new AbortController();

    populateAvatarRig(rig, latestResolvedRef.current, {
      signal: controller.signal,
      stagePose,
    })
      .then(() => {
        if (controller.signal.aborted) return;
        const latest = latestResolvedRef.current;
        const expectedAssignments = getResolvedModelAssignments(latest).filter(
          (entry) => !(stagePose === "throne" && entry.slot === "mount")
        );
        const hasLoadedGlbPart =
          rig.sockets.socket_torso.children.length > 0 ||
          rig.sockets.socket_legs.children.length > 0 ||
          rig.sockets.socket_cape.children.length > 0 ||
          rig.sockets.socket_pedestal.children.length > 0 ||
          rig.sockets.socket_head.children.some((child) => child !== rig.faceSlot) ||
          rig.fitWrappers.handPropFit.children.length > 0 ||
          rig.fitWrappers.backPropFit.children.length > 0 ||
          rig.fitWrappers.petFit.children.length > 0;
        if (expectedAssignments.length > 0 && !hasLoadedGlbPart) {
          loadedModelKeyRef.current = "";
          setWebglFailed(true);
          return;
        }
        loadedModelKeyRef.current = modelSignature;
        rig.stagePose = stagePose;
        updateAvatarBodyProportions(rig, latest.bodyType);
        updateAvatarFacialFeatures(rig, latest);
        applyAvatarCombinationAndPose(rig, latest);
        const latestFaceSig = `${stagePose}|${latest.eyeStyle}|${latest.browStyle}|${latest.noseStyle}|${latest.mouthStyle}|${latest.bodyType}`;
        lastFaceKeyRef.current = latestFaceSig;
        clearGroupChildren(rig.auraSlot);
        const effectiveAura =
          stagePose === "throne" && (!latest.aura || latest.aura === "none")
            ? "sun_motes"
            : latest.aura;
        const auraEffect = createAuraEffect(effectiveAura);
        if (auraEffect) {
          rig.auraSlot.add(auraEffect);
        }
        lastAuraRef.current = latest.aura;
        applyAvatarMaterials(rig.root, latest.colors);
        if (renderer && scene && camera) {
          renderer.render(scene, camera);
        }
        if (!hasSignaledReadyRef.current) {
          hasSignaledReadyRef.current = true;
          onReadyRef.current?.();
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        loadedModelKeyRef.current = "";
        console.warn("[avatar3d] Failed to populate avatar rig:", err);
      });

    return () => {
      controller.abort();
    };
  }, [webglFailed, modelSignature, stagePose, contextGeneration]);

  // Fast in-place updates for colors, facial features, body proportions, and aura once models are loaded
  useEffect(() => {
    const rig = rigRef.current;
    const renderer = rendererRef.current;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    if (webglFailed || !rig) return;
    if (loadedModelKeyRef.current !== modelSignature) return;

    const faceChanged = lastFaceKeyRef.current !== faceSignature;
    const auraChanged = lastAuraRef.current !== resolved.aura;

    rig.stagePose = stagePose;
    if (faceChanged) {
      updateAvatarBodyProportions(rig, resolved.bodyType);
      updateAvatarFacialFeatures(rig, resolved);
      applyAvatarCombinationAndPose(rig, resolved);
      lastFaceKeyRef.current = faceSignature;
    }
    if (auraChanged) {
      clearGroupChildren(rig.auraSlot);
      const effectiveAura =
        stagePose === "throne" && (!resolved.aura || resolved.aura === "none")
          ? "sun_motes"
          : resolved.aura;
      const auraEffect = createAuraEffect(effectiveAura);
      if (auraEffect) {
        rig.auraSlot.add(auraEffect);
      }
      lastAuraRef.current = resolved.aura;
    }
    applyAvatarMaterials(rig.root, resolved.colors);
    if (renderer && scene && camera) {
      renderer.render(scene, camera);
    }
    if (!hasSignaledReadyRef.current) {
      hasSignaledReadyRef.current = true;
      onReadyRef.current?.();
    }
  }, [webglFailed, resolved, modelSignature, faceSignature, stagePose, contextGeneration]);

  const computedFallbackSize =
    fallbackSize ?? (mode === "card" ? 84 : mode === "hero" ? 136 : 160);

  const themedStyle =
    effectiveBgMode === "themed"
      ? ({
          "--avatar-bg-primary": bgSwatches.primary,
          "--avatar-bg-secondary": bgSwatches.secondary,
          ...(resolved.background === "plain"
            ? { "--avatar-bg-edge": "color-mix(in srgb, var(--avatar-bg-primary), black 55%)" }
            : {}),
        } as CSSProperties)
      : undefined;

  if (webglFailed) {
    return (
      <div
        className={cn(
          "avatar-3d-canvas",
          "avatar-3d-canvas--fallback",
          `avatar-3d-canvas--${mode}`,
          `avatar-3d-canvas--bg-${effectiveBgMode}`,
          className
        )}
        style={themedStyle}
        data-testid="avatar-3d-fallback"
      >
        {effectiveBgMode === "themed" && resolved.background !== "plain" && <AvatarStageBackdrop theme={resolved.background} />}
        <div className="avatar-3d-canvas__fallback-content">
        <PlayerAvatar
          config={resolved}
          username={username}
          size={computedFallbackSize}
          fullBody={cameraFocus === "full"}
          onThrone={stagePose === "throne"}
          testId={fallbackTestId}
        />
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={cn(
        "avatar-3d-canvas",
        `avatar-3d-canvas--${mode}`,
        `avatar-3d-canvas--bg-${effectiveBgMode}`,
        { "avatar-3d-canvas--interactive": interactive },
        className
      )}
      style={themedStyle}
      data-testid="avatar-3d-canvas"
    >
      {effectiveBgMode === "themed" && resolved.background !== "plain" && <AvatarStageBackdrop theme={resolved.background} />}
    </div>
  );
});

export { clearAvatarGltfCache };
export default Avatar3DCanvas;
