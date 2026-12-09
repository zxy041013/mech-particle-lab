import { MechanicalModelDef, MechanicalPartMeta, ParticleGeometryData } from '../types';
import { setIdentity, setTranslateRotX } from '../math/mat4';
import {
  ParticleWriter,
  RGB,
  brightenRGB,
  mixRGB,
  sampleBox,
  sampleCylinder,
  sampleSpurGearX,
  sampleTorus,
} from './primitives';

const CRANK_Y = -0.58;
const CYL_X = [-1.08, -0.36, 0.36, 1.08];
// Classic inline-4 flat-plane crank phases (1-3-4-2 firing order)
const CYL_PHASE = [0, Math.PI, Math.PI, 0];
const CRANK_R = 0.28;
const ROD_L = 0.84;
const BORE_R = 0.285;

const COL_HEAD_CYAN: RGB   = [0.36, 0.84, 1.00];
const COL_BLOCK_BLUE: RGB  = [0.22, 0.56, 0.96];
const COL_SUMP_DEEP: RGB   = [0.18, 0.44, 0.82];
const COL_CRANK_GOLD: RGB  = [1.00, 0.78, 0.28];
const COL_PISTON_ORG: RGB  = [1.00, 0.44, 0.18];
const COL_ROD_AMBER: RGB   = [0.98, 0.74, 0.48];
const COL_CAM_VIOLET: RGB  = [0.76, 0.48, 1.00];
const COL_FLY_SILVER: RGB  = [0.82, 0.88, 1.00];

const PARTS: MechanicalPartMeta[] = [
  {
    id: 0,
    matrixIndices: [12],
    anchorMatrixIndex: 12,
    anchorLocalPos: [-0.2, 0.18, 0.0],
    labelHint: [-1, -0.85],
    name: '顶置凸轮轴与正时链轮',
    enName: 'SOHC Camshaft & Timing',
    shortTag: '凸轮轴 · 1:2 配气',
    accentColor: '#c27aff',
    principle:
      '由曲轴经 2:1 正时传动驱动，凸轮桃尖按 1-3-4-2 点火顺序精准顶开进排气门，实现四冲程吸气—压缩—做功—排气循环配气。',
    formula: 'ω_cam = 0.5 · ω_crank   (曲轴转 2 圈完成 1 个工作循环)',
    specs: [
      { label: '凸轮数量', value: '8 组桃形凸轮（4 进 4 排）' },
      { label: '工作循环', value: '四冲程 720° 曲轴转角' },
    ],
    courses: ['机械原理', '内燃机原理', '凸轮机构设计'],
  },
  {
    id: 1,
    matrixIndices: [0],
    anchorMatrixIndex: 0,
    anchorLocalPos: [0.65, 1.18, 0.12],
    labelHint: [1, -0.82],
    name: '气缸盖与燃烧室顶',
    enName: 'Cylinder Head & Ports',
    shortTag: '气缸盖 · 燃烧室',
    accentColor: '#5cd6ff',
    principle:
      '封闭气缸顶部构成高温高压燃烧室，内部布置进排气道、火花塞座孔及水套冷却通道，承受燃气爆发压力与剧烈热负荷。',
    formula: 'ε = V_total / V_clearance ≈ 10.5 : 1   (几何压缩比)',
    specs: [
      { label: '材质工艺', value: 'ZL101 铝合金低压铸造' },
      { label: '冷却结构', value: '封闭式交叉流冷却水套' },
    ],
    courses: ['工程热力学', '传热学', '机械制造基础'],
  },
  {
    id: 2,
    matrixIndices: [4, 5, 6, 7],
    anchorMatrixIndex: 4,
    anchorLocalPos: [0.0, 0.12, 0.0],
    labelHint: [-1, -0.15],
    name: '四缸活塞与活塞环组',
    enName: 'Reciprocating Pistons ×4',
    shortTag: '四缸活塞 · 1-3-4-2',
    accentColor: '#ff702e',
    principle:
      '在气缸内做高速往复直线运动，承受爆发燃气压力并通过三道活塞环（两道气环 + 一道油环）实现高温密封与刮油润滑。',
    formula: 'y(θ) = r·cosθ + √(l² - r²·sin²θ)   (曲柄滑块精确位移)',
    specs: [
      { label: '点火顺序', value: '1 - 3 - 4 - 2（180° 间隔）' },
      { label: '活塞环配置', value: '2 气环 + 1 组合刮油环' },
    ],
    courses: ['机械原理', '工程热力学', '摩擦学设计'],
  },
  {
    id: 3,
    matrixIndices: [8, 9, 10, 11],
    anchorMatrixIndex: 9,
    anchorLocalPos: [0.0, -0.42, 0.0],
    labelHint: [-1, 0.42],
    name: '工字截面锻钢连杆组',
    enName: 'Forged I-Beam Con-Rods',
    shortTag: '连杆 · 平面复合运动',
    accentColor: '#fabd7a',
    principle:
      '连接活塞销与曲柄销，做复杂平面运动（摆动+平动），将活塞往复直线力转化为曲轴旋转力矩；工字截面在最小质量下最大化抗屈曲刚度。',
    formula: 'β = arcsin(-(r / l) · sinθ)   (连杆摆角，λ = r/l = 1/3)',
    specs: [
      { label: '截面构型', value: '工字形 I-Beam 模锻钢' },
      { label: '受力状态', value: '高频拉压交变 + 压杆稳定' },
    ],
    courses: ['理论力学', '材料力学', '机械原理'],
  },
  {
    id: 4,
    matrixIndices: [3],
    anchorMatrixIndex: 3,
    anchorLocalPos: [0.2, -0.25, 0.25],
    labelHint: [-1, 0.85],
    name: '平面四拐曲轴与平衡重',
    enName: 'Flat-Plane Crankshaft',
    shortTag: '曲轴 · 惯性平衡',
    accentColor: '#ffc848',
    principle:
      '发动机核心动力输出轴，4 个曲柄销呈 0°-180°-180°-0° 对称布置，完全抵消一阶往复惯性力及倾覆力矩，并配锻造平衡块抑制主轴承动载荷。',
    formula: '∑F_I1 = 0   |   T = F_g · r · sin(θ+β) / cosβ',
    specs: [
      { label: '曲拐相位', value: '0° / 180° / 180° / 0° 对称' },
      { label: '轴颈支承', value: '5 道全支承主轴颈' },
    ],
    courses: ['机械原理', '机械振动', '材料力学'],
  },
  {
    id: 5,
    matrixIndices: [1, 2],
    anchorMatrixIndex: 1,
    anchorLocalPos: [0.9, 0.28, -0.35],
    labelHint: [1, 0.08],
    name: '剖面气缸体与油底壳',
    enName: 'Cutaway Engine Block',
    shortTag: '缸体骨架 · 油底壳',
    accentColor: '#388fff',
    principle:
      '发动机整机安装基准骨架，集成四缸珩磨缸筒、主轴承座与润滑油道；底部油底壳负责储存机油并散热。',
    formula: 'σ_max ≤ [σ]   (缸筒周向拉应力与热变形控制)',
    specs: [
      { label: '气缸排列', value: '直列四缸 L4（Inline-4）' },
      { label: '内壁加工', value: '平台网纹珩磨储油微槽' },
    ],
    courses: ['机械制造技术基础', '工程制图与 CAD'],
  },
  {
    id: 6,
    matrixIndices: [13],
    anchorMatrixIndex: 13,
    anchorLocalPos: [0.0, 0.55, 0.0],
    labelHint: [1, 0.72],
    name: '惯性储能飞轮与起动齿圈',
    enName: 'Inertia Flywheel',
    shortTag: '飞轮 · 速度波动调节',
    accentColor: '#d1e0ff',
    principle:
      '利用大转动惯量在做功冲程储存动能、在非做功冲程释放能量，将曲轴周期性速度不均匀系数控制在许用范围内，外缘兼作起动机齿圈。',
    formula: 'J_F = ΔW_max / (ω_m² · [δ])   (飞轮转动惯量设计公式)',
    specs: [
      { label: '储能机制', value: '轮缘质量集中最大化 J = ∫r²dm' },
      { label: '不均匀度', value: '许用系数 [δ] ≤ 1/100' },
    ],
    courses: ['机械原理', '理论力学', '机械动力学'],
  },
];

function samplePiston(w: ParticleWriter, n: number, matrixIdx: number, explode: [number, number, number]): void {
  const crownH = 0.19;
  const skirtH = 0.16;
  const r = BORE_R * 0.94;
  for (let i = 0; i < n; i++) {
    const u = w.rng.next();
    const th = w.rng.next() * Math.PI * 2;
    if (u < 0.24) {
      // Three luminous piston rings near crown!
      const ringIdx = Math.floor(w.rng.next() * 3);
      const ry = crownH - 0.035 - ringIdx * 0.042;
      w.push(
        Math.cos(th) * (r + 0.014),
        ry,
        Math.sin(th) * (r + 0.014),
        explode[0], explode[1], explode[2],
        [1.0, 0.92, 0.55],
        matrixIdx,
        1.32
      );
    } else if (u < 0.50) {
      // Piston crown top with valve pocket indentations
      const rr = Math.sqrt(w.rng.next()) * r;
      const px = Math.cos(th) * rr;
      const pz = Math.sin(th) * rr;
      const dome = Math.cos((rr / r) * Math.PI * 0.5) * 0.03;
      w.push(
        px, crownH + dome, pz,
        explode[0], explode[1], explode[2],
        rr > r * 0.88 ? [1.0, 0.82, 0.45] : [1.0, 0.52, 0.18],
        matrixIdx,
        rr > r * 0.88 ? 1.2 : 0.92
      );
    } else if (u < 0.84) {
      // Cylindrical skirt with pin-boss cutaway arcs
      const py = w.rng.range(-skirtH, crownH);
      w.push(
        Math.cos(th) * r,
        py,
        Math.sin(th) * r,
        explode[0], explode[1], explode[2],
        COL_PISTON_ORG,
        matrixIdx,
        0.86
      );
    } else {
      // Wrist pin (gudgeon pin) along X axis through (0,0,0)
      const px = w.rng.range(-r * 0.82, r * 0.82);
      const pinR = 0.068;
      w.push(
        px,
        Math.cos(th) * pinR,
        Math.sin(th) * pinR,
        explode[0], explode[1], explode[2],
        [0.95, 0.96, 1.0],
        matrixIdx,
        1.12
      );
    }
  }
}

function sampleConRod(w: ParticleWriter, n: number, matrixIdx: number, explode: [number, number, number]): void {
  // Small end centered at (0, 0, 0), big end centered at (0, -ROD_L, 0)
  const smallR = 0.092;
  const bigR = 0.145;
  for (let i = 0; i < n; i++) {
    const u = w.rng.next();
    if (u < 0.24) {
      // Small-end eye
      const th = w.rng.next() * Math.PI * 2;
      const r = w.rng.range(0.065, smallR);
      const x = w.rng.range(-0.07, 0.07);
      w.push(x, Math.cos(th) * r, Math.sin(th) * r, explode[0], explode[1], explode[2], brightenRGB(COL_ROD_AMBER, 1.15), matrixIdx, 1.02);
    } else if (u < 0.56) {
      // Big-end bearing eye & cap bolts at y = -ROD_L
      const th = w.rng.next() * Math.PI * 2;
      const r = w.rng.range(0.105, bigR);
      const x = w.rng.range(-0.09, 0.09);
      w.push(x, -ROD_L + Math.cos(th) * r, Math.sin(th) * r, explode[0], explode[1], explode[2], brightenRGB(COL_ROD_AMBER, 1.22), matrixIdx, 1.1);
    } else {
      // Tapered I-beam shank from y = -smallR to y = -ROD_L + bigR
      const t = w.rng.next();
      const y = -(smallR + t * (ROD_L - smallR - bigR));
      const halfZ = 0.048 + t * 0.036;
      const halfX = 0.042 + t * 0.015;
      const isFlange = w.rng.next() < 0.65;
      if (isFlange) {
        const sideZ = w.rng.next() < 0.5 ? -halfZ : halfZ;
        const x = w.rng.range(-halfX, halfX);
        w.push(x, y, sideZ, explode[0], explode[1], explode[2], brightenRGB(COL_ROD_AMBER, 1.2), matrixIdx, 1.12);
      } else {
        const z = w.rng.range(-halfZ, halfZ);
        w.push(w.rng.range(-0.015, 0.015), y, z, explode[0], explode[1], explode[2], COL_ROD_AMBER, matrixIdx, 0.84);
      }
    }
  }
}

function buildParticles(count: number): ParticleGeometryData {
  const w = new ParticleWriter(count, 202602);

  // 0. Cylinder Head & Valve Cover (~14%)
  sampleBox(w, Math.floor(count * 0.065), {
    cx: 0, cy: 1.05, cz: 0, sx: 3.05, sy: 0.36, sz: 0.88,
    color: COL_HEAD_CYAN, matrixIdx: 0,
  });
  // Four glowing combustion chamber rings & intake runners
  for (let c = 0; c < 4; c++) {
    sampleTorus(w, Math.floor(count * 0.011), {
      axis: 'y', cx: CYL_X[c], cy: 0.86, cz: 0,
      majorR: BORE_R * 0.92, minorR: 0.032,
      color: [1.0, 0.78, 0.36],
      matrixIdx: 0,
    });
    // Intake manifold runner curving to -Z
    sampleCylinder(w, Math.floor(count * 0.008), {
      axis: 'z', cx: CYL_X[c], cy: 1.08, cz: -0.64,
      rInner: 0.075, rOuter: 0.11, length: 0.44,
      color: brightenRGB(COL_HEAD_CYAN, 1.12),
      matrixIdx: 0,
    });
  }

  // 1. Cutaway Cylinder Block (~18%)
  // Four cutaway cylindrical sleeves (open toward +Z so pistons are clearly visible!)
  for (let c = 0; c < 4; c++) {
    sampleCylinder(w, Math.floor(count * 0.032), {
      axis: 'y', cx: CYL_X[c], cy: 0.28, cz: 0,
      rInner: BORE_R, rOuter: BORE_R + 0.065, length: 1.06,
      thetaStart: Math.PI * 0.78, thetaEnd: Math.PI * 2.22,
      capStart: true, capEnd: true,
      color: COL_BLOCK_BLUE,
      edgeColor: [0.58, 0.90, 1.0],
      matrixIdx: 1,
    });
  }
  // Rear engine block frame & main bearing saddles
  sampleBox(w, Math.floor(count * 0.052), {
    cx: 0, cy: 0.25, cz: -0.34, sx: 3.08, sy: 1.12, sz: 0.28,
    color: COL_BLOCK_BLUE, matrixIdx: 1,
  });

  // 2. Oil Sump / Crankcase Pan (~7%)
  sampleBox(w, Math.floor(count * 0.048), {
    cx: 0, cy: -1.16, cz: 0, sx: 2.98, sy: 0.34, sz: 0.92,
    color: COL_SUMP_DEEP, matrixIdx: 2,
  });
  // Lower sump reservoir
  sampleBox(w, Math.floor(count * 0.022), {
    cx: 0.48, cy: -1.40, cz: 0, sx: 1.45, sy: 0.20, sz: 0.76,
    color: mixRGB(COL_SUMP_DEEP, [0.3, 0.7, 1.0], 0.35), matrixIdx: 2,
  });

  // 3. Forged Flat-Plane Crankshaft & Counterweights (~16%)
  // 5 Main Journals along X
  const journalXs = [-1.44, -0.72, 0.0, 0.72, 1.44];
  for (const jx of journalXs) {
    sampleCylinder(w, Math.floor(count * 0.011), {
      axis: 'x', cx: jx, cy: 0, cz: 0,
      rInner: 0, rOuter: 0.115, length: 0.26,
      color: brightenRGB(COL_CRANK_GOLD, 1.15),
      matrixIdx: 3,
    });
  }
  // Front crankshaft nose + timing sprocket at x = -1.66
  sampleCylinder(w, Math.floor(count * 0.010), {
    axis: 'x', cx: -1.62, cy: 0, cz: 0,
    rInner: 0, rOuter: 0.09, length: 0.34,
    color: COL_CRANK_GOLD, matrixIdx: 3,
  });
  sampleSpurGearX(w, Math.floor(count * 0.014), {
    cx: -1.68, pitchR: 0.21, teeth: 18, width: 0.12, boreR: 0.07,
    color: [1.0, 0.88, 0.48], matrixIdx: 3,
  });
  // 4 Crankpins + 8 sculpted counterweight cheeks!
  for (let c = 0; c < 4; c++) {
    const cx = CYL_X[c];
    const py = Math.cos(CYL_PHASE[c]) * CRANK_R;
    const pz = Math.sin(CYL_PHASE[c]) * CRANK_R;
    // Crankpin journal
    sampleCylinder(w, Math.floor(count * 0.011), {
      axis: 'x', cx, cy: py, cz: pz,
      rInner: 0, rOuter: 0.102, length: 0.24,
      color: [1.0, 0.92, 0.56],
      matrixIdx: 3,
    });
    // Left & right counterweight webs
    for (const side of [-0.17, 0.17]) {
      const webN = Math.floor(count * 0.0095);
      for (let k = 0; k < webN; k++) {
        const t = w.rng.range(-0.34, 0.32); // extends opposite pin for counterweight balance
        const dirY = Math.cos(CYL_PHASE[c]);
        const halfW = t < 0 ? 0.21 : 0.145;
        const z = w.rng.range(-halfW, halfW);
        const y = t * dirY;
        const isEdge = w.rng.next() < 0.34;
        const wx = cx + side + (isEdge ? (w.rng.next() < 0.5 ? -0.042 : 0.042) : w.rng.range(-0.042, 0.042));
        w.push(
          wx, y, z,
          0, 0, 0,
          isEdge ? [1.0, 0.92, 0.58] : COL_CRANK_GOLD,
          3,
          isEdge ? 1.18 : 0.88
        );
      }
    }
  }

  // 4, 5, 6, 7. Four Pistons (~14% total)
  for (let c = 0; c < 4; c++) {
    samplePiston(w, Math.floor(count * 0.036), 4 + c, [0, 0, 0]);
  }

  // 8, 9, 10, 11. Four Forged Connecting Rods (~12% total)
  for (let c = 0; c < 4; c++) {
    sampleConRod(w, Math.floor(count * 0.031), 8 + c, [0, 0, 0]);
  }

  // 12. Overhead Camshaft, 8 Cam Lobes & Timing Sprocket (~10%)
  sampleCylinder(w, Math.floor(count * 0.030), {
    axis: 'x', cx: -0.06, cy: 0, cz: 0,
    rInner: 0, rOuter: 0.062, length: 3.24,
    color: COL_CAM_VIOLET, matrixIdx: 12,
  });
  // Camshaft 2:1 timing gear (36 teeth, 2x crank sprocket) at x = -1.68.
  // Same chain pitch as the 18-tooth crank sprocket => pitch radius must also be 2x (0.21 -> 0.42).
  sampleSpurGearX(w, Math.floor(count * 0.034), {
    cx: -1.68, pitchR: 0.42, teeth: 36, width: 0.12, boreR: 0.07, holes: 5,
    color: [0.84, 0.62, 1.0], matrixIdx: 12,
  });
  // 8 egg-shaped cam lobes (2 per cylinder). The camshaft turns +θ/2, so a lobe with a larger phase
  // reaches the follower earlier. Firing order 1-3-4-2 (180° crank apart = 90° cam apart) therefore needs
  // cyl1 0°, cyl3 -90°, cyl4 -180°, cyl2 -270°. With the flat-plane crank this also puts the paired
  // cylinders 1&4 and 2&3 exactly 180° apart on the cam, as on a real inline-4.
  const camPhases = [0, Math.PI * 0.5, Math.PI * 1.5, Math.PI]; // index = cylinder 1..4
  for (let c = 0; c < 4; c++) {
    for (const lobeOff of [-0.12, 0.12]) {
      const lobeN = Math.floor(count * 0.0045);
      const lobePhase = camPhases[c] + (lobeOff > 0 ? 1.15 : 0);
      for (let k = 0; k < lobeN; k++) {
        const th = w.rng.next() * Math.PI * 2;
        // Egg-shaped nose protrusion
        const nose = Math.pow(Math.max(0, Math.cos(th - lobePhase)), 4) * 0.11;
        const r = 0.092 + nose;
        const lx = CYL_X[c] + lobeOff + w.rng.range(-0.035, 0.035);
        w.push(
          lx, Math.cos(th) * r, Math.sin(th) * r,
          0, 0, 0,
          nose > 0.04 ? [1.0, 0.80, 1.0] : COL_CAM_VIOLET,
          12,
          nose > 0.04 ? 1.24 : 0.92
        );
      }
    }
  }

  // 13. Inertia Flywheel with starter ring gear (~9%)
  sampleSpurGearX(w, Math.floor(count * 0.088), {
    cx: 0, pitchR: 0.72, teeth: 64, width: 0.18,
    boreR: 0.14, hubR: 0.28, hubWidth: 0.26, holes: 6,
    color: COL_FLY_SILVER,
    edgeColor: [0.76, 0.92, 1.0],
    matrixIdx: 13,
  });

  return {
    data: w.finalizeAndShuffle(),
    particleCount: count,
  };
}

function updateKinematics(timeSec: number, explode: number, out: Float32Array): void {
  const e = explode;
  const theta = timeSec * 2.8;
  const camTheta = theta * 0.5;

  // 0: Cylinder head lifts UP
  setTranslateRotX(out, 0 * 16, 0, 0.62 * e, 0, 0);
  // 1: Cutaway block shifts BACK (-Z) to reveal full reciprocating assembly
  setTranslateRotX(out, 1 * 16, 0, 0.06 * e, -0.96 * e, 0);
  // 2: Oil sump drops DOWN (-Y)
  setTranslateRotX(out, 2 * 16, 0, -0.64 * e, 0, 0);

  // 3: Crankshaft spins around X at CRANK_Y, drops slightly on explode
  const crankWorldY = CRANK_Y - 0.28 * e;
  setTranslateRotX(out, 3 * 16, 0, crankWorldY, 0, theta);

  // 4..7: Pistons (exact crank-slider vertical displacement + exploded lift)
  // 8..11: Connecting rods (exact tilt & wrist-pin tracking)
  for (let c = 0; c < 4; c++) {
    const alpha = theta + CYL_PHASE[c];
    const sinA = Math.sin(alpha);
    const cosA = Math.cos(alpha);
    const ratioSin = (CRANK_R / ROD_L) * sinA;
    const rodCos = Math.sqrt(Math.max(0.01, 1 - ratioSin * ratioSin));
    const rodGamma = -Math.asin(Math.max(-0.98, Math.min(0.98, ratioSin)));

    const exactWristY = CRANK_Y + CRANK_R * cosA + ROD_L * rodCos;
    // On explode, pull pistons upward slightly above rods so every sub-assembly separates crisply
    setTranslateRotX(out, (4 + c) * 16, CYL_X[c], exactWristY + 0.34 * e, 0, 0);
    setTranslateRotX(out, (8 + c) * 16, CYL_X[c], exactWristY + 0.03 * e, 0, rodGamma);
  }

  // 12: Overhead camshaft at y = +1.42, lifts cleanly on explode without clipping viewport top
  setTranslateRotX(out, 12 * 16, 0, 1.40 + 0.96 * e, 0, camTheta);

  // 13: Inertia Flywheel at rear of crankshaft (+X), slides right on explode
  setTranslateRotX(out, 13 * 16, 1.78 + 0.84 * e, crankWorldY, 0, theta);

  for (let k = 14; k < 16; k++) {
    setIdentity(out, k * 16);
  }
}

export const inline4EngineModel: MechanicalModelDef = {
  id: 'inline4-engine',
  name: '四缸往复式内燃机',
  category: '机械原理 · 动力机械',
  pipeline: '凸轮配气 → 缸盖燃烧 → 活塞连杆 → 四拐曲轴 → 飞轮储能',
  defaultYaw: -0.38,
  defaultPitch: 0.22,
  defaultZoom: 6.4,
  parts: PARTS,
  buildParticles,
  updateKinematics,
};
