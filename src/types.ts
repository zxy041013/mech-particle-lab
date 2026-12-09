export const MAX_PART_MATRICES = 32;

export type GestureName =
  | 'NONE'
  | 'FIST'
  | 'OPEN_PALM'
  | 'SNAP'
  | 'BACKHAND'
  | 'TWO_HANDS'
  | 'POINT'
  /** 👌 thumb + index pinched, other fingers open: drag to rotate */
  | 'PINCH_ROTATE'
  /** ✌️ index + middle up, ring + pinky folded: move up / down to zoom */
  | 'V_ZOOM';

export type ShowcaseMode = 'assembled' | 'exploded' | 'slow_explain';

export type MotionType = 'static' | 'spin' | 'reciprocate' | 'oscillate';
export type MotionAxis = 'x' | 'y' | 'z';

export interface PartMotionSpec {
  type: MotionType;
  axis?: MotionAxis;
  speed?: number;
  amplitude?: number;
  phase?: number;
  direction?: 1 | -1;
}

export interface PartSpecItem {
  label: string;
  value: string;
}

export interface MechanicalPartMeta {
  /** Logical callout/card id (0..N-1) */
  id: number;
  /** Which GPU partMatrix indices belong to this logical part (for highlighting) */
  matrixIndices: number[];
  /** Primary matrix index used to project the 3D callout anchor */
  anchorMatrixIndex: number;
  /** Anchor offset in that part's local coordinate space */
  anchorLocalPos: [number, number, number];
  /** Preferred 2D label offset direction hint (x: -1 left | +1 right, y bias) */
  labelHint: [number, number];
  name: string;
  enName: string;
  shortTag: string;
  accentColor: string;
  principle: string;
  formula: string;
  specs: PartSpecItem[];
  courses: string[];
  motion?: PartMotionSpec;
}

export interface ParticleGeometryData {
  /** Packed per-particle static attributes:
   *  localPos (3) + explodeOffset (3) + targetColor (3) + partMeta (2: matrixIdx, sizeMult)
   *  = 11 floats per particle
   */
  data: Float32Array;
  particleCount: number;
}

export interface MechanicalModelDef {
  id: string;
  name: string;
  category: string;
  pipeline: string;
  defaultYaw: number;
  defaultPitch: number;
  defaultZoom: number;
  isCustom?: boolean;
  /** True when an imported model was a single welded topological shell (uses particle cloud disperse) */
  isSingleShellFallback?: boolean;
  sourceFormat?: string;
  accentDot?: string;
  parts: MechanicalPartMeta[];
  /** Generate or return 200k particle static buffer */
  buildParticles: (count: number) => ParticleGeometryData;
  /** Fill up to 32 4x4 column-major matrices (length = 32 * 16 = 512 floats) */
  updateKinematics: (
    timeSec: number,
    explode: number,
    outMatrices: Float32Array
  ) => void;
}

export interface ManifestPartEntry {
  meshName: string;
  name: string;
  enName?: string;
  shortTag?: string;
  accentColor?: string;
  explodeOffset?: [number, number, number];
  principle?: string;
  formula?: string;
  specs?: PartSpecItem[];
  courses?: string[];
  motion?: PartMotionSpec;
}

export interface MechLabManifest {
  schemaVersion: 1;
  id?: string;
  name: string;
  category?: string;
  pipeline?: string;
  modelFile?: string;
  defaultYaw?: number;
  defaultPitch?: number;
  defaultZoom?: number;
  parts: ManifestPartEntry[];
}

export interface GestureConfig {
  fistThreshold: number;
  openThreshold: number;
  snapPinchDist: number;
  snapVelocity: number;
  holdMs: number;
  kinematicSpeed: number;
  cameraOpacity: number;
  particleCount: number;
}

export interface HandLandmarkPoint {
  x: number;
  y: number;
  z: number;
}

export interface TrackedHandFrame {
  handedness: 'Left' | 'Right';
  landmarks: HandLandmarkPoint[];
  openness: number;
  isBackhand: boolean;
  snapArmed: boolean;
  snapImpulse: number;
  palmCenter: { x: number; y: number };
}

export interface GestureFrameResult {
  hands: TrackedHandFrame[];
  activeGesture: GestureName;
  snapTriggered: boolean;
  opennessMeter: number;
  snapImpulseMeter: number;
  backhandMeter: number;
  twoHandScaleDelta: number;
  twoHandYawDelta: number;
  twoHandPitchDelta: number;
  singleHandOffset: { x: number; y: number } | null;
  /** Normalized [0..1] smoothed index fingertip cursor when in POINT aiming mode */
  pointerPos: { x: number; y: number } | null;
  /** Rising-edge instant click when pinching thumb + index while aiming */
  pointerPinchClick: boolean;
  /** 👌 PINCH_ROTATE: movement of the pinch point since the previous webcam frame (normalized, mirrored) */
  grabDelta: { x: number; y: number } | null;
  /** 👌 PINCH_ROTATE: current pinch point (normalized), for the on-screen grab cursor */
  grabPoint: { x: number; y: number } | null;
  /** ✌️ V_ZOOM: upward hand movement since the previous webcam frame (+ = zoom in) */
  zoomDelta: number;
  /** ✌️ V_ZOOM: current point between the two raised fingertips (normalized) */
  zoomPoint: { x: number; y: number } | null;
}

export const DEFAULT_GESTURE_CONFIG: GestureConfig = {
  fistThreshold: 0.34,
  openThreshold: 0.72,
  snapPinchDist: 0.30,
  snapVelocity: 1.55,
  holdMs: 120,
  kinematicSpeed: 1.0,
  cameraOpacity: 0.24,
  particleCount: 200000,
};
