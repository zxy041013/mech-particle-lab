import type { ParticleGeometryData } from '../types';

interface BuildResult {
  index: number;
  data: Float32Array;
  particleCount: number;
}

/**
 * Generate built-in model particles (by MECHANICAL_MODELS index) in a Web Worker.
 * `onReady` fires once per finished model; `onFailed` fires if the worker cannot run.
 * Returns false when workers are unavailable, so the caller can fall back to main-thread builds.
 */
export function prebuildBuiltinParticles(
  indices: number[],
  count: number,
  onReady: (index: number, geom: ParticleGeometryData) => void,
  onFailed: () => void
): boolean {
  if (indices.length === 0) return true;
  if (typeof Worker === 'undefined') return false;

  let worker: Worker;
  try {
    worker = new Worker(new URL('./particleBuilder.worker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return false;
  }

  let remaining = indices.length;
  worker.onmessage = (e: MessageEvent<BuildResult>) => {
    onReady(e.data.index, { data: e.data.data, particleCount: e.data.particleCount });
    remaining--;
    if (remaining <= 0) worker.terminate();
  };
  worker.onerror = (ev) => {
    ev.preventDefault();
    worker.terminate();
    onFailed();
  };

  for (const index of indices) {
    worker.postMessage({ index, count });
  }
  return true;
}
