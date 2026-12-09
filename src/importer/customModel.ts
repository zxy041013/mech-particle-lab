/**
 * Runtime side of custom (imported) models.
 *
 * Kept free of any three.js import on purpose: restoring saved models from IndexedDB at startup
 * only needs this file, so the heavy three.js parsers in modelImporter/meshSplitter can stay in a
 * lazily-loaded chunk that is fetched the first time the user actually imports a file.
 */
import { MechanicalModelDef, MechanicalPartMeta, PartMotionSpec } from '../types';
import {
  ENGINEERING_PALETTE_HEX,
  applyDeclarativePartMotion,
  sanitizeHexColor,
} from '../models/manifestSchema';

export interface CompiledPartRuntime {
  matrixIdx: number;
  pivot: [number, number, number];
  explodeVec: [number, number, number];
  motion?: PartMotionSpec;
}

export interface CompiledCustomModelRecord {
  id: string;
  name: string;
  category: string;
  pipeline: string;
  sourceFormat: string;
  isSingleShellFallback: boolean;
  defaultYaw: number;
  defaultPitch: number;
  defaultZoom: number;
  accentDot: string;
  parts: MechanicalPartMeta[];
  runtimeParts: CompiledPartRuntime[];
  particleBuffer: ArrayBuffer;
  particleCount: number;
  createdAt: number;
}

/**
 * Hydrate a CompiledCustomModelRecord (from fresh import or IndexedDB) into a live MechanicalModelDef.
 */
export function hydrateCustomModel(record: CompiledCustomModelRecord): MechanicalModelDef {
  const particleArray = new Float32Array(record.particleBuffer);
  const runtimes = record.runtimeParts;

  // Records saved by older versions were not color-validated: re-sanitize before they reach inline styles
  const parts = record.parts.map((p, i) => ({
    ...p,
    accentColor: sanitizeHexColor(
      p.accentColor,
      ENGINEERING_PALETTE_HEX[i % ENGINEERING_PALETTE_HEX.length]
    ),
  }));

  return {
    id: record.id,
    name: record.name,
    category: record.category,
    pipeline: record.pipeline,
    defaultYaw: record.defaultYaw,
    defaultPitch: record.defaultPitch,
    defaultZoom: record.defaultZoom,
    isCustom: true,
    isSingleShellFallback: record.isSingleShellFallback,
    sourceFormat: record.sourceFormat,
    accentDot: sanitizeHexColor(record.accentDot, parts[0]?.accentColor ?? '#38ebd6'),
    parts,
    buildParticles: () => ({
      data: particleArray,
      particleCount: record.particleCount,
    }),
    updateKinematics: (timeSec: number, explode: number, outMatrices: Float32Array) => {
      for (let i = 0; i < runtimes.length; i++) {
        const rp = runtimes[i];
        applyDeclarativePartMotion(
          outMatrices,
          rp.matrixIdx,
          rp.pivot,
          rp.explodeVec,
          explode,
          rp.motion,
          timeSec
        );
      }
    },
  };
}
