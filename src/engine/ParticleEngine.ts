/** Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab) | SPDX-License-Identifier: AGPL-3.0-or-later */
import { MAX_PART_MATRICES, MechanicalModelDef, ParticleGeometryData } from '../types';
import {
  copyMat4,
  createMat4,
  multiplyMat4,
  projectToScreen,
  setIdentity,
  setLookAt,
  setPerspective,
  setRotationX,
  setRotationY,
  setTranslation,
  transformPointMat4,
} from '../math/mat4';
import { PARTICLE_STRIDE } from '../models/primitives';

const MAX_PARTICLES = 200000;
const DYNAMIC_STRIDE = 11; // pos(3) + vel(3) + color(3) + sizeSeed(2)

export type ParticleRenderMode = 'crisp' | 'blueprint' | 'nebula';

const UPDATE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_vel;
layout(location = 2) in vec3 a_color;
layout(location = 3) in vec2 a_sizeSeed;

layout(location = 4) in vec3 a_localPos;
layout(location = 5) in vec3 a_explodeOffset;
layout(location = 6) in vec3 a_targetColor;
layout(location = 7) in vec2 a_partMeta;

uniform mat4 u_partMatrices[${MAX_PART_MATRICES}];
uniform float u_dt;
uniform float u_time;
uniform float u_explode;
uniform float u_morphPulse;
uniform float u_shimmerScale;
uniform vec3 u_handWorld;
uniform float u_handStrength;

out vec3 v_pos;
out vec3 v_vel;
out vec3 v_color;
out vec2 v_sizeSeed;

void main() {
  int idx = clamp(int(a_partMeta.x + 0.5), 0, ${MAX_PART_MATRICES - 1});
  float seed = a_sizeSeed.y;

  // Exact rigid/kinematic part transform + per-particle explode offset
  vec3 target = (u_partMatrices[idx] * vec4(a_localPos, 1.0)).xyz + a_explodeOffset * u_explode;

  // Subtle breathing shimmer (greatly reduced in Crisp/Blueprint CAD modes for razor-sharp edges)
  float phase = seed * 62.8318 + u_time * (1.8 + seed * 1.4);
  target += vec3(sin(phase), cos(phase * 1.13), sin(phase * 0.77)) * (0.0026 * u_shimmerScale + 0.006 * u_morphPulse);

  vec3 toTarget = target - a_pos;
  float stiffness = mix(42.0, 14.5, u_morphPulse);
  float damping = mix(10.5, 4.2, u_morphPulse);

  vec3 acc = toTarget * stiffness - a_vel * damping;

  // Dramatic cosmic vortex swirl when switching models
  if (u_morphPulse > 0.01) {
    vec3 radial = a_pos + vec3(0.0001, 0.0002, 0.0001);
    vec3 swirlDir = normalize(cross(radial, vec3(0.22, 0.94, 0.25)));
    float swirlAmp = u_morphPulse * (11.5 + 12.0 * seed);
    acc += swirlDir * swirlAmp + normalize(radial) * (u_morphPulse * 5.2 * (seed - 0.35));
  }

  // Gentle interactive magnetic field around tracked hand
  if (u_handStrength > 0.01) {
    vec3 dHand = a_pos - u_handWorld;
    float distSq = dot(dHand, dHand) + 0.14;
    if (distSq < 2.2) {
      vec3 pushDir = normalize(dHand + vec3(0.0001));
      float falloff = exp(-distSq * 1.85);
      acc += pushDir * (u_handStrength * 8.5 * falloff);
    }
  }

  vec3 nextVel = a_vel + acc * u_dt;
  float speed = length(nextVel);
  if (speed > 26.0) {
    nextVel = (nextVel / speed) * 26.0;
  }
  vec3 nextPos = a_pos + nextVel * u_dt;

  float colorRate = clamp(u_dt * (5.2 + 3.0 * u_morphPulse), 0.0, 1.0);
  v_pos = nextPos;
  v_vel = nextVel;
  v_color = mix(a_color, a_targetColor, colorRate);
  v_sizeSeed = vec2(mix(a_sizeSeed.x, a_partMeta.y, clamp(u_dt * 6.0, 0.0, 1.0)), seed);
}
`;

const DUMMY_FS = `#version 300 es
precision lowp float;
void main() { discard; }
`;

const RENDER_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_vel;
layout(location = 2) in vec3 a_color;
layout(location = 3) in vec2 a_sizeSeed;
layout(location = 7) in vec2 a_partMeta;

uniform mat4 u_mvp;
uniform mat4 u_view;
uniform float u_dpr;
uniform float u_sizeScale;
uniform float u_highlightMask[${MAX_PART_MATRICES}];
uniform float u_time;
uniform vec4 u_clipPlane;
uniform int u_renderMode; // 0 = crisp CAD solid, 1 = CAD blueprint wireframe, 2 = classic nebula glow
uniform float u_isolate;  // 1.0 hides non-highlighted parts completely

out vec3 v_color;
out float v_alpha;
out float v_edgeFlag;

void main() {
  int idx = clamp(int(a_partMeta.x + 0.5), 0, ${MAX_PART_MATRICES - 1});
  float hl = u_highlightMask[idx];

  // Part isolation mode: hide non-selected parts cleanly
  if (u_isolate > 0.5 && hl < 0.9) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    v_color = vec3(0.0);
    v_alpha = 0.0;
    v_edgeFlag = 0.0;
    return;
  }

  float clipRim = 0.0;
  if (dot(u_clipPlane.xyz, u_clipPlane.xyz) > 0.5) {
    float sd = dot(a_pos, u_clipPlane.xyz) - u_clipPlane.w;
    if (sd > 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      v_color = vec3(0.0);
      v_alpha = 0.0;
      v_edgeFlag = 0.0;
      return;
    }
    clipRim = smoothstep(0.095, 0.0, abs(sd));
  }

  vec4 viewPos = u_view * vec4(a_pos, 1.0);
  gl_Position = u_mvp * vec4(a_pos, 1.0);

  float depth = max(1.6, -viewPos.z);
  float speedGlow = clamp(length(a_vel) * 0.055, 0.0, 0.45);
  float edgeBoost = smoothstep(1.06, 1.24, a_partMeta.y);
  v_edgeFlag = edgeBoost;

  if (u_renderMode == 0) {
    // Mode 0: Crisp Solid CAD Point-Cloud (real depth occlusion + directional depth contrast + sharp edges)
    float basePt = (10.2 / depth) * clamp(a_sizeSeed.x, 0.72, 1.38) * u_sizeScale * u_dpr;
    float rimScale = 1.0 + clipRim * 0.55;
    gl_PointSize = clamp(basePt * (hl > 1.1 ? 1.12 : 1.0) * rimScale, 1.45 * u_dpr, 11.5 * u_dpr);

    // Pseudo-3D directional & depth studio lighting so front surfaces pop crisply over rear surfaces
    float frontLight = clamp(1.22 - (depth - 3.6) * 0.145, 0.42, 1.26);
    float topLight = clamp(0.84 + a_pos.y * 0.14 + a_pos.x * 0.06, 0.62, 1.18);
    float hlMult = hl > 1.1 ? 1.24 : (hl < 0.9 ? 0.44 : 1.0);
    vec3 crispCol = a_color * frontLight * topLight * hlMult * (1.0 + edgeBoost * 0.24 + speedGlow * 0.35);
    crispCol = mix(crispCol, vec3(1.0, 0.88, 0.38) * 1.28, clipRim * 0.92);
    v_color = crispCol;
    v_alpha = clamp((hl < 0.9 ? 0.38 : 0.96) + clipRim * 0.04, 0.28, 1.0);
  } else if (u_renderMode == 1) {
    // Mode 1: CAD Engineering Blueprint (sharp crease lines luminous cyan-white, flat faces subtle translucent navy)
    float isFeature = max(edgeBoost, clipRim);
    float basePt = (mix(7.4, 10.6, isFeature) / depth) * clamp(a_sizeSeed.x, 0.72, 1.38) * u_sizeScale * u_dpr;
    gl_PointSize = clamp(basePt * (hl > 1.1 ? 1.15 : 1.0), 1.1 * u_dpr, 10.5 * u_dpr);

    float frontLight = clamp(1.18 - (depth - 3.6) * 0.13, 0.40, 1.22);
    vec3 skinCol = mix(vec3(0.08, 0.22, 0.42), a_color * 0.48, 0.35) * frontLight;
    vec3 lineCol = mix(vec3(0.42, 0.90, 1.0), a_color * 1.28 + vec3(0.18), 0.42) * frontLight;
    vec3 bpCol = mix(skinCol, lineCol, isFeature);
    bpCol = mix(bpCol, vec3(1.0, 0.86, 0.36) * 1.32, clipRim * 0.92);
    v_color = bpCol * (hl > 1.1 ? 1.25 : (hl < 0.9 ? 0.36 : 1.0));
    v_alpha = clamp(mix(0.32, 0.96, isFeature) * (hl < 0.9 ? 0.38 : 1.0), 0.14, 0.98);
  } else {
    // Mode 2: Classic Holographic Nebula (soft additive starlight glow)
    float twinkle = 0.90 + 0.10 * sin(u_time * 3.1 + a_sizeSeed.y * 40.0);
    float basePt = (10.6 / depth) * a_sizeSeed.x * u_sizeScale * u_dpr;
    float rimScale = 1.0 + clipRim * 0.65;
    gl_PointSize = clamp(basePt * (hl > 1.1 ? 1.18 : 1.0) * rimScale, 1.15 * u_dpr, 13.5 * u_dpr);

    float depthFade = clamp(1.26 - (depth - 3.5) * 0.068, 0.56, 1.24);
    vec3 baseCol = a_color * (1.02 + speedGlow) * twinkle * (hl > 1.1 ? 1.28 : 1.0);
    v_color = mix(baseCol, vec3(1.0, 0.86, 0.36) * 1.32, clipRim * 0.90);
    v_alpha = clamp(0.48 * depthFade * hl + speedGlow * 0.24 + clipRim * 0.45, 0.14, 0.98);
  }
}
`;

const RENDER_FS = `#version 300 es
precision highp float;
precision highp int;

uniform int u_renderMode;

in vec3 v_color;
in float v_alpha;
in float v_edgeFlag;

out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord - vec2(0.5);
  float d2 = dot(p, p);

  if (u_renderMode == 0) {
    // Crisp solid micro-bead with subtle spherical specular highlight (no milky blur!)
    if (d2 > 0.22) discard;
    float zSphere = sqrt(max(0.0, 0.22 - d2)) / 0.469;
    float shade = 0.72 + 0.34 * zSphere;
    float spec = pow(max(0.0, 1.0 - length(p + vec2(0.11, 0.11)) * 2.6), 3.0) * (0.18 + 0.16 * v_edgeFlag);
    float edgeAA = smoothstep(0.22, 0.15, d2);
    vec3 col = v_color * shade + vec3(spec);
    fragColor = vec4(col, v_alpha * edgeAA);
  } else if (u_renderMode == 1) {
    // Crisp CAD blueprint dot
    if (d2 > 0.21) discard;
    float edgeAA = smoothstep(0.21, 0.11, d2);
    vec3 col = v_color * (0.86 + 0.26 * edgeAA);
    fragColor = vec4(col, v_alpha * edgeAA);
  } else {
    // Classic glowing holographic nebula splat
    if (d2 > 0.25) discard;
    float core = exp(-d2 * 22.0);
    float halo = exp(-d2 * 6.5) * 0.34;
    float intensity = core + halo;
    vec3 col = v_color * intensity + vec3(0.20, 0.26, 0.35) * core * 0.28;
    fragColor = vec4(col, v_alpha * intensity);
  }
}
`;

const RETICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_pos;
layout(location = 1) in float a_alpha;
uniform mat4 u_mvp;
out float v_alpha;
void main() {
  gl_Position = u_mvp * vec4(a_pos, 1.0);
  v_alpha = a_alpha;
}
`;

const RETICLE_FS = `#version 300 es
precision highp float;
uniform vec3 u_color;
in float v_alpha;
out vec4 fragColor;
void main() {
  fragColor = vec4(u_color, v_alpha);
}
`;

export class ParticleEngine {
  public readonly gl: WebGL2RenderingContext;
  public readonly maxParticles = MAX_PARTICLES;
  public activeParticleCount = MAX_PARTICLES;

  private updateProgram!: WebGLProgram;
  private renderProgram!: WebGLProgram;
  private reticleProgram!: WebGLProgram;

  private dynamicVBOs: [WebGLBuffer, WebGLBuffer];
  private targetVBOs: WebGLBuffer[] = [];
  private updateVAOs: [WebGLVertexArrayObject, WebGLVertexArrayObject][] = [];
  private renderVAOs: [WebGLVertexArrayObject, WebGLVertexArrayObject][] = [];
  /** Compact uniformly-subsampled 3D points per model for instant <0.15ms click ray-picking:
   *  7 floats per sample: [lx, ly, lz, ex, ey, ez, matrixIdx]
   */
  private pickSamples: Float32Array[] = [];
  /** Per-model local centroids for each of the 32 matrix slots (32 * 3 floats) */
  private partCentroids: Float32Array[] = [];
  private transformFeedback!: WebGLTransformFeedback;

  // Scratch matrices for allocation-free single-part pivot rotation
  private readonly tmpTNeg = createMat4();
  private readonly tmpRY = createMat4();
  private readonly tmpRX = createMat4();
  private readonly tmpTPos = createMat4();
  private readonly tmpM1 = createMat4();
  private readonly tmpM2 = createMat4();
  private readonly tmpM3 = createMat4();

  private reticleVAO!: WebGLVertexArrayObject;
  private reticleVertexCount = 0;
  private sliceFrameVAO!: WebGLVertexArrayObject;
  private sliceFrameVBO!: WebGLBuffer;
  private readonly sliceFrameData = new Float32Array(28 * 4); // 14 line segments (28 verts * 4 floats)
  private lastClipPlane: [number, number, number, number] | null = null;
  private lastWallTime = 0;
  public renderMode: ParticleRenderMode = 'crisp';
  public isolateSelected = false;

  private pingPong = 0;
  private currentModelIdx = 0;
  private morphPulse = 0;

  // Uniform locations
  private uUpdatePartMats!: WebGLUniformLocation | null;
  private uUpdateDt!: WebGLUniformLocation | null;
  private uUpdateTime!: WebGLUniformLocation | null;
  private uUpdateExplode!: WebGLUniformLocation | null;
  private uUpdateMorph!: WebGLUniformLocation | null;
  private uUpdateShimmer!: WebGLUniformLocation | null;
  private uUpdateHandPos!: WebGLUniformLocation | null;
  private uUpdateHandStr!: WebGLUniformLocation | null;

  private uRenderMvp!: WebGLUniformLocation | null;
  private uRenderView!: WebGLUniformLocation | null;
  private uRenderDpr!: WebGLUniformLocation | null;
  private uRenderSizeScale!: WebGLUniformLocation | null;
  private uRenderHighlight!: WebGLUniformLocation | null;
  private uRenderTime!: WebGLUniformLocation | null;
  private uRenderClipPlane!: WebGLUniformLocation | null;
  private uRenderMode!: WebGLUniformLocation | null;
  private uRenderIsolate!: WebGLUniformLocation | null;

  private uReticleMvp!: WebGLUniformLocation | null;
  private uReticleColor!: WebGLUniformLocation | null;

  // Camera & matrices (32 independent part slots!)
  public readonly projMat = createMat4();
  public readonly viewMat = createMat4();
  public readonly mvpMat = createMat4();
  public readonly partMatrices = new Float32Array(MAX_PART_MATRICES * 16);
  public readonly highlightMask = new Float32Array(MAX_PART_MATRICES);

  private width = 1280;
  private height = 720;
  private dpr = 1;
  /** Upper bound for the canvas pixel ratio; lowered by adaptive quality on slower GPUs */
  private dprCap = 2;

  constructor(
    canvas: HTMLCanvasElement,
    models: MechanicalModelDef[],
    preserveDrawingBuffer = false
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      depth: true,
      antialias: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
      preserveDrawingBuffer,
    });
    if (!gl) {
      throw new Error('当前浏览器不支持 WebGL2，无法启动 20 万 GPU 粒子引擎。');
    }
    this.gl = gl;
    this.highlightMask.fill(1.0);
    for (let k = 0; k < MAX_PART_MATRICES; k++) setIdentity(this.partMatrices, k * 16);

    this.initPrograms();
    this.dynamicVBOs = this.initDynamicBuffers();
    // Generate the first model's 200k particles once and reuse them for both the GPU target buffer
    // and the initial dynamic positions (previously buildParticles ran twice for model 0).
    const firstGeom = models[0].buildParticles(MAX_PARTICLES);
    this.addModel(models[0], firstGeom);
    for (let i = 1; i < models.length; i++) {
      this.addModel(models[i]);
    }
    this.initReticle();

    this.transformFeedback = gl.createTransformFeedback()!;
    this.resize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);

    models[0].updateKinematics(0, 0, this.partMatrices);
    this.seedInitialPositions(firstGeom);
  }

  /** Number of models whose particle buffers are already uploaded to the GPU */
  public get modelCount(): number {
    return this.targetVBOs.length;
  }

  private compileShader(type: number, src: string): WebGLShader {
    const gl = this.gl;
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(`Shader compile error: ${log}`);
    }
    return sh;
  }

  private linkProgram(vsSrc: string, fsSrc: string, tfVaryings?: string[]): WebGLProgram {
    const gl = this.gl;
    const vs = this.compileShader(gl.VERTEX_SHADER, vsSrc);
    const fs = this.compileShader(gl.FRAGMENT_SHADER, fsSrc);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    if (tfVaryings) {
      gl.transformFeedbackVaryings(prog, tfVaryings, gl.INTERLEAVED_ATTRIBS);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      throw new Error(`Program link error: ${log}`);
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return prog;
  }

  private initPrograms(): void {
    const gl = this.gl;
    this.updateProgram = this.linkProgram(UPDATE_VS, DUMMY_FS, [
      'v_pos',
      'v_vel',
      'v_color',
      'v_sizeSeed',
    ]);
    this.renderProgram = this.linkProgram(RENDER_VS, RENDER_FS);
    this.reticleProgram = this.linkProgram(RETICLE_VS, RETICLE_FS);

    this.uUpdatePartMats = gl.getUniformLocation(this.updateProgram, 'u_partMatrices[0]');
    this.uUpdateDt = gl.getUniformLocation(this.updateProgram, 'u_dt');
    this.uUpdateTime = gl.getUniformLocation(this.updateProgram, 'u_time');
    this.uUpdateExplode = gl.getUniformLocation(this.updateProgram, 'u_explode');
    this.uUpdateMorph = gl.getUniformLocation(this.updateProgram, 'u_morphPulse');
    this.uUpdateShimmer = gl.getUniformLocation(this.updateProgram, 'u_shimmerScale');
    this.uUpdateHandPos = gl.getUniformLocation(this.updateProgram, 'u_handWorld');
    this.uUpdateHandStr = gl.getUniformLocation(this.updateProgram, 'u_handStrength');

    this.uRenderMvp = gl.getUniformLocation(this.renderProgram, 'u_mvp');
    this.uRenderView = gl.getUniformLocation(this.renderProgram, 'u_view');
    this.uRenderDpr = gl.getUniformLocation(this.renderProgram, 'u_dpr');
    this.uRenderSizeScale = gl.getUniformLocation(this.renderProgram, 'u_sizeScale');
    this.uRenderHighlight = gl.getUniformLocation(this.renderProgram, 'u_highlightMask[0]');
    this.uRenderTime = gl.getUniformLocation(this.renderProgram, 'u_time');
    this.uRenderClipPlane = gl.getUniformLocation(this.renderProgram, 'u_clipPlane');
    this.uRenderMode = gl.getUniformLocation(this.renderProgram, 'u_renderMode');
    this.uRenderIsolate = gl.getUniformLocation(this.renderProgram, 'u_isolate');

    this.uReticleMvp = gl.getUniformLocation(this.reticleProgram, 'u_mvp');
    this.uReticleColor = gl.getUniformLocation(this.reticleProgram, 'u_color');
  }

  private initDynamicBuffers(): [WebGLBuffer, WebGLBuffer] {
    const gl = this.gl;
    const byteSize = MAX_PARTICLES * DYNAMIC_STRIDE * 4;
    const bufA = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufA);
    gl.bufferData(gl.ARRAY_BUFFER, byteSize, gl.DYNAMIC_COPY);

    const bufB = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufB);
    gl.bufferData(gl.ARRAY_BUFFER, byteSize, gl.DYNAMIC_COPY);

    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    return [bufA, bufB];
  }

  private seedInitialPositions(geom: ParticleGeometryData): void {
    const gl = this.gl;
    const initData = new Float32Array(MAX_PARTICLES * DYNAMIC_STRIDE);
    const src = geom.data;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const si = i * PARTICLE_STRIDE;
      const di = i * DYNAMIC_STRIDE;
      const seed = ((i * 2654435761) >>> 0) / 4294967296;
      const mIdx = Math.min(MAX_PART_MATRICES - 1, Math.max(0, Math.round(src[si + 9]))) * 16;
      const lx = src[si + 0], ly = src[si + 1], lz = src[si + 2];
      const m = this.partMatrices;
      const wx = m[mIdx + 0] * lx + m[mIdx + 4] * ly + m[mIdx + 8] * lz + m[mIdx + 12];
      const wy = m[mIdx + 1] * lx + m[mIdx + 5] * ly + m[mIdx + 9] * lz + m[mIdx + 13];
      const wz = m[mIdx + 2] * lx + m[mIdx + 6] * ly + m[mIdx + 10] * lz + m[mIdx + 14];

      initData[di + 0] = wx * 1.28;
      initData[di + 1] = wy * 1.28;
      initData[di + 2] = wz * 1.28;
      initData[di + 3] = 0;
      initData[di + 4] = 0;
      initData[di + 5] = 0;
      initData[di + 6] = src[si + 6];
      initData[di + 7] = src[si + 7];
      initData[di + 8] = src[si + 8];
      initData[di + 9] = src[si + 10];
      initData[di + 10] = seed;
    }

    for (const buf of this.dynamicVBOs) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, initData);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  /**
   * Dynamically upload a new procedural or imported model VBO + VAOs at runtime.
   * Pass `prebuilt` when the particles were already generated (e.g. in a Web Worker).
   */
  public addModel(model: MechanicalModelDef, prebuilt?: ParticleGeometryData): number {
    const gl = this.gl;
    const dynBytes = DYNAMIC_STRIDE * 4;
    const tgtBytes = PARTICLE_STRIDE * 4;

    const geom = prebuilt ?? model.buildParticles(MAX_PARTICLES);
    const tgtVBO = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
    gl.bufferData(gl.ARRAY_BUFFER, geom.data, gl.STATIC_DRAW);

    const uVaoPair: [WebGLVertexArrayObject, WebGLVertexArrayObject] = [
      gl.createVertexArray()!,
      gl.createVertexArray()!,
    ];
    const rVaoPair: [WebGLVertexArrayObject, WebGLVertexArrayObject] = [
      gl.createVertexArray()!,
      gl.createVertexArray()!,
    ];

    for (let p = 0; p < 2; p++) {
      gl.bindVertexArray(uVaoPair[p]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVBOs[p]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, dynBytes, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, dynBytes, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, dynBytes, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, dynBytes, 36);

      gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 3, gl.FLOAT, false, tgtBytes, 0);
      gl.enableVertexAttribArray(5);
      gl.vertexAttribPointer(5, 3, gl.FLOAT, false, tgtBytes, 12);
      gl.enableVertexAttribArray(6);
      gl.vertexAttribPointer(6, 3, gl.FLOAT, false, tgtBytes, 24);
      gl.enableVertexAttribArray(7);
      gl.vertexAttribPointer(7, 2, gl.FLOAT, false, tgtBytes, 36);

      gl.bindVertexArray(rVaoPair[p]);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dynamicVBOs[p]);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, dynBytes, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, dynBytes, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 3, gl.FLOAT, false, dynBytes, 24);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 2, gl.FLOAT, false, dynBytes, 36);

      gl.bindBuffer(gl.ARRAY_BUFFER, tgtVBO);
      gl.enableVertexAttribArray(7);
      gl.vertexAttribPointer(7, 2, gl.FLOAT, false, tgtBytes, 36);
    }

    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    this.targetVBOs.push(tgtVBO);
    this.updateVAOs.push(uVaoPair);
    this.renderVAOs.push(rVaoPair);

    // Build compact picking cloud (2600 shuffled samples) + per-matrix local centroids
    const src = geom.data;
    const sampleCount = Math.min(2600, Math.floor(src.length / PARTICLE_STRIDE));
    const samples = new Float32Array(sampleCount * 7);
    for (let i = 0; i < sampleCount; i++) {
      const si = i * PARTICLE_STRIDE;
      const di = i * 7;
      samples[di + 0] = src[si + 0];
      samples[di + 1] = src[si + 1];
      samples[di + 2] = src[si + 2];
      samples[di + 3] = src[si + 3];
      samples[di + 4] = src[si + 4];
      samples[di + 5] = src[si + 5];
      samples[di + 6] = src[si + 9];
    }
    this.pickSamples.push(samples);

    const centroids = new Float32Array(MAX_PART_MATRICES * 3);
    const counts = new Uint32Array(MAX_PART_MATRICES);
    const scanN = Math.min(16000, Math.floor(src.length / PARTICLE_STRIDE));
    for (let i = 0; i < scanN; i++) {
      const si = i * PARTICLE_STRIDE;
      const mIdx = Math.min(MAX_PART_MATRICES - 1, Math.max(0, Math.round(src[si + 9])));
      centroids[mIdx * 3 + 0] += src[si + 0];
      centroids[mIdx * 3 + 1] += src[si + 1];
      centroids[mIdx * 3 + 2] += src[si + 2];
      counts[mIdx]++;
    }
    for (let k = 0; k < MAX_PART_MATRICES; k++) {
      if (counts[k] > 0) {
        centroids[k * 3 + 0] /= counts[k];
        centroids[k * 3 + 1] /= counts[k];
        centroids[k * 3 + 2] /= counts[k];
      }
    }
    this.partCentroids.push(centroids);

    return this.targetVBOs.length - 1;
  }

  /** Cleanly release GPU VBO/VAOs for a deleted custom model */
  public removeModel(idx: number): void {
    if (idx < 0 || idx >= this.targetVBOs.length) return;
    const gl = this.gl;
    gl.bindVertexArray(null);
    gl.deleteBuffer(this.targetVBOs[idx]);
    gl.deleteVertexArray(this.updateVAOs[idx][0]);
    gl.deleteVertexArray(this.updateVAOs[idx][1]);
    gl.deleteVertexArray(this.renderVAOs[idx][0]);
    gl.deleteVertexArray(this.renderVAOs[idx][1]);

    this.targetVBOs.splice(idx, 1);
    this.updateVAOs.splice(idx, 1);
    this.renderVAOs.splice(idx, 1);
    this.pickSamples.splice(idx, 1);
    this.partCentroids.splice(idx, 1);

    if (this.currentModelIdx >= this.targetVBOs.length) {
      this.currentModelIdx = Math.max(0, this.targetVBOs.length - 1);
    } else if (this.currentModelIdx > idx) {
      this.currentModelIdx--;
    }
  }

  private initReticle(): void {
    const gl = this.gl;
    const verts: number[] = [];
    const pushLine = (
      x1: number, y1: number, z1: number,
      x2: number, y2: number, z2: number,
      alpha: number
    ) => {
      verts.push(x1, y1, z1, alpha, x2, y2, z2, alpha);
    };

    const addCircle = (radius: number, plane: 'xy' | 'xz', segs: number, alpha: number, yOff = 0) => {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        if (plane === 'xz') {
          pushLine(
            Math.cos(a0) * radius, yOff, Math.sin(a0) * radius,
            Math.cos(a1) * radius, yOff, Math.sin(a1) * radius,
            alpha
          );
        } else {
          pushLine(
            Math.cos(a0) * radius, Math.sin(a0) * radius, yOff,
            Math.cos(a1) * radius, Math.sin(a1) * radius, yOff,
            alpha
          );
        }
      }
    };

    addCircle(2.35, 'xz', 96, 0.09, -1.68);
    addCircle(3.10, 'xz', 120, 0.055, -1.68);
    addCircle(2.55, 'xy', 96, 0.05, -0.8);

    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const major = i % 3 === 0;
      const r0 = major ? 2.22 : 2.28;
      const r1 = 2.42;
      pushLine(
        Math.cos(a) * r0, -1.68, Math.sin(a) * r0,
        Math.cos(a) * r1, -1.68, Math.sin(a) * r1,
        major ? 0.14 : 0.07
      );
    }

    pushLine(-3.4, -1.68, 0, 3.4, -1.68, 0, 0.07);
    pushLine(0, -1.68, -3.4, 0, -1.68, 3.4, 0.07);

    const arr = new Float32Array(verts);
    this.reticleVertexCount = arr.length / 4;

    this.reticleVAO = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.reticleVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    // Dynamic 3D holographic CT slice-plane wireframe frame
    this.sliceFrameVAO = gl.createVertexArray()!;
    this.sliceFrameVBO = gl.createBuffer()!;
    gl.bindVertexArray(this.sliceFrameVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sliceFrameVBO);
    gl.bufferData(gl.ARRAY_BUFFER, this.sliceFrameData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
  }

  private drawSliceFrame(clipPlane: [number, number, number, number]): void {
    const [nx, ny, nz, w] = clipPlane;
    const len = Math.hypot(nx, ny, nz);
    if (len < 0.5) return;
    const unx = nx / len;
    const uny = ny / len;
    const unz = nz / len;

    // Build orthonormal basis (u, v) spanning the clip plane at center = n * w
    let ux = 0, uy = 1, uz = 0;
    if (Math.abs(uny) > 0.9) {
      ux = 1; uy = 0; uz = 0;
    }
    // v = normalize(n x u)
    let vx = uny * uz - unz * uy;
    let vy = unz * ux - unx * uz;
    let vz = unx * uy - uny * ux;
    const vLen = Math.hypot(vx, vy, vz) || 1;
    vx /= vLen; vy /= vLen; vz /= vLen;
    // u = v x n
    ux = vy * unz - vz * uny;
    uy = vz * unx - vx * unz;
    uz = vx * uny - vy * unx;

    const cx = unx * w;
    const cy = uny * w;
    const cz = unz * w;
    const half = 2.05;
    const tick = 0.28;

    const pt = (su: number, sv: number): [number, number, number] => [
      cx + ux * su + vx * sv,
      cy + uy * su + vy * sv,
      cz + uz * su + vz * sv,
    ];

    let ptr = 0;
    const seg = (a: [number, number, number], b: [number, number, number], alpha: number) => {
      this.sliceFrameData[ptr++] = a[0];
      this.sliceFrameData[ptr++] = a[1];
      this.sliceFrameData[ptr++] = a[2];
      this.sliceFrameData[ptr++] = alpha;
      this.sliceFrameData[ptr++] = b[0];
      this.sliceFrameData[ptr++] = b[1];
      this.sliceFrameData[ptr++] = b[2];
      this.sliceFrameData[ptr++] = alpha;
    };

    const c0 = pt(-half, -half);
    const c1 = pt(half, -half);
    const c2 = pt(half, half);
    const c3 = pt(-half, half);

    // Subtle outer perimeter
    seg(c0, c1, 0.28);
    seg(c1, c2, 0.28);
    seg(c2, c3, 0.28);
    seg(c3, c0, 0.28);

    // Bright laser-gold corner L-brackets
    seg(c0, pt(-half + tick, -half), 0.72);
    seg(c0, pt(-half, -half + tick), 0.72);
    seg(c1, pt(half - tick, -half), 0.72);
    seg(c1, pt(half, -half + tick), 0.72);
    seg(c2, pt(half - tick, half), 0.72);
    seg(c2, pt(half, half - tick), 0.72);
    seg(c3, pt(-half + tick, half), 0.72);
    seg(c3, pt(-half, half - tick), 0.72);

    // Faint crosshair axes inside the slice plane
    seg(pt(-half, 0), pt(half, 0), 0.13);
    seg(pt(0, -half), pt(0, half), 0.13);

    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sliceFrameVBO);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.sliceFrameData);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.reticleProgram);
    gl.uniformMatrix4fv(this.uReticleMvp, false, this.mvpMat);
    gl.uniform3f(this.uReticleColor, 1.0, 0.80, 0.30);
    gl.bindVertexArray(this.sliceFrameVAO);
    gl.drawArrays(gl.LINES, 0, 28);
    gl.bindVertexArray(null);
  }

  public setModelIndex(idx: number, triggerVortex = true): void {
    if (idx < 0 || idx >= this.targetVBOs.length) return;
    if (idx === this.currentModelIdx && !triggerVortex) return;
    this.currentModelIdx = idx;
    if (triggerVortex) {
      this.morphPulse = 1.0;
    }
  }

  public setHighlightedMatrices(indices: number[] | null): void {
    if (!indices || indices.length === 0) {
      this.highlightMask.fill(1.0);
      return;
    }
    this.highlightMask.fill(0.50);
    for (const i of indices) {
      if (i >= 0 && i < MAX_PART_MATRICES) {
        this.highlightMask[i] = 1.62;
      }
    }
  }

  /** Cap the render resolution (fill-rate is the main cost of 200k point sprites on laptop GPUs) */
  public setPixelRatioCap(cap: number): void {
    const next = Math.max(0.75, Math.min(2, cap));
    if (Math.abs(next - this.dprCap) < 0.01) return;
    this.dprCap = next;
    this.resize(this.width, this.height);
  }

  /** Pixel ratio currently used for the WebGL canvas */
  public get pixelRatio(): number {
    return this.dpr;
  }

  public resize(cssW: number, cssH: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, this.dprCap);
    this.width = Math.max(1, Math.floor(cssW));
    this.height = Math.max(1, Math.floor(cssH));
    const canvas = this.gl.canvas as HTMLCanvasElement;
    canvas.width = Math.floor(this.width * this.dpr);
    canvas.height = Math.floor(this.height * this.dpr);
    this.gl.viewport(0, 0, canvas.width, canvas.height);
    setPerspective(this.projMat, (42 * Math.PI) / 180, this.width / this.height, 0.1, 60.0);
  }

  /**
   * Hit-test the active 3D particle assembly at CSS pixel coordinates (screenX, screenY).
   * Returns the front-most matrixIdx directly under the cursor, or null if clicking empty space.
   */
  public pickPartAtScreen(
    screenX: number,
    screenY: number,
    explode: number,
    hitRadius = 28
  ): number | null {
    const samples = this.pickSamples[this.currentModelIdx];
    if (!samples) return null;

    const n = Math.floor(samples.length / 7);
    const scores = new Float32Array(MAX_PART_MATRICES);
    const minDepth = new Float32Array(MAX_PART_MATRICES);
    minDepth.fill(999);
    const hits = new Uint16Array(MAX_PART_MATRICES);

    for (let i = 0; i < n; i++) {
      const o = i * 7;
      const mIdx = Math.min(MAX_PART_MATRICES - 1, Math.max(0, Math.round(samples[o + 6])));
      if (this.isolateSelected && this.highlightMask[mIdx] < 0.9) continue;
      const [tx, ty, tz] = transformPointMat4(
        this.partMatrices,
        mIdx * 16,
        samples[o + 0],
        samples[o + 1],
        samples[o + 2]
      );
      const wx = tx + samples[o + 3] * explode;
      const wy = ty + samples[o + 4] * explode;
      const wz = tz + samples[o + 5] * explode;

      if (this.lastClipPlane) {
        const [nx, ny, nz, w] = this.lastClipPlane;
        if (nx * wx + ny * wy + nz * wz - w > 0.0) continue;
      }

      const proj = projectToScreen(this.mvpMat, wx, wy, wz, this.width, this.height);
      if (!proj.visible) continue;

      const dist = Math.hypot(proj.x - screenX, proj.y - screenY);
      if (dist <= hitRadius) {
        const proximity = 1 - dist / hitRadius;
        scores[mIdx] += proximity * proximity;
        hits[mIdx]++;
        if (proj.depth < minDepth[mIdx]) {
          minDepth[mIdx] = proj.depth;
        }
      }
    }

    // Prefer the closest-to-camera part among candidates with clear cursor hits
    let bestIdx = -1;
    let bestMetric = -Infinity;
    for (let k = 0; k < MAX_PART_MATRICES; k++) {
      if (hits[k] === 0) continue;
      // Combine front-most depth priority (smaller NDC depth = closer to camera) + density proximity
      const metric = -minDepth[k] * 4.2 + Math.min(2.2, scores[k] * 0.45);
      if (metric > bestMetric) {
        bestMetric = metric;
        bestIdx = k;
      }
    }

    return bestIdx >= 0 ? bestIdx : null;
  }

  public stepAndRender(opts: {
    model: MechanicalModelDef;
    dt: number;
    kinematicTime: number;
    wallTime: number;
    explode: number;
    yaw: number;
    pitch: number;
    zoom: number;
    centerOffsetX: number;
    handWorld: [number, number, number];
    handStrength: number;
    partInspect?: { matrixIndices: number[]; yaw: number; pitch: number } | null;
    clipPlane?: [number, number, number, number] | null;
  }): void {
    const gl = this.gl;
    const dt = Math.min(0.033, Math.max(0.001, opts.dt));

    if (this.morphPulse > 0.001) {
      // ~0.6 s vortex (was ~0.85 s) so a model switch reads as a response, not a wait
      this.morphPulse = Math.max(0, this.morphPulse - dt * 1.6);
    } else {
      this.morphPulse = 0;
    }

    // Pre-fill all 32 slots with identity so both 16-part built-ins & custom models are always safe
    for (let k = 0; k < MAX_PART_MATRICES; k++) {
      setIdentity(this.partMatrices, k * 16);
    }
    opts.model.updateKinematics(opts.kinematicTime, opts.explode, this.partMatrices);

    // Apply optional in-place 360° pivot rotation to the currently selected mechanical part!
    if (
      opts.partInspect &&
      opts.partInspect.matrixIndices.length > 0 &&
      (Math.abs(opts.partInspect.yaw) > 0.0005 || Math.abs(opts.partInspect.pitch) > 0.0005)
    ) {
      const centroids = this.partCentroids[this.currentModelIdx];
      let pivotX = 0, pivotY = 0, pivotZ = 0;
      const mList = opts.partInspect.matrixIndices;
      for (const mIdx of mList) {
        const lcX = centroids ? centroids[mIdx * 3 + 0] : 0;
        const lcY = centroids ? centroids[mIdx * 3 + 1] : 0;
        const lcZ = centroids ? centroids[mIdx * 3 + 2] : 0;
        const [wx, wy, wz] = transformPointMat4(this.partMatrices, mIdx * 16, lcX, lcY, lcZ);
        pivotX += wx;
        pivotY += wy;
        pivotZ += wz;
      }
      pivotX /= mList.length;
      pivotY /= mList.length;
      pivotZ /= mList.length;

      setTranslation(this.tmpTNeg, -pivotX, -pivotY, -pivotZ);
      setRotationY(this.tmpRY, opts.partInspect.yaw);
      setRotationX(this.tmpRX, opts.partInspect.pitch);
      setTranslation(this.tmpTPos, pivotX, pivotY, pivotZ);

      multiplyMat4(this.tmpM1, this.tmpRY, this.tmpRX);
      multiplyMat4(this.tmpM2, this.tmpM1, this.tmpTNeg);
      multiplyMat4(this.tmpM1, this.tmpTPos, this.tmpM2);

      for (const mIdx of mList) {
        if (mIdx < 0 || mIdx >= MAX_PART_MATRICES) continue;
        copyMat4(this.tmpM2, 0, this.partMatrices, mIdx * 16);
        multiplyMat4(this.tmpM3, this.tmpM1, this.tmpM2);
        copyMat4(this.partMatrices, mIdx * 16, this.tmpM3, 0);
      }
    }

    const cosP = Math.cos(opts.pitch);
    const eyeX = Math.sin(opts.yaw) * cosP * opts.zoom;
    const eyeY = Math.sin(opts.pitch) * opts.zoom;
    const eyeZ = Math.cos(opts.yaw) * cosP * opts.zoom;
    setLookAt(this.viewMat, eyeX, eyeY, eyeZ, 0.0, 0.0, 0.0, 0, 1, 0);
    this.projMat[8] = -opts.centerOffsetX;
    multiplyMat4(this.mvpMat, this.projMat, this.viewMat);

    const readIdx = this.pingPong;
    const writeIdx = 1 - this.pingPong;

    gl.useProgram(this.updateProgram);
    gl.uniformMatrix4fv(this.uUpdatePartMats, false, this.partMatrices);
    gl.uniform1f(this.uUpdateDt, dt);
    gl.uniform1f(this.uUpdateTime, opts.wallTime);
    gl.uniform1f(this.uUpdateExplode, opts.explode);
    gl.uniform1f(this.uUpdateMorph, this.morphPulse);
    gl.uniform1f(this.uUpdateShimmer, this.renderMode === 'nebula' ? 1.0 : 0.18);
    gl.uniform3f(this.uUpdateHandPos, opts.handWorld[0], opts.handWorld[1], opts.handWorld[2]);
    gl.uniform1f(this.uUpdateHandStr, opts.handStrength);

    gl.bindVertexArray(this.updateVAOs[this.currentModelIdx][readIdx]);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.transformFeedback);
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, this.dynamicVBOs[writeIdx]);

    gl.enable(gl.RASTERIZER_DISCARD);
    gl.beginTransformFeedback(gl.POINTS);
    gl.drawArrays(gl.POINTS, 0, this.activeParticleCount);
    gl.endTransformFeedback();
    gl.disable(gl.RASTERIZER_DISCARD);

    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
    gl.bindVertexArray(null);

    this.lastClipPlane = opts.clipPlane ?? null;
    this.lastWallTime = opts.wallTime;
    this.renderCurrentParticles(writeIdx, true, this.lastClipPlane);
    this.pingPong = writeIdx;
  }

  private renderCurrentParticles(
    bufferIdx: number,
    includeReticle: boolean,
    clipPlane: [number, number, number, number] | null
  ): void {
    const gl = this.gl;
    const modeInt = this.renderMode === 'crisp' ? 0 : this.renderMode === 'blueprint' ? 1 : 2;
    const useDepth = modeInt === 0;

    gl.clearColor(0.0, 0.0, 0.0, 0.0);
    gl.clearDepth(1.0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);

    if (includeReticle) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.reticleProgram);
      gl.uniformMatrix4fv(this.uReticleMvp, false, this.mvpMat);
      gl.uniform3f(this.uReticleColor, 0.38, 0.78, 1.0);
      gl.bindVertexArray(this.reticleVAO);
      gl.drawArrays(gl.LINES, 0, this.reticleVertexCount);
      gl.bindVertexArray(null);
    }

    if (useDepth) {
      // Real WebGL2 Z-buffer occlusion eliminates front/back glowing fog overlap!
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      // Separate alpha blend ensures transparent-background PNG exports retain crisp glowing alpha!
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    gl.useProgram(this.renderProgram);
    gl.uniformMatrix4fv(this.uRenderMvp, false, this.mvpMat);
    gl.uniformMatrix4fv(this.uRenderView, false, this.viewMat);
    gl.uniform1f(this.uRenderDpr, this.dpr);
    const densityComp = Math.sqrt(MAX_PARTICLES / Math.max(40000, this.activeParticleCount));
    gl.uniform1f(this.uRenderSizeScale, densityComp);
    gl.uniform1fv(this.uRenderHighlight, this.highlightMask);
    gl.uniform1f(this.uRenderTime, this.lastWallTime);
    gl.uniform1i(this.uRenderMode, modeInt);
    gl.uniform1f(this.uRenderIsolate, this.isolateSelected ? 1.0 : 0.0);
    if (clipPlane) {
      gl.uniform4f(this.uRenderClipPlane, clipPlane[0], clipPlane[1], clipPlane[2], clipPlane[3]);
    } else {
      gl.uniform4f(this.uRenderClipPlane, 0, 0, 0, 0);
    }

    gl.bindVertexArray(this.renderVAOs[this.currentModelIdx][bufferIdx]);
    gl.drawArrays(gl.POINTS, 0, this.activeParticleCount);
    gl.bindVertexArray(null);

    // Draw CT slice wireframe on top (respecting depth if enabled, or crisp overlay)
    if (clipPlane) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      this.drawSliceFrame(clipPlane);
    }
    gl.depthMask(true);
  }

  /**
   * Synchronously re-render the current particle state into the drawing buffer right before
   * calling canvas.toDataURL('image/png') so transparent PNG export works even when preserveDrawingBuffer=false.
   */
  public renderExportFrame(includeReticle = false): void {
    this.renderCurrentParticles(this.pingPong, includeReticle, this.lastClipPlane);
    this.gl.flush();
  }
}
