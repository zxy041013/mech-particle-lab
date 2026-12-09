/**
 * MechLab (mech-particle-lab) · 机械专业 3D 手势粒子实验室
 * Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab)
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import './styles.css';
import { MECHANICAL_MODELS } from './models';
import { ParticleEngine, ParticleRenderMode } from './engine/ParticleEngine';
import { prebuildBuiltinParticles } from './engine/particlePrebuild';
import { AdaptiveQuality } from './engine/AdaptiveQuality';
import { GestureEngine } from './vision/GestureEngine';
import {
  SnapRippleEffect,
  VirtualHandChoreographer,
} from './vision/VirtualHandChoreographer';
import { DouyinDirectorRecorder } from './recorder/DouyinDirectorRecorder';
import { HandPointerOverlayState, OverlayRenderer } from './ui/OverlayRenderer';
import { SoundFX } from './audio/SoundFX';
import { hydrateCustomModel } from './importer/customModel';
import {
  deleteCustomModelRecord,
  loadAllCustomModelRecords,
  saveCustomModelRecord,
} from './importer/storageDB';
import {
  exportBomCSV,
  exportBomMarkdown,
  exportTransparentPNG,
} from './export/DefenseExporter';
import {
  DEFAULT_GESTURE_CONFIG,
  GestureConfig,
  GestureFrameResult,
  GestureName,
  MechanicalModelDef,
  MechanicalPartMeta,
  ParticleGeometryData,
  ShowcaseMode,
} from './types';

const BUILTIN_DOT_COLORS = ['#58d5ff', '#ff8f40', '#c084fc'];

declare global {
  interface Window {
    __stepFrame?: (dtSec: number) => { elapsed: number; finished: boolean };
    __mechReady?: boolean;
  }
}

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element #${id}`);
  return el;
}

class MechParticleApp {
  private glCanvas = $('gl-canvas') as HTMLCanvasElement;
  private overlayCanvas = $('overlay-canvas') as HTMLCanvasElement;
  private calloutLayer = $('callout-layer');
  private videoEl = $('webcam-video') as HTMLVideoElement;

  private engine: ParticleEngine;
  private models: MechanicalModelDef[] = [...MECHANICAL_MODELS];
  private gestureEngine = new GestureEngine();
  private virtualHand = new VirtualHandChoreographer();
  private recorder: DouyinDirectorRecorder;
  private overlay: OverlayRenderer;
  private sound = new SoundFX();

  private config: GestureConfig = { ...DEFAULT_GESTURE_CONFIG };
  private isManualStep = false;
  private virtualShowLoop = true;

  // Showcase state
  private modelIndex = 0;
  private mode: ShowcaseMode = 'assembled';
  private showLabels = true;
  private cleanMode = false;
  private autoDemo = false;
  private autoDemoElapsed = 0;

  // Real-time holographic CT clipping plane state
  private clipAxis: 'none' | 'x' | 'y' | 'z' = 'none';
  private clipOffset = 0;
  private clipInvert = false;
  private clipAutoScan = false;
  private clipScanPhase = 0;

  // Clarity render mode, single-part isolation & standard engineering view lock
  private renderMode: ParticleRenderMode = 'crisp';
  private isolateSelected = false;
  private viewPresetLocked = false;

  // Part spotlight, in-place single-part rotation & principle card state
  private selectedPartId: number | null = null;
  private explainCycleTimer = 0;
  private inspectRotateMode: 'part' | 'assembly' = 'part';
  private targetPartYaw = 0;
  private targetPartPitch = 0;
  private partYaw = 0;
  private partPitch = 0;
  private prevSingleHandPos: { x: number; y: number } | null = null;
  private lastHoverCheckMs = 0;
  private isSpeaking = false;

  // Index-finger mouse-like aiming & dwell/pinch selection state
  private pointerHoverPartId: number | null = null;
  private pointerDwellSec = 0;
  private pointerClickFlash = 0;
  private pointerDwellSelectedId: number | null = null;

  // Smooth camera & physical state
  private targetYaw = MECHANICAL_MODELS[0].defaultYaw;
  private targetPitch = MECHANICAL_MODELS[0].defaultPitch;
  private targetZoom = MECHANICAL_MODELS[0].defaultZoom;
  private yaw = MECHANICAL_MODELS[0].defaultYaw;
  private pitch = MECHANICAL_MODELS[0].defaultPitch;
  private zoom = MECHANICAL_MODELS[0].defaultZoom;
  private explode = 0;
  private targetExplode = 0;
  private speedFactor = 1.0;
  private targetSpeedFactor = 1.0;

  private kinematicTime = 0;
  private simWallTime = 0;
  private lastFrameMs = performance.now();
  private lastAppliedGesture: GestureName = 'NONE';
  private realSnapRipple: { x: number; y: number; elapsed: number } | null = null;

  // FPS counter
  private fpsAccum = 0;
  private fpsFrames = 0;

  // Adaptive render quality + optional performance beacon (?perf=1, logged by scripts/serve-lan.mjs)
  private quality = new AdaptiveQuality();
  private perfBeacon = false;
  private perfFrames: number[] = [];
  private perfElapsed = 0;
  private gpuName = '';
  /** While hands are steering the camera, follow them tightly instead of the slow cinematic ease */
  private handDriveUntil = 0;
  // 👌 pinch-drag rotation: release velocity for a short inertial glide ("fling")
  private spinVelocity = 0;
  private lastGrabDeltaAt = 0;
  private wasGrabbing = false;
  private toastTimer = 0;
  private toastRemainingSec = 0;

  // Pointer orbit state
  private isDragging = false;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragMoved = false;

  // DOM refs
  private elPerfFps = $('perf-fps');
  private elPerfCount = $('perf-count');
  private elModelCategory = $('model-category');
  private elModelSpeedTag = $('model-speed-tag');
  private elModelTitle = $('model-title');
  private elModelPipeline = $('model-pipeline');
  private elStateText = $('state-text');
  private elGestureText = $('gesture-text');
  private elGuideList = $('guide-list');
  private elToast = $('gesture-toast');
  private elModelPillsContainer = $('model-pills-container');
  private elImportBtn = $('btn-import-model');
  private elFileInput = $('model-file-input') as HTMLInputElement;
  private elDropOverlay = $('drop-overlay');
  private dragDepth = 0;

  private elPrincipleCard = $('principle-card');
  private elPSwatch = $('p-swatch');
  private elPEn = $('p-en');
  private elPTitle = $('p-title');
  private elPDesc = $('p-desc');
  private elPFormula = $('p-formula');
  private elPSpecs = $('p-specs');
  private elPCourses = $('p-courses');
  private elPCounter = $('p-counter');

  private elMeterOpenVal = $('meter-open-val');
  private elMeterOpenBar = $('meter-open-bar');
  private elMeterSnapVal = $('meter-snap-val');
  private elMeterSnapBar = $('meter-snap-bar');
  private elMeterBackVal = $('meter-back-val');
  private elMeterBackBar = $('meter-back-bar');

  constructor() {
    console.log(
      '%c MechLab · 3D 手势粒子实验室 %c by @zxy041013 · https://github.com/zxy041013/mech-particle-lab (GNU AGPL-3.0) ',
      'background:#0b192c;color:#58d5ff;font-weight:700;padding:4px 8px;border-radius:4px 0 0 4px;border:1px solid #58d5ff;',
      'background:#070d18;color:#e2e8f0;padding:4px 8px;border-radius:0 4px 4px 0;border:1px solid rgba(88,213,255,0.35);'
    );
    const params = this.applyQueryParams();
    this.isManualStep = params.get('manualStep') === '1';

    // Only the first model is sampled up front; the others are generated in a Web Worker
    // and uploaded as they arrive (or synchronously if the user switches to one earlier).
    this.engine = new ParticleEngine(
      this.glCanvas,
      [this.models[0]],
      this.isManualStep
    );
    this.engine.activeParticleCount = this.config.particleCount;
    this.startBackgroundModelPrebuild();
    this.perfBeacon = params.get('perf') === '1';
    // ?mp=gpu runs hand tracking on the GPU delegate (default: CPU in a worker, see GestureEngine)
    if (params.get('mp') === 'gpu') this.gestureEngine.preferredDelegate = 'GPU';
    try {
      const gl = this.engine.gl;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      this.gpuName = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    } catch {
      this.gpuName = 'unknown';
    }

    this.overlay = new OverlayRenderer(
      this.overlayCanvas,
      this.calloutLayer,
      (partId) => this.selectPart(partId, true)
    );

    this.recorder = new DouyinDirectorRecorder({
      videoEl: this.videoEl,
      glCanvas: this.glCanvas,
      overlayCanvas: this.overlayCanvas,
      getAudioStream: () => this.sound.getAudioStream(),
      getCameraOpacity: () => this.config.cameraOpacity,
      onStatusToast: (msg) => this.showToast(msg),
      onStateChange: (recording) => {
        const btn = $('btn-record-menu');
        const label = $('rec-btn-label');
        const dot = $('rec-dot');
        btn.classList.toggle('rec-live', recording);
        dot.classList.toggle('pulsing', recording);
        label.textContent = recording ? '录制中…' : '抖音录制';
      },
    });

    this.bindUIEvents();
    this.bindImportAndDragDrop();
    this.bindPointerAndKeyboard();
    this.renderModelSwitcherPills();
    this.syncModelUI(true);
    this.syncModeUI();
    this.syncSlidersFromConfig();
    if (!this.isManualStep) {
      void this.restorePersistedCustomModels();
    }

    window.addEventListener('resize', this.handleResize);

    // Optional studio virtual-hand showcase mode (?virtualShow=1)
    if (params.get('virtualShow') === '1') {
      this.virtualShowLoop = !this.isManualStep;
      this.startVirtualHandShow(this.virtualShowLoop);
      // Display realistic live badge during studio capture
      $('btn-camera').classList.add('cam-live');
      $('camera-btn-label').textContent = '手势运行中';
      this.elPerfFps.textContent = '60 FPS';
    }

    if (this.isManualStep) {
      // Deterministic frame-by-frame stepping API for zero-drop 1080p MP4 rendering!
      // Warm up 12 quick frames so initial particles settle cleanly onto Model 0
      for (let i = 0; i < 12; i++) {
        this.renderSingleFrame(1 / 30, true);
      }
      this.virtualHand.start();
      window.__stepFrame = (dtSec: number) => {
        const finished = this.renderSingleFrame(dtSec, false);
        return { elapsed: this.virtualHand.elapsed, finished };
      };
      window.__mechReady = true;
    } else {
      window.__mechReady = true;
      requestAnimationFrame(this.loop);
    }
  }

  private applyQueryParams(): URLSearchParams {
    const params = new URLSearchParams(window.location.search);
    const quality = params.get('quality');
    if (quality === 'record30' || quality === 'medium') {
      this.config.particleCount = 140000;
    } else if (quality === 'low') {
      this.config.particleCount = 80000;
    }
    const pParam = Number(params.get('particles'));
    if (Number.isFinite(pParam) && pParam >= 40000 && pParam <= 200000) {
      this.config.particleCount = Math.round(pParam / 20000) * 20000;
    }
    return params;
  }

  private handleResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.engine.resize(w, h);
    this.overlay.resize(w, h);
  };

  private get currentModel() {
    return this.models[this.modelIndex];
  }

  private showToast(msg: string, durationSec = 2.1): void {
    this.elToast.textContent = msg;
    this.elToast.classList.add('show');
    if (this.isManualStep) {
      this.toastRemainingSec = durationSec;
    } else {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => {
        this.elToast.classList.remove('show');
      }, durationSec * 1000);
    }
  }

  /** Particle buffers produced by the background worker, waiting to be uploaded in model order */
  private prebuiltParticles = new Map<MechanicalModelDef, ParticleGeometryData>();

  private startBackgroundModelPrebuild(): void {
    const pending: number[] = [];
    for (let i = 1; i < MECHANICAL_MODELS.length; i++) pending.push(i);

    const fallback = () => {
      // No worker (or it failed): upload the remaining models a moment after the first frames
      window.setTimeout(() => this.ensureEngineModel(this.models.length - 1), 1200);
    };
    const started = prebuildBuiltinParticles(
      pending,
      this.engine.maxParticles,
      (index, geom) => {
        const def = MECHANICAL_MODELS[index];
        if (!def) return;
        // Ignore late results for models the user already forced a synchronous build of
        if (this.models.indexOf(def) < this.engine.modelCount) return;
        this.prebuiltParticles.set(def, geom);
        this.flushReadyModels();
      },
      fallback
    );
    if (!started) fallback();
  }

  /** Upload, in order, every model whose particles are available without main-thread sampling */
  private flushReadyModels(): void {
    while (this.engine.modelCount < this.models.length) {
      const def = this.models[this.engine.modelCount];
      const prebuilt = this.prebuiltParticles.get(def);
      // Imported models carry a stored buffer (cheap); built-ins wait for the worker
      if (!prebuilt && !def.isCustom) break;
      this.engine.addModel(def, prebuilt);
      this.prebuiltParticles.delete(def);
    }
  }

  /** Make sure models[0..idx] are on the GPU (engine indices must stay aligned with this.models) */
  private ensureEngineModel(idx: number): void {
    while (this.engine.modelCount <= idx && this.engine.modelCount < this.models.length) {
      const def = this.models[this.engine.modelCount];
      this.engine.addModel(def, this.prebuiltParticles.get(def));
      this.prebuiltParticles.delete(def);
    }
  }

  public switchModel(idx: number, withVortex = true, reason?: string): void {
    const nextIdx =
      ((idx % this.models.length) + this.models.length) % this.models.length;
    if (nextIdx === this.modelIndex && withVortex) return;
    this.modelIndex = nextIdx;
    this.ensureEngineModel(nextIdx);
    this.engine.setModelIndex(nextIdx, withVortex);

    const m = this.currentModel;
    this.targetYaw = m.defaultYaw;
    this.targetPitch = m.defaultPitch;
    this.targetZoom = m.defaultZoom;
    this.viewPresetLocked = false;
    this.syncViewPresetButtons('iso');
    this.setIsolateSelected(false);

    if (this.mode === 'slow_explain') {
      this.selectPart(0, false);
    } else {
      this.clearPartSelection();
    }

    this.syncModelUI(true);
    if (withVortex) {
      this.sound.playSnapSwitch();
      this.showToast(reason ?? `✨ 粒子重组 · 切换至 ${m.name}`);
    }
  }

  public setMode(nextMode: ShowcaseMode, viaGesture = false): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;

    if (nextMode === 'assembled') {
      this.targetExplode = 0;
      this.targetSpeedFactor = 1.0;
      this.clearPartSelection();
      this.sound.playAssemble();
      if (viaGesture) this.showToast('✊ 握拳聚合 · 机构精密啮合运转');
    } else if (nextMode === 'exploded') {
      this.targetExplode = 1.0;
      this.targetSpeedFactor = 0.65;
      this.sound.playExplode();
      if (viaGesture) this.showToast('🖐️ 张手拆解 · 机械结构爆炸视图');
    } else if (nextMode === 'slow_explain') {
      this.targetExplode = 0.78;
      this.targetSpeedFactor = 0.22;
      this.explainCycleTimer = 0;
      if (this.selectedPartId === null) {
        this.selectPart(0, false);
      }
      this.sound.playSlowExplain();
      if (viaGesture) this.showToast('🤚 反手翻转 · 0.22× 慢速原理解析');
    }

    this.syncModeUI();
  }

  private selectPart(partId: number, playClick: boolean): void {
    const parts = this.currentModel.parts;
    const part = parts.find((p) => p.id === partId);
    if (!part) return;

    this.selectedPartId = part.id;
    this.explainCycleTimer = 0;
    this.targetPartYaw = 0;
    this.targetPartPitch = 0;
    this.partYaw = 0;
    this.partPitch = 0;
    this.stopSpeech();
    this.engine.setHighlightedMatrices(part.matrixIndices);
    this.renderPrincipleCard(part, parts.length);
    this.elPrincipleCard.classList.remove('hidden');

    if (this.mode === 'assembled' && this.targetExplode < 0.35) {
      this.targetExplode = 0.42;
    }
    if (playClick) this.sound.playClick();
  }

  private clearPartSelection(): void {
    this.selectedPartId = null;
    this.setIsolateSelected(false);
    this.targetPartYaw = 0;
    this.targetPartPitch = 0;
    this.partYaw = 0;
    this.partPitch = 0;
    this.stopSpeech();
    this.engine.setHighlightedMatrices(null);
    this.elPrincipleCard.classList.add('hidden');
    if (this.mode === 'assembled') {
      this.targetExplode = 0;
    }
  }

  private setIsolateSelected(on: boolean): void {
    this.isolateSelected = on && this.selectedPartId !== null;
    this.engine.isolateSelected = this.isolateSelected;
    const btn = document.getElementById('btn-isolate-part');
    if (btn) {
      btn.classList.toggle('isolated', this.isolateSelected);
      btn.textContent = this.isolateSelected ? '👁 显示整机' : '🎯 仅看此件';
    }
  }

  private syncViewPresetButtons(activeView: 'front' | 'top' | 'left' | 'iso' | null): void {
    document.querySelectorAll<HTMLButtonElement>('.view-preset-btn').forEach((btn) => {
      btn.classList.toggle('active', activeView !== null && btn.dataset.view === activeView);
    });
  }

  private cycleRenderMode(): void {
    const order: ParticleRenderMode[] = ['crisp', 'blueprint', 'nebula'];
    const next = order[(order.indexOf(this.renderMode) + 1) % order.length];
    this.renderMode = next;
    this.engine.renderMode = next;
    const meta: Record<ParticleRenderMode, { label: string; toast: string }> = {
      crisp: {
        label: '💎 精密实体',
        toast: '💎 精密实体模式 · 开启真实深度遮挡与锐边立体着色',
      },
      blueprint: {
        label: '📐 CAD 蓝图',
        toast: '📐 CAD 工程蓝图模式 · 高亮锐边棱线透视',
      },
      nebula: {
        label: '✨ 全息星云',
        toast: '✨ 全息星云模式 · 经典粒子光晕效果',
      },
    };
    $('render-mode-label').textContent = meta[next].label;
    this.sound.playClick();
    this.showToast(meta[next].toast, 2.4);
  }

  private setInspectRotateMode(mode: 'part' | 'assembly'): void {
    this.inspectRotateMode = mode;
    $('btn-rot-part').classList.toggle('active', mode === 'part');
    $('btn-rot-assembly').classList.toggle('active', mode === 'assembly');
  }

  private stopSpeech(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.isSpeaking = false;
    const btn = document.getElementById('btn-speak-part');
    if (btn) {
      btn.classList.remove('speaking');
      btn.textContent = '🔊 朗读';
    }
  }

  private toggleSpeakSelectedPart(): void {
    if (this.selectedPartId === null) return;
    if (!('speechSynthesis' in window)) {
      this.showToast('当前浏览器不支持原生语音朗读');
      return;
    }
    if (this.isSpeaking) {
      this.stopSpeech();
      return;
    }
    const part = this.currentModel.parts.find((p) => p.id === this.selectedPartId);
    if (!part) return;

    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(
      `${part.name}。${part.principle} 关联课程：${part.courses.join('、')}。`
    );
    utter.lang = 'zh-CN';
    utter.rate = 1.05;
    utter.onend = () => this.stopSpeech();
    utter.onerror = () => this.stopSpeech();

    this.isSpeaking = true;
    const btn = $('btn-speak-part');
    btn.classList.add('speaking');
    btn.textContent = '⏹ 停止';
    window.speechSynthesis.speak(utter);
  }

  private renderPrincipleCard(part: MechanicalPartMeta, total: number): void {
    this.elPSwatch.style.background = part.accentColor;
    this.elPSwatch.style.boxShadow = `0 0 12px ${part.accentColor}`;
    this.elPEn.textContent = part.enName;
    this.elPTitle.textContent = part.name;
    this.elPDesc.textContent = part.principle;
    this.elPFormula.textContent = part.formula;

    // specs / courses may come from an imported (untrusted) manifest: build DOM with textContent only
    this.elPSpecs.replaceChildren(
      ...part.specs.map((s) => {
        const row = document.createElement('div');
        row.className = 'spec-row';
        const key = document.createElement('span');
        key.className = 'spec-key';
        key.textContent = s.label;
        const val = document.createElement('span');
        val.className = 'spec-val';
        val.textContent = s.value;
        row.append(key, val);
        return row;
      })
    );

    this.elPCourses.replaceChildren(
      ...part.courses.map((c) => {
        const tag = document.createElement('span');
        tag.className = 'course-tag';
        tag.textContent = `《${c}》`;
        return tag;
      })
    );

    this.elPCounter.textContent = `${part.id + 1} / ${total}`;
  }

  private syncModelUI(updateSwitchers: boolean): void {
    const m = this.currentModel;
    this.elModelCategory.textContent = m.category;
    this.elModelTitle.textContent = m.name;
    this.elModelPipeline.textContent = m.pipeline;
    this.overlay.bindModelParts(m.parts);

    if (updateSwitchers) {
      this.elModelPillsContainer
        .querySelectorAll<HTMLButtonElement>('.model-pill[data-model]')
        .forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.model) === this.modelIndex);
        });
    }
  }

  private renderModelSwitcherPills(): void {
    this.elModelPillsContainer.innerHTML = '';
    this.models.forEach((model, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `model-pill${idx === this.modelIndex ? ' active' : ''}`;
      btn.dataset.model = String(idx);
      const dotColor = model.accentDot || BUILTIN_DOT_COLORS[idx % BUILTIN_DOT_COLORS.length];

      const dot = document.createElement('span');
      dot.className = 'pill-dot';
      dot.style.setProperty('--dot', dotColor);
      btn.appendChild(dot);

      const label = document.createElement('span');
      label.textContent = model.name;
      btn.appendChild(label);

      if (model.isCustom) {
        const rm = document.createElement('span');
        rm.className = 'pill-remove';
        rm.title = `删除自定义模型「${model.name}」`;
        rm.textContent = '×';
        rm.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void this.removeCustomModel(idx);
        });
        btn.appendChild(rm);
      }

      btn.addEventListener('click', () => {
        this.autoDemo = false;
        this.stopVirtualHandShow();
        $('btn-demo').classList.remove('active');
        this.switchModel(idx, true);
      });

      this.elModelPillsContainer.appendChild(btn);
    });
  }

  private async restorePersistedCustomModels(): Promise<void> {
    try {
      const records = await loadAllCustomModelRecords();
      if (records.length === 0) return;
      for (const rec of records) {
        this.models.push(hydrateCustomModel(rec));
      }
      // Uploaded once the built-ins before them are on the GPU (keeps indices aligned)
      this.flushReadyModels();
      this.renderModelSwitcherPills();
    } catch {
      // ignore IndexedDB restoration errors gracefully
    }
  }

  private async handleImportFiles(files: File[] | FileList): Promise<void> {
    if (!files || files.length === 0) return;
    this.autoDemo = false;
    this.stopVirtualHandShow();
    $('btn-demo').classList.remove('active');

    this.elImportBtn.classList.add('loading');
    const prevBtnText = this.elImportBtn.querySelector('span:last-child')!.textContent;
    this.elImportBtn.querySelector('span:last-child')!.textContent = '解析中…';

    try {
      // three.js loaders + OpenCASCADE glue live in a separate chunk, fetched only on first import
      this.showToast('⚙️ 正在加载本地模型解析器…', 6.0);
      const { importModelFiles } = await this.loadImporter();
      const res = await importModelFiles(files, (stage) => {
        this.showToast(`⚙️ ${stage}`, 6.0);
      });

      const def = hydrateCustomModel(res.record);
      this.models.push(def);
      const newIdx = this.models.length - 1;
      this.ensureEngineModel(newIdx);
      await saveCustomModelRecord(res.record);
      this.renderModelSwitcherPills();

      // Switch immediately with vortex morph!
      this.switchModel(newIdx, true);
      this.setMode('assembled', false);

      if (res.hasManifest) {
        this.showToast(
          `✨ 已导入增强包「${def.name}」（${def.parts.length} 部件 · 含原理卡与运动配置）`,
          4.2
        );
      } else if (res.record.isSingleShellFallback) {
        this.showToast(
          `✨ 已导入整体模型「${def.name}」（张手粒子扩散；深度拆件与原理卡可用仓库 skills/ 生成 .mechlab.zip）`,
          5.2
        );
      } else if (res.usedShellSplit) {
        this.showToast(
          `✨ 已导入「${def.name}」并自动拆壳为 ${def.parts.length} 个独立部件，已本地保存`,
          4.2
        );
      } else {
        this.showToast(
          `✨ 已导入「${def.name}」（${def.parts.length} 个独立部件），刷新不丢失`,
          4.0
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入模型失败';
      this.showToast(`⚠️ 导入失败：${msg}`, 4.5);
    } finally {
      this.elImportBtn.classList.remove('loading');
      this.elImportBtn.querySelector('span:last-child')!.textContent = prevBtnText || '导入模型';
      this.elFileInput.value = '';
    }
  }

  private async removeCustomModel(idx: number): Promise<void> {
    const target = this.models[idx];
    if (!target?.isCustom) return;

    await deleteCustomModelRecord(target.id);
    if (idx < this.engine.modelCount) {
      this.engine.removeModel(idx);
    }
    this.prebuiltParticles.delete(target);
    this.models.splice(idx, 1);

    if (this.modelIndex >= this.models.length) {
      this.modelIndex = Math.max(0, this.models.length - 1);
    } else if (this.modelIndex > idx) {
      this.modelIndex--;
    }

    this.ensureEngineModel(this.modelIndex);
    this.engine.setModelIndex(this.modelIndex, true);
    this.clearPartSelection();
    this.renderModelSwitcherPills();
    this.syncModelUI(true);
    this.showToast(`已移除自定义模型「${target.name}」`);
  }

  private importerModule: Promise<typeof import('./importer/modelImporter')> | null = null;

  /** Lazy-load (and cache) the heavy import pipeline; retry on next call if the chunk failed to load */
  private loadImporter(): Promise<typeof import('./importer/modelImporter')> {
    if (!this.importerModule) {
      this.importerModule = import('./importer/modelImporter').catch((err) => {
        this.importerModule = null;
        throw err;
      });
    }
    return this.importerModule;
  }

  private bindImportAndDragDrop(): void {
    // Warm the importer chunk as soon as the user shows intent (hover button / start dragging a file)
    const warmImporter = () => {
      void this.loadImporter().catch(() => undefined);
    };
    this.elImportBtn.addEventListener('pointerenter', warmImporter, { once: true });

    this.elImportBtn.addEventListener('click', () => {
      this.elFileInput.click();
    });

    this.elFileInput.addEventListener('change', () => {
      if (this.elFileInput.files && this.elFileInput.files.length > 0) {
        void this.handleImportFiles(this.elFileInput.files);
      }
    });

    window.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      warmImporter();
      this.dragDepth++;
      this.elDropOverlay.classList.remove('hidden');
    });

    window.addEventListener('dragover', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) {
        this.elDropOverlay.classList.add('hidden');
      }
    });

    window.addEventListener('drop', (e) => {
      if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      this.dragDepth = 0;
      this.elDropOverlay.classList.add('hidden');
      void this.handleImportFiles(e.dataTransfer.files);
    });
  }

  private syncModeUI(): void {
    const statusMap: Record<ShowcaseMode, string> = {
      assembled: '已成形 · 机构运转中',
      exploded: '已拆解 · 爆炸视图',
      slow_explain: '慢速讲解 · 部件剖析',
    };
    this.elStateText.textContent = statusMap[this.mode];

    const speedNum = (this.targetSpeedFactor * this.config.kinematicSpeed).toFixed(2);
    this.elModelSpeedTag.textContent =
      this.mode === 'slow_explain' ? `${speedNum}× 慢速剖析` : `${speedNum}× 实时联动`;

    $('chip-fist').classList.toggle('active', this.mode === 'assembled');
    $('chip-open').classList.toggle('active', this.mode === 'exploded');
    $('chip-backhand').classList.toggle('active', this.mode === 'slow_explain');

    // With the camera on, teach the hand gestures; otherwise the mouse / keyboard equivalents
    const handHints = this.gestureEngine.isRunning;
    const hints = handHints
      ? this.mode === 'assembled'
        ? [
            ['👌 捏住拖动', '像抓住模型一样转动（松手会顺势滑一下）'],
            ['✌️ 剪刀手上下移', '向上放大、向下缩小'],
            ['张开手 / 反手', '分层拆解爆炸图或 0.22× 慢速讲解'],
            ['打响指', '20 万粒子涡旋切换下一机械模型'],
          ]
        : this.mode === 'exploded'
          ? [
              ['👌 捏住拖动', '旋转整机；选中零件时只转该零件'],
              ['✌️ 剪刀手上下移', '向上放大、向下缩小'],
              ['☝️ 食指指向', '悬停或捏合选中零件看原理'],
              ['握拳', '立即聚合装配，恢复全速啮合'],
            ]
          : [
              ['👌 捏住拖动', '转动当前讲解的零件'],
              ['✌️ 剪刀手上下移', '放大缩小看细节'],
              ['握拳', '退出慢速讲解并重新装配'],
              ['打响指', '涡旋重组切换下一个机构'],
            ]
      : this.mode === 'assembled'
        ? [
            ['单击 3D 零件', '直接选中聚焦、左右把玩并看介绍'],
            ['拖拽 / A·D 键', '360° 左右转动整机或当前零件'],
            ['张开手 / 反手', '分层拆解爆炸图或 0.22× 慢速讲解'],
            ['打响指', '20 万粒子涡旋切换下一机械模型'],
          ]
        : this.mode === 'exploded'
          ? [
              ['单击任意零件', '高亮聚焦并打开原理介绍与单独旋转'],
              ['左右拖拽 / 滚轮', '360° 旋转与缩放当前零件或整机'],
              ['握拳', '立即聚合装配，恢复全速啮合'],
              ['打响指', '切换至下一个机械专业展品'],
            ]
          : [
              ['单击任意零件', '自由切换讲解部件并左右旋转把玩'],
              ['握拳', '退出慢速讲解并重新装配'],
              ['← / → 方向键', '切换当前剖析的机械零件'],
              ['打响指', '涡旋重组切换下一个机构'],
            ];

    this.elGuideList.innerHTML = hints
      .map(
        ([k, desc]) =>
          `<li><span class="g-key">${k}</span><span class="g-sep">—</span><span>${desc}</span></li>`
      )
      .join('');
  }

  private startVirtualHandShow(loop = true): void {
    this.autoDemo = false;
    $('btn-demo').classList.remove('active');
    this.virtualShowLoop = loop;
    this.virtualHand.start();
    this.switchModel(0, false);
    this.setMode('assembled', false);
    $('btn-record-menu').classList.add('virtual-live');
    $('virtual-hand-menu-title').textContent = '停止全息虚拟手势演播';
  }

  private stopVirtualHandShow(): void {
    this.virtualHand.stop();
    $('btn-record-menu').classList.remove('virtual-live');
    $('virtual-hand-menu-title').textContent = '30s 全息虚拟手势演播';
    if (!this.gestureEngine.isRunning) {
      this.elGestureText.textContent = '待机（可键鼠操作）';
    }
  }

  private bindUIEvents(): void {
    // 2x2 Action chips
    $('chip-snap').addEventListener('click', () => {
      this.autoDemo = false;
      this.stopVirtualHandShow();
      $('btn-demo').classList.remove('active');
      this.switchModel(this.modelIndex + 1, true, '🫰 响指触发 · 20 万粒子涡旋切换');
    });
    $('chip-fist').addEventListener('click', () => {
      this.autoDemo = false;
      this.stopVirtualHandShow();
      $('btn-demo').classList.remove('active');
      this.setMode('assembled');
    });
    $('chip-open').addEventListener('click', () => {
      this.autoDemo = false;
      this.stopVirtualHandShow();
      $('btn-demo').classList.remove('active');
      this.setMode('exploded');
    });
    $('chip-backhand').addEventListener('click', () => {
      this.autoDemo = false;
      this.stopVirtualHandShow();
      $('btn-demo').classList.remove('active');
      this.setMode('slow_explain');
    });

    // Recorder popover menu
    const recMenuBtn = $('btn-record-menu');
    const recPopover = $('recorder-popover');
    const exportMenuBtn = $('btn-export-menu');
    const exportPopover = $('export-popover');

    recMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      exportPopover.classList.add('hidden');
      if (this.recorder.isRecording) {
        this.recorder.stop();
        return;
      }
      recPopover.classList.toggle('hidden');
    });

    exportMenuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      recPopover.classList.add('hidden');
      exportPopover.classList.toggle('hidden');
    });

    window.addEventListener('click', () => {
      recPopover.classList.add('hidden');
      exportPopover.classList.add('hidden');
    });
    recPopover.addEventListener('click', (e) => e.stopPropagation());
    exportPopover.addEventListener('click', (e) => e.stopPropagation());

    // Defense Asset Exporter actions
    $('btn-export-png-clean').addEventListener('click', async () => {
      exportPopover.classList.add('hidden');
      try {
        const file = await exportTransparentPNG({
          glCanvas: this.glCanvas,
          overlayCanvas: this.overlayCanvas,
          calloutLayer: this.calloutLayer,
          renderWebGLSync: (includeReticle) => this.engine.renderExportFrame(includeReticle),
          model: this.currentModel,
          includeAnnotations: false,
        });
        this.sound.playClick();
        this.showToast(`🖼️ 已导出透明底纯模型 PNG：${file}`, 3.0);
      } catch (err) {
        this.showToast(`⚠️ 导出失败：${err instanceof Error ? err.message : '未知错误'}`, 3.2);
      }
    });

    $('btn-export-png-labeled').addEventListener('click', async () => {
      exportPopover.classList.add('hidden');
      try {
        const file = await exportTransparentPNG({
          glCanvas: this.glCanvas,
          overlayCanvas: this.overlayCanvas,
          calloutLayer: this.calloutLayer,
          renderWebGLSync: (includeReticle) => this.engine.renderExportFrame(includeReticle),
          model: this.currentModel,
          includeAnnotations: true,
        });
        this.sound.playClick();
        this.showToast(`🏷️ 已导出透明底标注图 PNG：${file}`, 3.0);
      } catch (err) {
        this.showToast(`⚠️ 导出失败：${err instanceof Error ? err.message : '未知错误'}`, 3.2);
      }
    });

    $('btn-export-bom-md').addEventListener('click', () => {
      exportPopover.classList.add('hidden');
      const file = exportBomMarkdown(this.currentModel);
      this.sound.playClick();
      this.showToast(`📋 已导出 BOM 原理表（Markdown）：${file}`, 3.0);
    });

    $('btn-export-bom-csv').addEventListener('click', () => {
      exportPopover.classList.add('hidden');
      const file = exportBomCSV(this.currentModel);
      this.sound.playClick();
      this.showToast(`📊 已导出 BOM 明细表（WPS/Excel CSV）：${file}`, 3.0);
    });

    // Real-time CT Clipping Plane HUD controls
    const sliceBar = $('slice-bar');
    const sliceSlider = $('slice-offset-slider') as HTMLInputElement;
    const syncSliceUI = () => {
      const active = this.clipAxis !== 'none';
      $('btn-slice').classList.toggle('slice-live', active);
      $('slice-btn-label').textContent = active
        ? `CT ${this.clipAxis.toUpperCase()} 剖切`
        : 'CT 剖切';
      sliceBar.querySelectorAll<HTMLButtonElement>('.slice-axis-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.axis === this.clipAxis);
      });
      sliceSlider.value = this.clipOffset.toFixed(2);
      $('slice-offset-val').textContent = this.clipOffset.toFixed(2);
      $('btn-slice-invert').classList.toggle('active', this.clipInvert);
      $('btn-slice-scan').classList.toggle('active', this.clipAutoScan);
    };

    const toggleSlicePanel = () => {
      const opening = sliceBar.classList.contains('hidden');
      if (opening) {
        sliceBar.classList.remove('hidden');
        if (this.clipAxis === 'none') {
          this.clipAxis = 'x';
          this.clipOffset = 0;
          this.clipInvert = false;
          this.clipAutoScan = false;
        }
        syncSliceUI();
        this.sound.playClick();
        this.showToast(`🔪 全息 CT 剖切已开启（${this.clipAxis.toUpperCase()} 轴）· 可直接点击内部零件`, 2.8);
      } else {
        sliceBar.classList.add('hidden');
        this.clipAxis = 'none';
        this.clipAutoScan = false;
        syncSliceUI();
        this.sound.playClick();
        this.showToast('已关闭 CT 剖切面');
      }
    };

    $('btn-slice').addEventListener('click', toggleSlicePanel);
    $('btn-slice-close').addEventListener('click', () => {
      sliceBar.classList.add('hidden');
      this.clipAxis = 'none';
      this.clipAutoScan = false;
      syncSliceUI();
      this.sound.playClick();
    });

    sliceBar.querySelectorAll<HTMLButtonElement>('.slice-axis-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const axis = (btn.dataset.axis || 'none') as 'none' | 'x' | 'y' | 'z';
        this.clipAxis = axis;
        if (axis === 'none') {
          this.clipAutoScan = false;
        }
        syncSliceUI();
        this.sound.playClick();
      });
    });

    sliceSlider.addEventListener('input', () => {
      this.clipAutoScan = false;
      this.clipOffset = Number(sliceSlider.value);
      if (this.clipAxis === 'none') {
        this.clipAxis = 'x';
      }
      syncSliceUI();
    });

    $('btn-slice-invert').addEventListener('click', () => {
      this.clipInvert = !this.clipInvert;
      if (this.clipAxis === 'none') this.clipAxis = 'x';
      syncSliceUI();
      this.sound.playClick();
    });

    $('btn-slice-scan').addEventListener('click', () => {
      if (this.clipAxis === 'none') this.clipAxis = 'x';
      this.clipAutoScan = !this.clipAutoScan;
      if (this.clipAutoScan) {
        this.clipScanPhase = Math.asin(Math.max(-1, Math.min(1, this.clipOffset / 1.45)));
      }
      syncSliceUI();
      this.sound.playClick();
    });

    $('btn-start-real-rec').addEventListener('click', async () => {
      recPopover.classList.add('hidden');
      this.stopVirtualHandShow();
      this.autoDemo = false;
      $('btn-demo').classList.remove('active');

      // Ensure webcam gesture tracking & subtle foley audio are live for real-hand recording
      if (!this.gestureEngine.isRunning) {
        await this.toggleCamera();
      }
      if (!this.sound.enabled) {
        this.sound.setEnabled(true);
        $('btn-sound').classList.add('active');
      }
      // Reset to Model 0 assembled so user starts cleanly at 00:00
      this.switchModel(0, false);
      this.setMode('assembled', false);
      await this.recorder.start();
    });

    $('btn-stop-rec').addEventListener('click', () => {
      this.recorder.stop();
    });

    $('btn-toggle-virtual-hand').addEventListener('click', () => {
      recPopover.classList.add('hidden');
      if (this.virtualHand.active) {
        this.stopVirtualHandShow();
        this.showToast('已停止全息虚拟手势演播');
      } else {
        this.startVirtualHandShow(true);
        this.showToast('✨ 30s 全息虚拟手势演播开始（21 关键点实时操控）');
      }
    });

    // Expandable gesture parameter tuner drawer
    const toggleBtn = $('btn-toggle-tuner');
    const drawer = $('tuner-drawer');
    toggleBtn.addEventListener('click', () => {
      const expanded = toggleBtn.getAttribute('aria-expanded') === 'true';
      toggleBtn.setAttribute('aria-expanded', String(!expanded));
      toggleBtn.querySelector('span')!.textContent = expanded ? '展开' : '收起';
      drawer.classList.toggle('collapsed', expanded);
    });

    // Bind tuning sliders
    this.bindSlider('cfg-fist', 'val-fist', (v) => {
      this.config.fistThreshold = v;
      return v.toFixed(2);
    });
    this.bindSlider('cfg-open', 'val-open', (v) => {
      this.config.openThreshold = v;
      return v.toFixed(2);
    });
    this.bindSlider('cfg-snap-dist', 'val-snap-dist', (v) => {
      this.config.snapPinchDist = v;
      return v.toFixed(2);
    });
    this.bindSlider('cfg-snap-vel', 'val-snap-vel', (v) => {
      this.config.snapVelocity = v;
      return v.toFixed(2);
    });
    this.bindSlider('cfg-hold', 'val-hold', (v) => {
      this.config.holdMs = Math.round(v);
      return `${Math.round(v)}ms`;
    });
    this.bindSlider('cfg-speed', 'val-speed', (v) => {
      this.config.kinematicSpeed = v;
      this.syncModeUI();
      return `${v.toFixed(2)}×`;
    });
    this.bindSlider('cfg-cam-opacity', 'val-cam-opacity', (v) => {
      this.config.cameraOpacity = v / 100;
      document.documentElement.style.setProperty('--cam-opacity', String(this.config.cameraOpacity));
      return `${Math.round(v)}%`;
    });
    this.bindSlider('cfg-particles', 'val-particles', (v) => {
      const count = Math.round(v);
      this.config.particleCount = count;
      this.applyQualityLevel();
      return `${Math.round(count / 10000)}万`;
    });

    $('btn-reset-cfg').addEventListener('click', () => {
      this.config = { ...DEFAULT_GESTURE_CONFIG };
      this.applyQualityLevel();
      this.syncSlidersFromConfig();
      this.syncModeUI();
      this.showToast('已恢复推荐手势防误触阈值');
    });

    $('btn-reset-view').addEventListener('click', () => {
      const m = this.currentModel;
      this.targetYaw = m.defaultYaw;
      this.targetPitch = m.defaultPitch;
      this.targetZoom = m.defaultZoom;
      this.showToast('3D 视角已回正');
    });

    // Principle Card controls (close, stepper, isolate, voice intro, single-part left/right rotation!)
    $('btn-close-principle').addEventListener('click', () => this.clearPartSelection());
    $('btn-isolate-part').addEventListener('click', () => {
      if (this.selectedPartId === null) return;
      this.setIsolateSelected(!this.isolateSelected);
      this.sound.playClick();
      this.showToast(
        this.isolateSelected ? '🎯 已进入孤立查看：仅显示当前零件' : '👁 已恢复整机显示',
        2.0
      );
    });
    $('btn-speak-part').addEventListener('click', () => this.toggleSpeakSelectedPart());

    // Render Clarity Mode cycling (Crisp CAD Solid / CAD Blueprint / Holographic Nebula)
    $('btn-render-mode').addEventListener('click', () => this.cycleRenderMode());

    // Standard Engineering View Presets (Front / Top / Left / Isometric)
    $('view-presets').querySelectorAll<HTMLButtonElement>('.view-preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const view = (btn.dataset.view || 'iso') as 'front' | 'top' | 'left' | 'iso';
        this.autoDemo = false;
        this.stopVirtualHandShow();
        $('btn-demo').classList.remove('active');
        const m = this.currentModel;
        if (view === 'front') {
          this.targetYaw = 0;
          this.targetPitch = 0;
          this.viewPresetLocked = true;
          this.showToast('🧊 主视图（正视）· 已锁定水平视角', 1.8);
        } else if (view === 'top') {
          this.targetYaw = 0;
          this.targetPitch = 1.46;
          this.viewPresetLocked = true;
          this.showToast('🧊 俯视图（顶视）· 已锁定垂直俯视', 1.8);
        } else if (view === 'left') {
          this.targetYaw = -Math.PI / 2;
          this.targetPitch = 0;
          this.viewPresetLocked = true;
          this.showToast('🧊 左视图（侧视）· 已锁定侧视视角', 1.8);
        } else {
          this.targetYaw = m.defaultYaw;
          this.targetPitch = m.defaultPitch;
          this.targetZoom = m.defaultZoom;
          this.viewPresetLocked = false;
          this.showToast('🧊 等轴测视角（已恢复默认）', 1.8);
        }
        this.syncViewPresetButtons(view);
        this.sound.playClick();
      });
    });
    $('btn-prev-part').addEventListener('click', () => this.stepSelectedPart(-1));
    $('btn-next-part').addEventListener('click', () => this.stepSelectedPart(1));

    $('btn-rot-part').addEventListener('click', () => {
      this.setInspectRotateMode('part');
      this.showToast('🔄 当前拖拽/手势将原地左右转动选中零件');
    });
    $('btn-rot-assembly').addEventListener('click', () => {
      this.setInspectRotateMode('assembly');
      this.showToast('🔄 当前拖拽/手势将旋转整机视角');
    });
    $('btn-part-rot-left').addEventListener('click', () => {
      if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
        this.targetPartYaw -= Math.PI / 4;
      } else {
        this.targetYaw -= Math.PI / 4;
      }
      this.sound.playClick();
    });
    $('btn-part-rot-right').addEventListener('click', () => {
      if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
        this.targetPartYaw += Math.PI / 4;
      } else {
        this.targetYaw += Math.PI / 4;
      }
      this.sound.playClick();
    });
    $('btn-part-rot-reset').addEventListener('click', () => {
      this.targetPartYaw = 0;
      this.targetPartPitch = 0;
      const m = this.currentModel;
      if (this.inspectRotateMode === 'assembly') {
        this.targetYaw = m.defaultYaw;
        this.targetPitch = m.defaultPitch;
      }
      this.sound.playClick();
    });

    // Top-right toolbar
    $('btn-camera').addEventListener('click', () => void this.toggleCamera());
    $('btn-demo').addEventListener('click', () => this.toggleAutoDemo());
    $('btn-labels').addEventListener('click', () => {
      this.showLabels = !this.showLabels;
      $('btn-labels').classList.toggle('active', this.showLabels);
    });
    $('btn-sound').addEventListener('click', () => {
      const on = this.sound.toggle();
      $('btn-sound').classList.toggle('active', on);
      this.showToast(on ? '🔊 机械交互音效已开启' : '🔇 交互音效已静音');
    });
    $('btn-clean').addEventListener('click', () => {
      this.cleanMode = !this.cleanMode;
      document.body.classList.toggle('clean-mode', this.cleanMode);
      $('btn-clean').classList.toggle('active', this.cleanMode);
      this.showToast(this.cleanMode ? '🎬 录屏纯净模式（按 H 恢复面板）' : '已恢复控制面板');
    });
    $('btn-fullscreen').addEventListener('click', () => {
      if (!document.fullscreenElement) {
        void document.documentElement.requestFullscreen?.();
      } else {
        void document.exitFullscreen?.();
      }
    });
  }

  private bindSlider(
    inputId: string,
    labelId: string,
    onChange: (val: number) => string
  ): void {
    const input = $(inputId) as HTMLInputElement;
    const label = $(labelId);
    input.addEventListener('input', () => {
      label.textContent = onChange(Number(input.value));
    });
  }

  private syncSlidersFromConfig(): void {
    const set = (id: string, val: number, labelId: string, text: string) => {
      ($(id) as HTMLInputElement).value = String(val);
      $(labelId).textContent = text;
    };
    set('cfg-fist', this.config.fistThreshold, 'val-fist', this.config.fistThreshold.toFixed(2));
    set('cfg-open', this.config.openThreshold, 'val-open', this.config.openThreshold.toFixed(2));
    set('cfg-snap-dist', this.config.snapPinchDist, 'val-snap-dist', this.config.snapPinchDist.toFixed(2));
    set('cfg-snap-vel', this.config.snapVelocity, 'val-snap-vel', this.config.snapVelocity.toFixed(2));
    set('cfg-hold', this.config.holdMs, 'val-hold', `${this.config.holdMs}ms`);
    set('cfg-speed', this.config.kinematicSpeed, 'val-speed', `${this.config.kinematicSpeed.toFixed(2)}×`);
    set(
      'cfg-cam-opacity',
      Math.round(this.config.cameraOpacity * 100),
      'val-cam-opacity',
      `${Math.round(this.config.cameraOpacity * 100)}%`
    );
    set(
      'cfg-particles',
      this.config.particleCount,
      'val-particles',
      `${Math.round(this.config.particleCount / 10000)}万`
    );
    // Show what is actually rendered (adaptive quality may cap the slider value)
    this.elPerfCount.textContent = `${Math.round(this.engine.activeParticleCount / 1000)}k`;
    document.documentElement.style.setProperty('--cam-opacity', String(this.config.cameraOpacity));
  }

  private stepSelectedPart(delta: number): void {
    const parts = this.currentModel.parts;
    const cur = this.selectedPartId ?? 0;
    const next = ((cur + delta) % parts.length + parts.length) % parts.length;
    this.explainCycleTimer = 0;
    this.selectPart(next, true);
  }

  private async toggleCamera(): Promise<void> {
    const btn = $('btn-camera');
    const label = $('camera-btn-label');

    if (this.gestureEngine.isRunning) {
      this.gestureEngine.stop();
      this.videoEl.classList.remove('active');
      btn.classList.remove('cam-live');
      label.textContent = '开启手势';
      this.elGestureText.textContent = '待机（可键鼠操作）';
      this.showToast('摄像头手势识别已关闭');
      this.syncModeUI();
      return;
    }

    this.stopVirtualHandShow();
    label.textContent = '加载模型…';
    try {
      await this.gestureEngine.start(this.videoEl);
      this.videoEl.classList.add('active');
      btn.classList.add('cam-live');
      label.textContent = '手势运行中';
      this.elGestureText.textContent = '已就绪 · 请伸手';
      this.showToast('🖐️ 手势已就绪 · 👌 捏住拖动旋转 · ✌️ 剪刀手上下缩放', 3.2);
      this.syncModeUI();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '无法打开摄像头';
      label.textContent = '开启手势';
      this.showToast(`⚠️ ${msg}（可直接使用鼠标、按钮或「30s 虚拟手势演播」）`);
    }
  }

  private toggleAutoDemo(): void {
    this.stopVirtualHandShow();
    this.autoDemo = !this.autoDemo;
    this.autoDemoElapsed = 0;
    $('btn-demo').classList.toggle('active', this.autoDemo);
    if (this.autoDemo) {
      this.setMode('assembled');
      this.showToast('🎬 自动演播脚本已开启（适合录屏展示）');
    } else {
      this.showToast('已暂停自动演播');
    }
  }

  private bindPointerAndKeyboard(): void {
    this.glCanvas.addEventListener('pointerdown', (e) => {
      this.isDragging = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;
      this.dragMoved = false;
      this.glCanvas.setPointerCapture(e.pointerId);
    });

    this.glCanvas.addEventListener('pointermove', (e) => {
      if (!this.isDragging) {
        // Lightweight throttled hover cursor feedback (~15Hz) so clickable 3D parts feel tactile
        const now = performance.now();
        if (now - this.lastHoverCheckMs > 65) {
          this.lastHoverCheckMs = now;
          const rect = this.glCanvas.getBoundingClientRect();
          const hitMatrix = this.engine.pickPartAtScreen(
            e.clientX - rect.left,
            e.clientY - rect.top,
            this.explode
          );
          this.glCanvas.classList.toggle('hover-part', hitMatrix !== null);
        }
        return;
      }

      const dx = e.clientX - this.dragStartX;
      const dy = e.clientY - this.dragStartY;
      if (Math.hypot(dx, dy) > 5) this.dragMoved = true;
      this.dragStartX = e.clientX;
      this.dragStartY = e.clientY;

      if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
        // Rotate ONLY the selected 3D mechanical part around its own center!
        this.targetPartYaw += dx * 0.0085;
        this.targetPartPitch = Math.max(-1.25, Math.min(1.25, this.targetPartPitch + dy * 0.0075));
      } else {
        // Rotate the whole 3D mechanical assembly smoothly 360°
        if (this.viewPresetLocked) {
          this.viewPresetLocked = false;
          this.syncViewPresetButtons(null);
        }
        this.targetYaw -= dx * 0.0068;
        this.targetPitch = Math.max(-1.46, Math.min(1.46, this.targetPitch + dy * 0.0055));
      }
    });

    this.glCanvas.addEventListener('pointerup', (e) => {
      if (this.isDragging && !this.dragMoved) {
        // Direct 3D single-click part picking!
        const rect = this.glCanvas.getBoundingClientRect();
        const hitMatrix = this.engine.pickPartAtScreen(
          e.clientX - rect.left,
          e.clientY - rect.top,
          this.explode
        );
        if (hitMatrix !== null) {
          const hitPart = this.currentModel.parts.find((p) =>
            p.matrixIndices.includes(hitMatrix)
          );
          if (hitPart) {
            this.autoDemo = false;
            this.stopVirtualHandShow();
            $('btn-demo').classList.remove('active');
            this.selectPart(hitPart.id, true);
            this.showToast(`🔍 已选中「${hitPart.name}」· 拖拽或按 A/D 可左右转动观察`, 2.8);
          }
        } else if (this.selectedPartId !== null && this.mode !== 'slow_explain') {
          this.clearPartSelection();
        }
      }
      this.isDragging = false;
      try {
        this.glCanvas.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    });

    this.glCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.targetZoom = Math.max(3.6, Math.min(10.8, this.targetZoom + e.deltaY * 0.0038));
      },
      { passive: false }
    );

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (key >= '1' && key <= '9') {
        const idx = Number(key) - 1;
        if (idx < this.models.length) {
          this.stopVirtualHandShow();
          this.switchModel(idx, true);
        }
      }
      else if (key === 'a') {
        if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
          this.targetPartYaw -= 0.42;
        } else {
          this.targetYaw -= 0.42;
        }
      }
      else if (key === 'd') {
        if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
          this.targetPartYaw += 0.42;
        } else {
          this.targetYaw += 0.42;
        }
      }
      else if (key === 'f') { this.stopVirtualHandShow(); this.setMode('assembled'); }
      else if (key === 'o') { this.stopVirtualHandShow(); this.setMode('exploded'); }
      else if (key === 'b') { this.stopVirtualHandShow(); this.setMode('slow_explain'); }
      else if (key === 'n') {
        this.stopVirtualHandShow();
        this.switchModel(this.modelIndex + 1, true, '🫰 响指触发 · 切换下一个机械机构');
      }
      else if (key === 'c') void this.toggleCamera();
      else if (key === 'v') this.cycleRenderMode();
      else if (key === 'x') $('btn-slice').click();
      else if (key === 'l') $('btn-labels').click();
      else if (key === 'm') $('btn-sound').click();
      else if (key === 'h') $('btn-clean').click();
      else if (e.code === 'Space') {
        e.preventDefault();
        this.toggleAutoDemo();
      } else if (e.key === 'ArrowRight' && this.selectedPartId !== null) {
        this.stepSelectedPart(1);
      } else if (e.key === 'ArrowLeft' && this.selectedPartId !== null) {
        this.stepSelectedPart(-1);
      }
    });
  }

  private updateAutoDemo(dt: number): void {
    this.autoDemoElapsed += dt;
    this.targetYaw += dt * 0.24;

    if (this.autoDemoElapsed < 4.4) {
      if (this.mode !== 'assembled') this.setMode('assembled');
    } else if (this.autoDemoElapsed < 9.2) {
      if (this.mode !== 'exploded') this.setMode('exploded');
    } else if (this.autoDemoElapsed < 16.5) {
      if (this.mode !== 'slow_explain') this.setMode('slow_explain');
    } else {
      this.autoDemoElapsed = 0;
      this.setMode('assembled');
      this.switchModel(this.modelIndex + 1, true);
    }
  }

  private updateGestureMetersUI(gestureRes: GestureFrameResult): void {
    this.elMeterOpenVal.textContent = gestureRes.opennessMeter.toFixed(2);
    this.elMeterOpenBar.style.width = `${Math.min(100, gestureRes.opennessMeter * 100).toFixed(0)}%`;
    this.elMeterSnapVal.textContent = gestureRes.snapImpulseMeter.toFixed(2);
    this.elMeterSnapBar.style.width = `${Math.min(100, (gestureRes.snapImpulseMeter / 2.6) * 100).toFixed(0)}%`;
    this.elMeterBackVal.textContent = gestureRes.backhandMeter > 0.35 ? '手背' : '掌心';
    this.elMeterBackBar.style.width = `${Math.min(100, gestureRes.backhandMeter * 100).toFixed(0)}%`;

    const gestureLabelMap: Record<GestureName, string> = {
      NONE: gestureRes.hands.length > 0 ? '追踪中' : '等待手部入镜',
      FIST: '握拳 · 聚合',
      OPEN_PALM: '张手 · 拆解',
      SNAP: '响指 · 切换',
      BACKHAND: '反手 · 慢速讲解',
      TWO_HANDS: '双手 · 缩放旋转',
      POINT: '食指 · 瞄准选件',
      PINCH_ROTATE: '👌 捏住拖动 · 旋转',
      V_ZOOM: '✌️ 剪刀手上下 · 缩放',
    };
    this.elGestureText.textContent = gestureLabelMap[gestureRes.activeGesture];
  }

  /**
   * Core simulation & rendering step (used by both live 60fps RAF and deterministic MP4 frame capture).
   */
  private renderSingleFrame(dt: number, isWarmup: boolean): boolean {
    this.simWallTime += dt;

    // Update toast timer cleanly during deterministic manual stepping
    if (this.isManualStep && this.toastRemainingSec > 0) {
      this.toastRemainingSec -= dt;
      if (this.toastRemainingSec <= 0) {
        this.elToast.classList.remove('show');
      }
    }

    let handWorld: [number, number, number] = [0, 0, 99];
    let handStrength = 0;
    let activeHands: GestureFrameResult['hands'] = [];
    let snapRipple: SnapRippleEffect | null = null;
    let handPointer: HandPointerOverlayState | null = null;
    let isVirtual = false;
    let virtualFinished = false;

    if (this.virtualHand.active && !isWarmup) {
      isVirtual = true;
      const aspect = window.innerWidth / Math.max(1, window.innerHeight);
      const tick = this.virtualHand.tick(dt, aspect, this.virtualShowLoop);
      virtualFinished = tick.finished;
      activeHands = tick.gesture.hands;
      snapRipple = tick.snapRipple;
      this.updateGestureMetersUI(tick.gesture);

      // Sync exact storyboard transitions with authentic visual feedback
      if (tick.gesture.snapTriggered) {
        this.switchModel(
          tick.desiredModelIndex,
          true,
          `🫰 响指识别 · 20 万粒子涡旋切换「${MECHANICAL_MODELS[tick.desiredModelIndex].name}」`
        );
      } else if (tick.desiredModelIndex !== this.modelIndex && this.virtualHand.elapsed < 0.2) {
        this.switchModel(tick.desiredModelIndex, false);
      }

      if (tick.desiredMode !== this.mode) {
        this.setMode(tick.desiredMode, true);
      }

      // Spotlight signature engineering principle micro-cards smoothly during key beats
      if (tick.desiredSpotlightPartId !== null && this.selectedPartId !== tick.desiredSpotlightPartId) {
        this.selectPart(tick.desiredSpotlightPartId, false);
      } else if (tick.desiredSpotlightPartId === null && this.selectedPartId !== null) {
        this.clearPartSelection();
      }

      this.targetYaw += tick.cameraYawDelta;
      this.targetPitch = Math.max(-0.85, Math.min(0.85, this.targetPitch + tick.cameraPitchDelta));
      this.targetZoom = Math.max(4.4, Math.min(8.5, this.targetZoom + tick.cameraZoomDelta));

      if (tick.gesture.singleHandOffset) {
        handWorld = [
          tick.gesture.singleHandOffset.x * 2.0,
          -tick.gesture.singleHandOffset.y * 1.5,
          0.35,
        ];
        handStrength = tick.gesture.activeGesture === 'OPEN_PALM' ? 0.45 : 0.18;
      }
    } else if (this.gestureEngine.isRunning) {
      const gestureRes = this.gestureEngine.update(performance.now(), this.config);
      activeHands = gestureRes.hands;
      this.updateGestureMetersUI(gestureRes);

      if (gestureRes.snapTriggered) {
        this.autoDemo = false;
        $('btn-demo').classList.remove('active');
        if (activeHands[0]) {
          this.realSnapRipple = {
            x: (activeHands[0].landmarks[4].x + activeHands[0].landmarks[12].x) * 0.5,
            y: (activeHands[0].landmarks[4].y + activeHands[0].landmarks[12].y) * 0.5,
            elapsed: 0,
          };
        }
        this.switchModel(this.modelIndex + 1, true, '🫰 响指识别 · 20 万粒子涡旋切换');
      } else if (gestureRes.activeGesture !== this.lastAppliedGesture) {
        if (gestureRes.activeGesture === 'FIST') {
          this.autoDemo = false;
          this.setMode('assembled', true);
        } else if (gestureRes.activeGesture === 'OPEN_PALM') {
          this.autoDemo = false;
          this.setMode('exploded', true);
        } else if (gestureRes.activeGesture === 'BACKHAND') {
          this.autoDemo = false;
          this.setMode('slow_explain', true);
        }
      }
      this.lastAppliedGesture = gestureRes.activeGesture;

      if (gestureRes.activeGesture === 'POINT' && gestureRes.pointerPos) {
        // Index-finger mouse cursor mode: hold 3D view steady so fingertip aiming is rock-solid!
        this.prevSingleHandPos = null;
        const px = gestureRes.pointerPos.x * window.innerWidth;
        const py = gestureRes.pointerPos.y * window.innerHeight;

        // 1) Check if index fingertip hovers over any floating callout pill label first (extra easy to target!)
        let hitPart: MechanicalPartMeta | null = null;
        const pills = this.calloutLayer.querySelectorAll<HTMLButtonElement>('.callout-pill');
        for (let i = 0; i < pills.length; i++) {
          const pill = pills[i];
          if (pill.style.display === 'none') continue;
          const r = pill.getBoundingClientRect();
          if (px >= r.left - 10 && px <= r.right + 10 && py >= r.top - 10 && py <= r.bottom + 10) {
            hitPart = this.currentModel.parts[i] ?? null;
            break;
          }
        }

        // 2) Otherwise hit-test the 3D particle geometry directly with a generous 46px airborne finger radius
        if (!hitPart) {
          const hitMatrix = this.engine.pickPartAtScreen(px, py, this.explode, 46);
          if (hitMatrix !== null) {
            hitPart =
              this.currentModel.parts.find((p) => p.matrixIndices.includes(hitMatrix)) ?? null;
          }
        }

        const hitId = hitPart ? hitPart.id : null;
        if (hitId !== this.pointerHoverPartId) {
          this.pointerHoverPartId = hitId;
          this.pointerDwellSec = 0;
          if (hitId !== this.pointerDwellSelectedId) {
            this.pointerDwellSelectedId = null;
          }
        } else if (hitId !== null && hitId !== this.pointerDwellSelectedId) {
          this.pointerDwellSec += dt;
        }

        const DWELL_THRESHOLD_SEC = 0.55;
        const dwellTriggered =
          hitId !== null &&
          hitId !== this.pointerDwellSelectedId &&
          this.pointerDwellSec >= DWELL_THRESHOLD_SEC;

        if (gestureRes.pointerPinchClick || dwellTriggered) {
          this.pointerClickFlash = 1.0;
          if (hitPart) {
            this.autoDemo = false;
            $('btn-demo').classList.remove('active');
            this.selectPart(hitPart.id, true);
            this.pointerDwellSelectedId = hitPart.id;
            this.pointerDwellSec = 0;
            this.showToast(
              gestureRes.pointerPinchClick
                ? `☝️ 食指捏合选中「${hitPart.name}」`
                : `☝️ 食指悬停选中「${hitPart.name}」`,
              2.6
            );
          } else if (gestureRes.pointerPinchClick && this.selectedPartId !== null && this.mode !== 'slow_explain') {
            this.clearPartSelection();
            this.showToast('已取消零件选中');
          }
        }

        handPointer = {
          x: px,
          y: py,
          hoverPartName: hitPart ? hitPart.shortTag : null,
          hoverAccent: hitPart ? hitPart.accentColor : null,
          dwellProgress:
            hitId !== null && hitId !== this.pointerDwellSelectedId
              ? Math.min(1, this.pointerDwellSec / DWELL_THRESHOLD_SEC)
              : 0,
          clickFlash: this.pointerClickFlash,
        };
      } else if (gestureRes.activeGesture === 'TWO_HANDS') {
        this.prevSingleHandPos = null;
        this.pointerHoverPartId = null;
        this.pointerDwellSec = 0;
        this.handDriveUntil = this.simWallTime + 0.3;
        this.targetZoom = Math.max(3.6, Math.min(10.5, this.targetZoom - gestureRes.twoHandScaleDelta));
        this.targetYaw += gestureRes.twoHandYawDelta;
        this.targetPitch = Math.max(-1.0, Math.min(1.0, this.targetPitch + gestureRes.twoHandPitchDelta));
      } else if (gestureRes.activeGesture === 'PINCH_ROTATE') {
        // 👌 Grab-and-turn: the pinch point drags the model (or the selected part) like a mouse drag
        this.prevSingleHandPos = null;
        this.pointerHoverPartId = null;
        this.pointerDwellSec = 0;
        const d = gestureRes.grabDelta;
        if (d && !this.isDragging) {
          this.handDriveUntil = this.simWallTime + 0.3;
          if (this.viewPresetLocked) {
            this.viewPresetLocked = false;
            this.syncViewPresetButtons(null);
          }
          if (this.selectedPartId !== null && this.inspectRotateMode === 'part') {
            this.targetPartYaw += d.x * 8.0;
            this.targetPartPitch = Math.max(-1.25, Math.min(1.25, this.targetPartPitch + d.y * 4.0));
          } else {
            const dYaw = -d.x * 7.0;
            this.targetYaw += dYaw;
            this.targetPitch = Math.max(-1.2, Math.min(1.2, this.targetPitch + d.y * 3.4));
            const since = Math.max(1 / 60, this.simWallTime - this.lastGrabDeltaAt);
            this.spinVelocity = 0.55 * this.spinVelocity + 0.45 * (dYaw / since);
            this.lastGrabDeltaAt = this.simWallTime;
          }
        }
        // Holding still while pinched bleeds off the fling velocity
        this.spinVelocity *= Math.exp(-dt * 6);
        if (gestureRes.grabPoint) {
          handPointer = {
            x: gestureRes.grabPoint.x * window.innerWidth,
            y: gestureRes.grabPoint.y * window.innerHeight,
            hoverPartName: '拖动旋转',
            hoverAccent: '#ffc848',
            dwellProgress: 0,
            clickFlash: 0,
          };
        }
      } else if (gestureRes.activeGesture === 'V_ZOOM') {
        // ✌️ Raise the V to zoom in, lower it to zoom out
        this.prevSingleHandPos = null;
        this.pointerHoverPartId = null;
        this.pointerDwellSec = 0;
        if (gestureRes.zoomDelta !== 0) {
          this.handDriveUntil = this.simWallTime + 0.3;
          this.targetZoom = Math.max(3.6, Math.min(10.5, this.targetZoom - gestureRes.zoomDelta));
        }
        if (gestureRes.zoomPoint) {
          handPointer = {
            x: gestureRes.zoomPoint.x * window.innerWidth,
            y: gestureRes.zoomPoint.y * window.innerHeight,
            hoverPartName: '上移放大 · 下移缩小',
            hoverAccent: '#38ebd6',
            dwellProgress: 0,
            clickFlash: 0,
          };
        }
      } else if (gestureRes.singleHandOffset) {
        // Other single-hand poses (fist / open palm / back of hand) no longer drift the view:
        // rotation is now the explicit 👌 pinch-drag gesture. The hand still "pushes" particles.
        this.pointerHoverPartId = null;
        this.pointerDwellSec = 0;
        this.prevSingleHandPos = null;
        const hx = gestureRes.singleHandOffset.x;
        const hy = gestureRes.singleHandOffset.y;
        handWorld = [hx * 2.1, -hy * 1.6, 0.35];
        handStrength = gestureRes.activeGesture === 'OPEN_PALM' ? 0.55 : 0.25;
      } else {
        this.prevSingleHandPos = null;
        this.pointerHoverPartId = null;
        this.pointerDwellSec = 0;
      }

      // Letting go of a 👌 drag mid-swing keeps the model turning briefly, then it eases to a stop
      const grabbing = gestureRes.activeGesture === 'PINCH_ROTATE';
      if (this.wasGrabbing && !grabbing && Math.abs(this.spinVelocity) < 0.6) {
        this.spinVelocity = 0; // released while (almost) still: no fling
      }
      if (!grabbing && Math.abs(this.spinVelocity) > 0.02) {
        this.targetYaw += this.spinVelocity * dt;
        this.spinVelocity *= Math.exp(-dt * 3.2);
      } else if (!grabbing) {
        this.spinVelocity = 0;
      }
      this.wasGrabbing = grabbing;
    }

    if (this.pointerClickFlash > 0.01) {
      this.pointerClickFlash = Math.max(0, this.pointerClickFlash - dt * 2.8);
    }

    // Real-hand snap ripple decay
    if (this.realSnapRipple) {
      this.realSnapRipple.elapsed += dt;
      if (this.realSnapRipple.elapsed <= 0.65) {
        snapRipple = {
          x: this.realSnapRipple.x,
          y: this.realSnapRipple.y,
          progress: this.realSnapRipple.elapsed / 0.65,
        };
      } else {
        this.realSnapRipple = null;
      }
    }

    // Auto-demo & slow-explain part cycling (skip auto-cycle when virtual choreographer controls spotlight!)
    if (this.autoDemo) {
      this.updateAutoDemo(dt);
    }
    if (this.mode === 'slow_explain' && !this.virtualHand.active) {
      this.explainCycleTimer += dt;
      if (!this.isDragging && !this.autoDemo) {
        this.targetYaw += dt * 0.16;
      }
      if (this.explainCycleTimer >= 4.4) {
        this.explainCycleTimer = 0;
        const parts = this.currentModel.parts;
        const next = ((this.selectedPartId ?? -1) + 1) % parts.length;
        this.selectPart(next, false);
      }
    } else if (!this.isDragging && !this.autoDemo && !this.virtualHand.active && activeHands.length === 0 && !this.viewPresetLocked) {
      this.targetYaw += dt * 0.075;
    }

    // Critically damped smoothing. Hand-driven camera moves use a ~70 ms time constant instead of
    // ~150 ms: the landmarks are already filtered, so a second slow filter only added lag.
    const handDriving = this.simWallTime < this.handDriveUntil;
    const ease = 1 - Math.exp(-dt * (handDriving ? 14 : 6.8));
    this.yaw += (this.targetYaw - this.yaw) * ease;
    this.pitch += (this.targetPitch - this.pitch) * ease;
    this.zoom += (this.targetZoom - this.zoom) * ease;
    this.partYaw += (this.targetPartYaw - this.partYaw) * ease;
    this.partPitch += (this.targetPartPitch - this.partPitch) * ease;
    this.explode += (this.targetExplode - this.explode) * (1 - Math.exp(-dt * 6.0));
    this.speedFactor += (this.targetSpeedFactor - this.speedFactor) * (1 - Math.exp(-dt * 5.0));
    this.kinematicTime += dt * this.speedFactor * this.config.kinematicSpeed;

    const hasCard = !this.elPrincipleCard.classList.contains('hidden');
    const centerOffsetX = this.cleanMode ? 0 : (hasCard ? 0.0 : 0.14);
    const effectiveZoom = this.zoom + this.explode * 1.48;

    const selectedPartObj =
      this.selectedPartId !== null
        ? this.currentModel.parts.find((p) => p.id === this.selectedPartId)
        : null;

    // Optional smooth sinusoidal CT cross-section auto-scan sweep
    if (this.clipAxis !== 'none' && this.clipAutoScan) {
      this.clipScanPhase += dt * 1.15;
      this.clipOffset = Math.sin(this.clipScanPhase) * 1.45;
      const sliderEl = document.getElementById('slice-offset-slider') as HTMLInputElement | null;
      const valEl = document.getElementById('slice-offset-val');
      if (sliderEl) sliderEl.value = this.clipOffset.toFixed(2);
      if (valEl) valEl.textContent = this.clipOffset.toFixed(2);
    }

    let clipPlane: [number, number, number, number] | null = null;
    if (this.clipAxis !== 'none') {
      const sign = this.clipInvert ? -1 : 1;
      const nx = this.clipAxis === 'x' ? sign : 0;
      const ny = this.clipAxis === 'y' ? sign : 0;
      const nz = this.clipAxis === 'z' ? sign : 0;
      // Plane equation: dot(pos, n) - w > 0 gets clipped; keep plane position consistent when inverted
      clipPlane = [nx, ny, nz, this.clipOffset * sign];
    }

    this.engine.stepAndRender({
      model: this.currentModel,
      dt,
      kinematicTime: this.kinematicTime,
      wallTime: this.simWallTime,
      explode: this.explode,
      yaw: this.yaw,
      pitch: this.pitch,
      zoom: effectiveZoom,
      centerOffsetX,
      handWorld,
      handStrength,
      clipPlane,
      partInspect: selectedPartObj
        ? {
            matrixIndices: selectedPartObj.matrixIndices,
            yaw: this.partYaw,
            pitch: this.partPitch,
          }
        : null,
    });

    this.overlay.render({
      parts: this.currentModel.parts,
      partMatrices: this.engine.partMatrices,
      mvp: this.engine.mvpMat,
      showLabels: this.showLabels,
      explode: this.explode,
      selectedPartId: this.selectedPartId,
      hands: activeHands,
      snapRipple,
      handPointer,
      isVirtualHand: isVirtual,
      cleanMode: this.cleanMode,
      hasPrincipleCard: hasCard,
      isolateSelected: this.isolateSelected,
    });

    return virtualFinished;
  }

  /** Apply the adaptive quality cap together with the user's particle slider */
  private applyQualityLevel(): void {
    const lv = this.quality.current;
    this.engine.setPixelRatioCap(lv.dprCap);
    const count = Math.min(this.config.particleCount, lv.particleCap);
    this.engine.activeParticleCount = count;
    this.elPerfCount.textContent = `${Math.round(count / 1000)}k`;
  }

  private sendPerfBeacon(): void {
    const frames = this.perfFrames.slice().sort((a, b) => a - b);
    const secs = this.perfElapsed;
    const det = this.gestureEngine.takeDetectStats();
    const payload = {
      fps: +(frames.length / secs).toFixed(1),
      frameP95Ms: +((frames[Math.floor(frames.length * 0.95)] ?? 0) * 1000).toFixed(1),
      frameMaxMs: +((frames[frames.length - 1] ?? 0) * 1000).toFixed(1),
      detectAvgMs: +det.avgMs.toFixed(1),
      detectMaxMs: +det.maxMs.toFixed(1),
      detectHz: +(det.frames / secs).toFixed(1),
      delegate: this.gestureEngine.isRunning ? this.gestureEngine.delegate : 'off',
      gesture: this.lastAppliedGesture,
      particles: this.engine.activeParticleCount,
      dpr: this.engine.pixelRatio,
      quality: this.quality.level,
      canvas: `${this.glCanvas.width}x${this.glCanvas.height}`,
      render: this.renderMode,
      gpu: this.gpuName,
    };
    this.perfFrames = [];
    this.perfElapsed = 0;
    void fetch('./__perf', {
      method: 'POST',
      body: JSON.stringify(payload),
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    }).catch(() => undefined);
  }

  private loop = (nowMs: number): void => {
    const rawSec = Math.max(0.001, (nowMs - this.lastFrameMs) / 1000);
    const dt = Math.min(0.05, rawSec);
    this.lastFrameMs = nowMs;

    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.45) {
      const fps = Math.round(this.fpsFrames / this.fpsAccum);
      this.elPerfFps.textContent = `${fps} FPS`;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    if (this.quality.update(rawSec)) {
      this.applyQualityLevel();
      this.showToast(
        `⚡ 帧率偏低，已自动调整画质保持流畅（${Math.round(this.engine.activeParticleCount / 10000)} 万粒子）`,
        2.6
      );
    }

    if (this.perfBeacon) {
      this.perfFrames.push(rawSec);
      this.perfElapsed += rawSec;
      if (this.perfElapsed >= 2) this.sendPerfBeacon();
    }

    if (this.recorder.isRecording) {
      this.recorder.updateTeleprompter(nowMs);
    }

    this.renderSingleFrame(dt, false);
    requestAnimationFrame(this.loop);
  };
}

new MechParticleApp();
