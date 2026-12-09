import { GestureFrameResult, GestureName, HandLandmarkPoint, ShowcaseMode, TrackedHandFrame } from '../types';

export interface StoryboardCue {
  startSec: number;
  endSec: number;
  gestureIcon: string;
  gestureLabel: string;
  actionHint: string;
  modelIndex: number;
  mode: ShowcaseMode;
  spotlightPartId: number | null;
}

export const DOUYIN_DURATION_SEC = 30.0;

/**
 * Shared 30-second viral Douyin storyboard used by BOTH:
 * 1. The 21-keypoint Virtual Hand Choreographer (MP4 render & demo preview)
 * 2. The Real-Hand Director Teleprompter (when the user films with their own hand!)
 */
export const DOUYIN_STORYBOARD: StoryboardCue[] = [
  {
    startSec: 0.0,
    endSec: 3.0,
    gestureIcon: '✊',
    gestureLabel: '握拳 · 聚合',
    actionHint: '展示「行星齿轮减速器」精密啮合运转',
    modelIndex: 0,
    mode: 'assembled',
    spotlightPartId: null,
  },
  {
    startSec: 3.0,
    endSec: 7.5,
    gestureIcon: '🖐️',
    gestureLabel: '张开手 · 拆解',
    actionHint: '五指张开，瞬间展开分层爆炸视图',
    modelIndex: 0,
    mode: 'exploded',
    spotlightPartId: null,
  },
  {
    startSec: 7.5,
    endSec: 11.8,
    gestureIcon: '🤚',
    gestureLabel: '反手翻转 · 讲解',
    actionHint: '手背朝前微握，0.22× 慢速剖析「行星轮组」',
    modelIndex: 0,
    mode: 'slow_explain',
    spotlightPartId: 2,
  },
  {
    startSec: 11.8,
    endSec: 13.0,
    gestureIcon: '🫰',
    gestureLabel: '打响指 · 切换',
    actionHint: '打响指触发 20 万粒子涡旋切换「四缸内燃机」',
    modelIndex: 1,
    mode: 'assembled',
    spotlightPartId: null,
  },
  {
    startSec: 13.0,
    endSec: 16.2,
    gestureIcon: '✊',
    gestureLabel: '握拳 · 聚合',
    actionHint: '握拳加速展示 1-3-4-2 四缸活塞高速往复',
    modelIndex: 1,
    mode: 'assembled',
    spotlightPartId: null,
  },
  {
    startSec: 16.2,
    endSec: 20.5,
    gestureIcon: '🖐️',
    gestureLabel: '张开手 · 拆解',
    actionHint: '张手展开活塞/连杆/曲轴，剖析曲柄滑块原理',
    modelIndex: 1,
    mode: 'exploded',
    spotlightPartId: 2,
  },
  {
    startSec: 20.5,
    endSec: 21.7,
    gestureIcon: '🫰',
    gestureLabel: '打响指 · 切换',
    actionHint: '再次打响指，涡旋重组「六轴工业机械臂」',
    modelIndex: 2,
    mode: 'assembled',
    spotlightPartId: null,
  },
  {
    startSec: 21.7,
    endSec: 27.2,
    gestureIcon: '🙌',
    gestureLabel: '双手分合 · 拆解',
    actionHint: '双手入镜缩放旋转，拆解 J2 谐波减速关节',
    modelIndex: 2,
    mode: 'exploded',
    spotlightPartId: 2,
  },
  {
    startSec: 27.2,
    endSec: 30.0,
    gestureIcon: '✊',
    gestureLabel: '握拳 · 收尾定格',
    actionHint: '握拳聚合，六轴机械臂精密抓取定格收尾',
    modelIndex: 2,
    mode: 'assembled',
    spotlightPartId: null,
  },
];

export interface SnapRippleEffect {
  x: number;
  y: number;
  progress: number; // 0..1
}

export interface VirtualHandTick {
  gesture: GestureFrameResult;
  cue: StoryboardCue;
  snapRipple: SnapRippleEffect | null;
  cameraYawDelta: number;
  cameraPitchDelta: number;
  cameraZoomDelta: number;
  desiredModelIndex: number;
  desiredMode: ShowcaseMode;
  desiredSpotlightPartId: number | null;
  finished: boolean;
}

interface HandPoseParams {
  cx: number;
  cy: number;
  scale: number;
  handedness: 'Right' | 'Left';
  /** 0 = palm facing camera, PI = back-of-hand facing camera */
  flipY: number;
  tiltZ: number;
  pitchX: number;
  curls: [number, number, number, number, number]; // thumb, idx, mid, ring, pinky (0=open, 1=fist)
  spread: number;
  snapPinch: number;  // 0..1 brings thumb & middle into pinch
  snapPlunge: number; // 0..1 middle finger snaps downward into palm
  snapArmed: boolean;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Generates an anatomically proportioned 3D 21-point MediaPipe hand skeleton
 * projected into normalized screen coordinates [0..1], with realistic finger curl,
 * thumb opposition, 3D forearm roll (for backhand flip), and snap kinematics.
 */
function buildAnatomicalHand(p: HandPoseParams, aspect: number): HandLandmarkPoint[] {
  const pts3D: [number, number, number][] = new Array(21);
  // Right hand in mirrored selfie view: thumb points LEFT (-X), pinky RIGHT (+X)
  const s = p.handedness === 'Right' ? 1 : -1;

  // 0: Wrist
  pts3D[0] = [0, 0.56, 0];

  // Knuckle arch bases (MCPs for index=5, middle=9, ring=13, pinky=17)
  const fingerDefs: {
    baseIdx: number;
    mcp: [number, number, number];
    segs: [number, number, number];
    baseSplay: number;
    curl: number;
    extraPlunge: number;
  }[] = [
    {
      baseIdx: 5,
      mcp: [-0.30 * s, -0.28, 0.02],
      segs: [0.36, 0.25, 0.19],
      baseSplay: -0.26 * s,
      curl: p.curls[1],
      extraPlunge: 0,
    },
    {
      baseIdx: 9,
      mcp: [-0.07 * s, -0.34, 0.04],
      segs: [0.40, 0.27, 0.20],
      baseSplay: -0.04 * s,
      curl: p.curls[2],
      extraPlunge: p.snapPlunge,
    },
    {
      baseIdx: 13,
      mcp: [0.16 * s, -0.30, 0.02],
      segs: [0.37, 0.25, 0.19],
      baseSplay: 0.15 * s,
      curl: p.curls[3],
      extraPlunge: 0,
    },
    {
      baseIdx: 17,
      mcp: [0.36 * s, -0.20, -0.02],
      segs: [0.29, 0.20, 0.16],
      baseSplay: 0.34 * s,
      curl: p.curls[4],
      extraPlunge: 0,
    },
  ];

  // Compute 4 finger chains in local 3D hand space (+Y down, -Y up toward fingertips, +Z toward camera)
  for (const f of fingerDefs) {
    const [mx, my, mz] = f.mcp;
    pts3D[f.baseIdx] = [mx, my, mz];

    const splay = f.baseSplay * (0.28 + 0.72 * p.spread) * (1 - f.curl * 0.65);
    const sx = Math.sin(splay);
    const sy = -Math.cos(splay);

    const effectiveCurl = clamp01(f.curl + f.extraPlunge * 0.85);
    // Cumulative forward flexion angles (positive pitches finger forward +Z and downward +Y)
    const a1 = effectiveCurl * 1.42;
    const a2 = a1 + effectiveCurl * 1.48;
    const a3 = a2 + effectiveCurl * 0.92;
    const angles = [a1, a2, a3];

    let cx = mx, cy = my, cz = mz;
    for (let k = 0; k < 3; k++) {
      const len = f.segs[k];
      const ang = angles[k];
      const horiz = Math.cos(ang) * len;
      const dz = Math.sin(ang) * len;
      cx += sx * horiz;
      cy += sy * horiz;
      cz += dz;
      pts3D[f.baseIdx + k + 1] = [cx, cy, cz];
    }
  }

  // Thumb chain (1=CMC, 2=MCP, 3=IP, 4=TIP)
  const tc = p.curls[0];
  const sp = p.spread;
  pts3D[1] = [-0.26 * s, 0.28, 0.08];
  pts3D[2] = [lerp(-0.46, -0.34, tc) * s, lerp(0.06, 0.04, tc), lerp(0.14, 0.22, tc)];
  pts3D[3] = [
    lerp(-0.66 - 0.10 * sp, -0.16, tc) * s,
    lerp(-0.14, -0.05, tc),
    lerp(0.16, 0.30, tc),
  ];
  pts3D[4] = [
    lerp(-0.80 - 0.14 * sp, 0.04, tc) * s,
    lerp(-0.34, -0.08, tc),
    lerp(0.14, 0.30, tc),
  ];

  // Snap pinch coupling: pull thumb tip (4) & middle tip (12) tightly together with natural curve!
  if (p.snapPinch > 0.001) {
    const k = p.snapPinch;
    const meetX = -0.14 * s;
    const meetY = -0.52;
    const meetZ = 0.42;
    pts3D[4][0] = lerp(pts3D[4][0], meetX, k);
    pts3D[4][1] = lerp(pts3D[4][1], meetY, k);
    pts3D[4][2] = lerp(pts3D[4][2], meetZ, k);

    pts3D[12][0] = lerp(pts3D[12][0], meetX, k);
    pts3D[12][1] = lerp(pts3D[12][1], meetY, k);
    pts3D[12][2] = lerp(pts3D[12][2], meetZ, k);

    // Pull IP/DIP subtly toward pinch point for smooth anatomy
    pts3D[3][0] = lerp(pts3D[3][0], meetX - 0.14 * s, k * 0.65);
    pts3D[3][1] = lerp(pts3D[3][1], meetY + 0.16, k * 0.65);
    pts3D[11][0] = lerp(pts3D[11][0], meetX + 0.04 * s, k * 0.6);
    pts3D[11][1] = lerp(pts3D[11][1], meetY - 0.10, k * 0.6);
  }

  // Rotate all 21 points in 3D: RotY(flipY) -> RotX(pitchX) -> RotZ(tiltZ) -> perspective project
  const cyY = Math.cos(p.flipY), syY = Math.sin(p.flipY);
  const cxX = Math.cos(p.pitchX), sxX = Math.sin(p.pitchX);
  const czZ = Math.cos(p.tiltZ), szZ = Math.sin(p.tiltZ);

  const out: HandLandmarkPoint[] = new Array(21);
  for (let i = 0; i < 21; i++) {
    let [x, y, z] = pts3D[i];

    // 1. Forearm roll around Y (0 = palm facing camera, PI = backhand facing camera!)
    const x1 = x * cyY + z * syY;
    const z1 = -x * syY + z * cyY;
    x = x1; z = z1;

    // 2. Pitch around X
    const y2 = y * cxX - z * sxX;
    const z2 = y * sxX + z * cxX;
    y = y2; z = z2;

    // 3. Wrist tilt around Z
    const x3 = x * czZ - y * szZ;
    const y3 = x * szZ + y * czZ;
    x = x3; y = y3;

    // Subtle 3D perspective depth cue
    const persp = 1.0 / (1.0 - z * 0.24);
    out[i] = {
      x: p.cx + (x * p.scale * persp) / aspect,
      y: p.cy + y * p.scale * persp,
      z: -z * 0.12,
    };
  }
  return out;
}

export class VirtualHandChoreographer {
  public active = false;
  public elapsed = 0;
  private snap1Fired = false;
  private snap2Fired = false;
  private lastSnapTime = -10;
  private lastSnapPos: { x: number; y: number } = { x: 0.72, y: 0.56 };

  public start(): void {
    this.active = true;
    this.elapsed = 0;
    this.snap1Fired = false;
    this.snap2Fired = false;
    this.lastSnapTime = -10;
  }

  public stop(): void {
    this.active = false;
  }

  public getCueAt(t: number): StoryboardCue {
    for (const c of DOUYIN_STORYBOARD) {
      if (t >= c.startSec && t < c.endSec) return c;
    }
    return DOUYIN_STORYBOARD[DOUYIN_STORYBOARD.length - 1];
  }

  public tick(dt: number, aspect: number, loop = false): VirtualHandTick {
    this.elapsed += dt;
    let finished = false;
    if (this.elapsed >= DOUYIN_DURATION_SEC) {
      if (loop) {
        this.start();
      } else {
        this.elapsed = DOUYIN_DURATION_SEC;
        finished = true;
      }
    }

    const t = this.elapsed;
    const cue = this.getCueAt(t);

    // Smooth organic breathing hover motion for the virtual hand
    const hoverX = Math.sin(t * 1.4) * 0.012;
    const hoverY = Math.cos(t * 1.8) * 0.014;

    const hands: TrackedHandFrame[] = [];
    let activeGesture: GestureName = 'FIST';
    let snapTriggered = false;
    let opennessMeter = 0.15;
    let snapImpulseMeter = 0.0;
    let backhandMeter = 0.0;
    let cameraYawDelta = dt * 0.20;
    let cameraPitchDelta = 0;
    let cameraZoomDelta = 0;

    // Default right-hand pose resting comfortably in the lower-right foreground (like ice AI!)
    const rightPose: HandPoseParams = {
      cx: 0.73 + hoverX,
      cy: 0.66 + hoverY,
      scale: 0.255,
      handedness: 'Right',
      flipY: 0,
      tiltZ: -0.14 + Math.sin(t * 1.2) * 0.05,
      pitchX: 0.14,
      curls: [0.85, 0.92, 0.94, 0.95, 0.95],
      spread: 0.12,
      snapPinch: 0,
      snapPlunge: 0,
      snapArmed: false,
    };

    let showLeftHand = false;
    const leftPose: HandPoseParams = {
      cx: 0.34,
      cy: 0.66,
      scale: 0.24,
      handedness: 'Left',
      flipY: 0,
      tiltZ: 0.18,
      pitchX: 0.12,
      curls: [0.18, 0.12, 0.10, 0.14, 0.18],
      spread: 0.72,
      snapPinch: 0,
      snapPlunge: 0,
      snapArmed: false,
    };

    // --- 30-Second Keyframed Hand Choreography ---
    if (t < 3.0) {
      // 0.0 - 3.0s: Model 0 Planetary Gearbox — Fist Assembled
      const enter = smoothstep(0.0, 0.7, t);
      rightPose.cy = lerp(0.88, 0.68, enter) + hoverY;
      rightPose.curls = [0.86, 0.94, 0.96, 0.96, 0.95];
      activeGesture = 'FIST';
      opennessMeter = 0.16;
      cameraYawDelta = dt * 0.26;
    } else if (t < 7.5) {
      // 3.0 - 7.5s: Smooth bloom into Open Palm => Exploded Gearbox!
      const openK = smoothstep(3.0, 3.65, t);
      rightPose.cx = 0.74 + Math.sin((t - 3.0) * 0.9) * 0.025;
      rightPose.cy = 0.64 + hoverY;
      rightPose.curls = [
        lerp(0.86, 0.08, openK),
        lerp(0.94, 0.04, openK),
        lerp(0.96, 0.04, openK),
        lerp(0.96, 0.06, openK),
        lerp(0.95, 0.08, openK),
      ];
      rightPose.spread = lerp(0.12, 0.92, openK);
      rightPose.tiltZ = -0.10 + Math.sin((t - 3.0) * 1.1) * 0.08;
      activeGesture = 'OPEN_PALM';
      opennessMeter = lerp(0.18, 0.92, openK);
      cameraYawDelta = dt * 0.22;
    } else if (t < 11.8) {
      // 7.5 - 11.8s: Dramatic 180° 3D Wrist Flip => Backhand Slow Explain (0.22x)!
      const flipK = smoothstep(7.5, 8.25, t);
      rightPose.cx = 0.71 + hoverX;
      rightPose.cy = 0.68 + hoverY;
      rightPose.flipY = flipK * Math.PI; // Real 3D rotation to back-of-hand!
      rightPose.curls = [
        lerp(0.08, 0.62, flipK),
        lerp(0.04, 0.68, flipK),
        lerp(0.04, 0.72, flipK),
        lerp(0.06, 0.75, flipK),
        lerp(0.08, 0.76, flipK),
      ];
      rightPose.spread = lerp(0.92, 0.20, flipK);
      rightPose.tiltZ = lerp(-0.10, 0.14, flipK);
      activeGesture = 'BACKHAND';
      opennessMeter = lerp(0.90, 0.34, flipK);
      backhandMeter = flipK;
      cameraYawDelta = dt * 0.14;
    } else if (t < 13.0) {
      // 11.8 - 13.0s: SNAP #1 (Flip palm back + thumb/middle pinch + impulsive snap!)
      const unflip = 1 - smoothstep(11.6, 11.95, t);
      const pinchK = smoothstep(11.75, 11.98, t) * (1 - smoothstep(12.02, 12.14, t));
      const snapK = smoothstep(12.02, 12.18, t) * (1 - smoothstep(12.6, 12.95, t));

      rightPose.flipY = unflip * Math.PI;
      rightPose.cx = 0.72;
      rightPose.cy = 0.63 - snapK * 0.03;
      rightPose.curls = [0.22, 0.28, 0.30, 0.85, 0.88];
      rightPose.snapPinch = pinchK;
      rightPose.snapPlunge = snapK;
      rightPose.snapArmed = t >= 11.8 && t < 12.03;
      activeGesture = 'SNAP';
      opennessMeter = 0.42;
      snapImpulseMeter = snapK * 2.35;

      if (t >= 12.03 && !this.snap1Fired) {
        this.snap1Fired = true;
        snapTriggered = true;
        this.lastSnapTime = t;
      }
      cameraYawDelta = dt * 0.45;
    } else if (t < 16.2) {
      // 13.0 - 16.2s: Model 1 Inline-4 Engine — Fist Assembled (1-3-4-2 pumping!)
      const fistK = smoothstep(13.0, 13.45, t);
      rightPose.cx = 0.74 + hoverX;
      rightPose.cy = 0.68 + hoverY;
      rightPose.curls = [
        lerp(0.35, 0.88, fistK),
        lerp(0.45, 0.94, fistK),
        lerp(0.85, 0.96, fistK),
        0.95,
        0.95,
      ];
      activeGesture = 'FIST';
      opennessMeter = 0.16;
      cameraYawDelta = dt * 0.24;
    } else if (t < 20.5) {
      // 16.2 - 20.5s: Open Palm => Exploded Inline-4 + Piston Principle Card!
      const openK = smoothstep(16.2, 16.85, t);
      rightPose.cx = 0.72 + Math.sin((t - 16.2) * 0.8) * 0.02;
      rightPose.cy = 0.67 + hoverY;
      rightPose.curls = [
        lerp(0.88, 0.08, openK),
        lerp(0.94, 0.05, openK),
        lerp(0.96, 0.04, openK),
        lerp(0.95, 0.06, openK),
        lerp(0.95, 0.08, openK),
      ];
      rightPose.spread = lerp(0.14, 0.92, openK);
      activeGesture = 'OPEN_PALM';
      opennessMeter = lerp(0.18, 0.93, openK);
      cameraYawDelta = dt * 0.20;
    } else if (t < 21.7) {
      // 20.5 - 21.7s: SNAP #2 => Vortex morph to 6-Axis Robot Arm!
      const pinchK = smoothstep(20.45, 20.68, t) * (1 - smoothstep(20.72, 20.84, t));
      const snapK = smoothstep(20.72, 20.88, t) * (1 - smoothstep(21.3, 21.65, t));
      rightPose.cx = 0.72;
      rightPose.cy = 0.63 - snapK * 0.03;
      rightPose.curls = [0.22, 0.28, 0.30, 0.85, 0.88];
      rightPose.snapPinch = pinchK;
      rightPose.snapPlunge = snapK;
      rightPose.snapArmed = t >= 20.5 && t < 20.73;
      activeGesture = 'SNAP';
      opennessMeter = 0.42;
      snapImpulseMeter = snapK * 2.4;

      if (t >= 20.73 && !this.snap2Fired) {
        this.snap2Fired = true;
        snapTriggered = true;
        this.lastSnapTime = t;
      }
      cameraYawDelta = dt * 0.45;
    } else if (t < 27.2) {
      // 21.7 - 27.2s: Model 2 6-Axis Robot Arm — TWO HANDS Spread / Orbit / Explode!
      showLeftHand = true;
      const enterL = smoothstep(21.7, 22.4, t);
      const spreadWave = smoothstep(22.2, 24.4, t);
      const tiltWave = Math.sin((t - 22.0) * 1.05);

      // Left and right palms spread gracefully apart and tilt in tandem
      leftPose.cx = lerp(0.42, 0.34, spreadWave) + hoverX * 0.5;
      leftPose.cy = lerp(0.88, 0.66, enterL) - tiltWave * 0.035;
      leftPose.curls = [0.10, 0.06, 0.05, 0.08, 0.12];
      leftPose.spread = 0.88;
      leftPose.tiltZ = 0.22 + tiltWave * 0.10;

      rightPose.cx = lerp(0.62, 0.71, spreadWave) - hoverX * 0.5;
      rightPose.cy = 0.65 + tiltWave * 0.035;
      rightPose.curls = [0.10, 0.06, 0.05, 0.08, 0.12];
      rightPose.spread = 0.88;
      rightPose.tiltZ = -0.22 + tiltWave * 0.10;

      activeGesture = 'TWO_HANDS';
      opennessMeter = 0.90;
      cameraYawDelta = dt * (0.32 + tiltWave * 0.15);
      cameraZoomDelta = t < 24.4 ? -dt * 0.26 : dt * 0.12;
    } else {
      // 27.2 - 30.0s: Smooth Fist Finale (6-Axis Robot Arm snaps cleanly together!)
      const closeK = smoothstep(27.2, 27.85, t);
      rightPose.cx = 0.73 + hoverX;
      rightPose.cy = 0.68 + hoverY;
      rightPose.curls = [
        lerp(0.10, 0.88, closeK),
        lerp(0.06, 0.94, closeK),
        lerp(0.05, 0.96, closeK),
        lerp(0.08, 0.96, closeK),
        lerp(0.12, 0.95, closeK),
      ];
      rightPose.spread = lerp(0.88, 0.12, closeK);
      activeGesture = 'FIST';
      opennessMeter = lerp(0.90, 0.15, closeK);
      cameraYawDelta = dt * 0.18;
    }

    // Build 21-point landmarks for right hand (and left hand during TWO_HANDS)
    const rightLm = buildAnatomicalHand(rightPose, aspect);
    if (snapTriggered) {
      this.lastSnapPos = {
        x: (rightLm[4].x + rightLm[12].x) * 0.5,
        y: (rightLm[4].y + rightLm[12].y) * 0.5,
      };
    }

    hands.push({
      handedness: 'Right',
      landmarks: rightLm,
      openness: opennessMeter,
      isBackhand: backhandMeter > 0.35,
      snapArmed: rightPose.snapArmed,
      snapImpulse: snapImpulseMeter,
      palmCenter: { x: rightLm[9].x, y: rightLm[9].y },
    });

    if (showLeftHand) {
      const leftLm = buildAnatomicalHand(leftPose, aspect);
      hands.push({
        handedness: 'Left',
        landmarks: leftLm,
        openness: opennessMeter,
        isBackhand: false,
        snapArmed: false,
        snapImpulse: 0,
        palmCenter: { x: leftLm[9].x, y: leftLm[9].y },
      });
    }

    // Snap ripple lasts 0.65 seconds
    const sinceSnap = t - this.lastSnapTime;
    const snapRipple: SnapRippleEffect | null =
      sinceSnap >= 0 && sinceSnap <= 0.65
        ? { x: this.lastSnapPos.x, y: this.lastSnapPos.y, progress: sinceSnap / 0.65 }
        : null;

    return {
      gesture: {
        hands,
        activeGesture,
        snapTriggered,
        opennessMeter,
        snapImpulseMeter,
        backhandMeter,
        twoHandScaleDelta: 0,
        twoHandYawDelta: 0,
        twoHandPitchDelta: 0,
        singleHandOffset:
          hands.length === 1
            ? { x: (hands[0].palmCenter.x - 0.5) * 2, y: (hands[0].palmCenter.y - 0.5) * 2 }
            : null,
        pointerPos: null,
        pointerPinchClick: false,
        grabDelta: null,
        grabPoint: null,
        zoomDelta: 0,
        zoomPoint: null,
      },
      cue,
      snapRipple,
      cameraYawDelta,
      cameraPitchDelta,
      cameraZoomDelta,
      desiredModelIndex: cue.modelIndex,
      desiredMode: cue.mode,
      desiredSpotlightPartId: cue.spotlightPartId,
      finished,
    };
  }
}
