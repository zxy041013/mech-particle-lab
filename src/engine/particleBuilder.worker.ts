/**
 * Background generator for the built-in models' 200k-particle buffers.
 *
 * Each procedural model takes roughly 40–150 ms of pure CPU work to sample. Doing that for every
 * model on the main thread used to delay the first frame; now only the first model is built
 * up front and the rest are produced here and transferred back zero-copy.
 */
import { MECHANICAL_MODELS } from '../models';

interface BuildRequest {
  index: number;
  count: number;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<BuildRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const { index, count } = e.data;
  const model = MECHANICAL_MODELS[index];
  if (!model) return;
  const geom = model.buildParticles(count);
  ctx.postMessage(
    { index, data: geom.data, particleCount: geom.particleCount },
    [geom.data.buffer]
  );
};
