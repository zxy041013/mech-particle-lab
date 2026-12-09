import {
  ManifestPartEntry,
  MechLabManifest,
  MotionAxis,
  MotionType,
  PartMotionSpec,
} from '../types';
import {
  createMat4,
  multiplyMat4,
  setIdentity,
  setRotationX,
  setRotationY,
  setRotationZ,
  setTranslation,
} from '../math/mat4';

const VALID_MOTION_TYPES = new Set<MotionType>(['static', 'spin', 'reciprocate', 'oscillate']);
const VALID_AXES = new Set<MotionAxis>(['x', 'y', 'z']);

export const ENGINEERING_PALETTE_HEX = [
  '#58d5ff', // Ice cyan
  '#ffc848', // Engineering gold
  '#ff7a38', // Plasma coral-orange
  '#38ebd6', // Precision teal
  '#c285ff', // Servo violet
  '#82b8ff', // Machined steel blue
  '#f472b6', // Magenta actuator
  '#a3e635', // Instrument lime
  '#fbbf24', // Brass amber
  '#d9f0ff', // Bearing silver
  '#67e8f9', // Hologram aqua
  '#fb7185', // Thermal rose
];

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/**
 * Colors from imported manifests end up in inline styles (`--accent`, swatch background).
 * Only plain #rgb / #rrggbb is allowed so a crafted package cannot inject url(...) beacons.
 */
export function sanitizeHexColor(input: unknown, fallback: string): string {
  if (typeof input !== 'string') return fallback;
  const s = input.trim();
  return HEX_COLOR_RE.test(s) ? s : fallback;
}

export function hexToRGB(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return [0.35, 0.84, 1.0];
  }
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export function validateManifest(
  raw: unknown
):
  | { ok: true; manifest: MechLabManifest; warnings: string[] }
  | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['manifest 必须是一个 JSON 对象'] };
  }
  const obj = raw as Record<string, unknown>;

  if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
    warnings.push(`未识别的 schemaVersion=${String(obj.schemaVersion)}，将按 v1 解析`);
  }

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
  if (!name) {
    errors.push('缺少必填字段 name（模型中文名称）');
  }

  if (!Array.isArray(obj.parts) || obj.parts.length === 0) {
    errors.push('parts 必须为非空数组');
  }

  const normalizedParts: ManifestPartEntry[] = [];
  if (Array.isArray(obj.parts)) {
    obj.parts.forEach((p, idx) => {
      if (!p || typeof p !== 'object') {
        errors.push(`parts[${idx}] 必须是对象`);
        return;
      }
      const item = p as Record<string, unknown>;
      const meshName = typeof item.meshName === 'string' && item.meshName.trim()
        ? item.meshName.trim()
        : `Part_${idx + 1}`;
      const partName = typeof item.name === 'string' && item.name.trim()
        ? item.name.trim()
        : meshName;

      let explodeOffset: [number, number, number] | undefined;
      if (Array.isArray(item.explodeOffset) && item.explodeOffset.length === 3) {
        const nums = item.explodeOffset.map(Number);
        if (nums.every(Number.isFinite)) {
          explodeOffset = [nums[0], nums[1], nums[2]];
        } else {
          warnings.push(`parts[${idx}].explodeOffset 包含无效数值，将自动计算`);
        }
      }

      let motion: PartMotionSpec | undefined;
      if (item.motion && typeof item.motion === 'object') {
        const m = item.motion as Record<string, unknown>;
        const mType = typeof m.type === 'string' ? (m.type as MotionType) : 'static';
        if (!VALID_MOTION_TYPES.has(mType)) {
          warnings.push(`parts[${idx}].motion.type="${String(m.type)}" 无效，已回退为 static`);
        } else {
          const axis =
            typeof m.axis === 'string' && VALID_AXES.has(m.axis as MotionAxis)
              ? (m.axis as MotionAxis)
              : mType === 'reciprocate'
                ? 'y'
                : 'x';
          motion = {
            type: mType,
            axis,
            speed: Number.isFinite(Number(m.speed)) ? Number(m.speed) : 1.8,
            amplitude: Number.isFinite(Number(m.amplitude))
              ? Number(m.amplitude)
              : mType === 'oscillate'
                ? 0.45
                : 0.25,
            phase: Number.isFinite(Number(m.phase)) ? Number(m.phase) : 0,
            direction: m.direction === -1 ? -1 : 1,
          };
        }
      }

      const specs = Array.isArray(item.specs)
        ? item.specs
            .filter(
              (s): s is { label: string; value: string } =>
                Boolean(s && typeof s === 'object' && 'label' in s && 'value' in s)
            )
            .map((s) => ({ label: String(s.label), value: String(s.value) }))
        : undefined;

      const courses = Array.isArray(item.courses)
        ? item.courses.map((c) => String(c).trim()).filter(Boolean)
        : undefined;

      let accentColor: string | undefined;
      if (typeof item.accentColor === 'string' && item.accentColor.trim()) {
        accentColor = sanitizeHexColor(item.accentColor, '') || undefined;
        if (!accentColor) {
          warnings.push(`parts[${idx}].accentColor 不是 #RGB / #RRGGBB 颜色，已改用自动配色`);
        }
      }

      normalizedParts.push({
        meshName,
        name: partName,
        enName: typeof item.enName === 'string' ? item.enName.trim() : undefined,
        shortTag: typeof item.shortTag === 'string' ? item.shortTag.trim() : undefined,
        accentColor,
        explodeOffset,
        principle: typeof item.principle === 'string' ? item.principle.trim() : undefined,
        formula: typeof item.formula === 'string' ? item.formula.trim() : undefined,
        specs,
        courses,
        motion,
      });
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const manifest: MechLabManifest = {
    schemaVersion: 1,
    id: typeof obj.id === 'string' ? obj.id.trim() : undefined,
    name,
    category: typeof obj.category === 'string' ? obj.category.trim() : '自定义导入 · 机械装配',
    pipeline: typeof obj.pipeline === 'string' ? obj.pipeline.trim() : undefined,
    modelFile: typeof obj.modelFile === 'string' ? obj.modelFile.trim() : 'model.glb',
    defaultYaw: Number.isFinite(Number(obj.defaultYaw)) ? Number(obj.defaultYaw) : -0.45,
    defaultPitch: Number.isFinite(Number(obj.defaultPitch)) ? Number(obj.defaultPitch) : 0.24,
    defaultZoom: Number.isFinite(Number(obj.defaultZoom)) ? Number(obj.defaultZoom) : 6.2,
    parts: normalizedParts,
  };

  return { ok: true, manifest, warnings };
}

// Allocation-free scratch matrices for declarative part kinematics
const sTNeg = createMat4();
const sRot = createMat4();
const sTPos = createMat4();
const sTmp = createMat4();

/**
 * Evaluates a pivot-centered declarative kinematic transform:
 *   M = T(pivot + explodeVec * explode + recipVec) * R_axis(angle) * T(-pivot)
 */
export function applyDeclarativePartMotion(
  out: Float32Array,
  matrixIdx: number,
  pivot: [number, number, number],
  explodeVec: [number, number, number],
  explode: number,
  motion: PartMotionSpec | undefined,
  timeSec: number
): void {
  const offset = matrixIdx * 16;
  let tx = explodeVec[0] * explode;
  let ty = explodeVec[1] * explode;
  let tz = explodeVec[2] * explode;

  if (!motion || motion.type === 'static') {
    setTranslation(out, tx, ty, tz, offset);
    return;
  }

  const axis = motion.axis ?? (motion.type === 'reciprocate' ? 'y' : 'x');
  const speed = motion.speed ?? 1.8;
  const phase = motion.phase ?? 0;
  const dir = motion.direction ?? 1;

  if (motion.type === 'reciprocate') {
    const amp = motion.amplitude ?? 0.24;
    const disp = Math.sin(timeSec * speed + phase) * amp * dir;
    if (axis === 'x') tx += disp;
    else if (axis === 'y') ty += disp;
    else tz += disp;
    setTranslation(out, tx, ty, tz, offset);
    return;
  }

  let angle = 0;
  if (motion.type === 'spin') {
    angle = (timeSec * speed + phase) * dir;
  } else if (motion.type === 'oscillate') {
    const amp = motion.amplitude ?? 0.45;
    angle = Math.sin(timeSec * speed + phase) * amp * dir;
  }

  setTranslation(sTNeg, -pivot[0], -pivot[1], -pivot[2]);
  if (axis === 'x') setRotationX(sRot, angle);
  else if (axis === 'y') setRotationY(sRot, angle);
  else setRotationZ(sRot, angle);
  setTranslation(sTPos, pivot[0] + tx, pivot[1] + ty, pivot[2] + tz);

  multiplyMat4(sTmp, sRot, sTNeg);
  multiplyMat4(out, sTPos, sTmp, offset, 0, 0);
}

export function resetAllPartMatrices(out: Float32Array, count: number): void {
  for (let k = 0; k < count; k++) {
    setIdentity(out, k * 16);
  }
}
