/**
 * MediaPipe hand tracking off the main thread.
 *
 * HandLandmarker.detectForVideo() blocks the thread that calls it (10–40 ms per webcam frame on
 * laptops, far more on weak GPUs). Called from the render loop it stalled every frame of the
 * 200k-particle renderer, which is why everything felt sluggish once gestures were switched on.
 * Here it runs in a module worker; the page sends ImageBitmaps and receives landmarks back.
 */
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

type InMessage =
  | { type: 'init'; wasmRoot: string; modelPath: string; delegate: 'GPU' | 'CPU' }
  | { type: 'frame'; bitmap: ImageBitmap; timestamp: number };

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<InMessage>) => void) | null;
  postMessage(message: unknown): void;
};

let landmarker: HandLandmarker | null = null;
let lastTimestamp = -1;

async function init(wasmRoot: string, modelPath: string, preferred: 'GPU' | 'CPU'): Promise<void> {
  // `true` selects vision_wasm_module_internal.js, the loader variant that works in module workers
  const fileset = await FilesetResolver.forVisionTasks(wasmRoot, true);
  const options = (delegate: 'GPU' | 'CPU') => ({
    baseOptions: { modelAssetPath: modelPath, delegate },
    runningMode: 'VIDEO' as const,
    numHands: 2,
    minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55,
    minTrackingConfidence: 0.5,
  });
  let delegate = preferred;
  try {
    landmarker = await HandLandmarker.createFromOptions(fileset, options(preferred));
  } catch {
    delegate = preferred === 'GPU' ? 'CPU' : 'GPU';
    landmarker = await HandLandmarker.createFromOptions(fileset, options(delegate));
  }
  ctx.postMessage({ type: 'ready', delegate });
}

ctx.onmessage = (e) => {
  const msg = e.data;
  if (msg.type === 'init') {
    init(msg.wasmRoot, msg.modelPath, msg.delegate).catch((err) => {
      ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    });
    return;
  }

  const { bitmap } = msg;
  // VIDEO mode requires strictly increasing timestamps
  const timestamp = Math.max(msg.timestamp, lastTimestamp + 0.001);
  lastTimestamp = timestamp;
  if (!landmarker) {
    bitmap.close();
    ctx.postMessage({ type: 'result', landmarks: [], handedness: [], detectMs: 0, timestamp });
    return;
  }

  const t0 = performance.now();
  let landmarks: { x: number; y: number; z: number }[][] = [];
  let handedness: string[] = [];
  try {
    const res = landmarker.detectForVideo(bitmap, timestamp);
    landmarks = (res.landmarks ?? []).map((hand) => hand.map((p) => ({ x: p.x, y: p.y, z: p.z })));
    handedness = (res.handedness ?? []).map((cats) => cats[0]?.categoryName ?? '');
  } catch {
    // A single failed frame must not stall the pipeline: answer with "no hands"
  } finally {
    bitmap.close();
  }
  ctx.postMessage({
    type: 'result',
    landmarks,
    handedness,
    detectMs: performance.now() - t0,
    timestamp,
  });
};
