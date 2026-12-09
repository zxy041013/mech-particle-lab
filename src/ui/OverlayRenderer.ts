/** Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab) | SPDX-License-Identifier: AGPL-3.0-or-later */
import { MechanicalPartMeta, TrackedHandFrame } from '../types';
import { projectToScreen, transformPointMat4 } from '../math/mat4';
import { SnapRippleEffect } from '../vision/VirtualHandChoreographer';

// Standard MediaPipe 21-point hand skeleton bone edges
const HAND_CONNECTIONS: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

// Palm polygon indices for subtle holographic translucent palm mesh
const PALM_POLY = [0, 1, 2, 5, 9, 13, 17];

export interface HandPointerOverlayState {
  x: number; // CSS px
  y: number; // CSS px
  hoverPartName: string | null;
  hoverAccent: string | null;
  dwellProgress: number; // 0..1
  clickFlash: number; // 0..1
}

export interface CalloutLayoutItem {
  part: MechanicalPartMeta;
  anchorX: number;
  anchorY: number;
  labelX: number;
  labelY: number;
  side: -1 | 1;
  visible: boolean;
}

export class OverlayRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private calloutLayer: HTMLElement;
  private calloutEls: HTMLButtonElement[] = [];
  private onSelectPart: (partId: number) => void;

  private width = 1280;
  private height = 720;
  private dpr = 1;

  constructor(
    canvas: HTMLCanvasElement,
    calloutLayer: HTMLElement,
    onSelectPart: (partId: number) => void
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.calloutLayer = calloutLayer;
    this.onSelectPart = onSelectPart;
    this.resize(window.innerWidth, window.innerHeight);
  }

  public resize(cssW: number, cssH: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(cssW));
    this.height = Math.max(1, Math.floor(cssH));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  /** Rebuild clickable engineering callout pill buttons whenever active model changes */
  public bindModelParts(parts: MechanicalPartMeta[]): void {
    this.calloutLayer.replaceChildren();
    this.calloutEls = parts.map((part) => {
      const btn = document.createElement('button');
      btn.className = 'callout-pill';
      btn.type = 'button';
      btn.style.setProperty('--accent', part.accentColor);
      // Build with textContent: shortTag may come from an imported (untrusted) .mechlab.zip manifest
      const dot = document.createElement('span');
      dot.className = 'callout-dot';
      const name = document.createElement('span');
      name.className = 'callout-name';
      name.textContent = part.shortTag;
      btn.append(dot, name);
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.onSelectPart(part.id);
      });
      this.calloutLayer.appendChild(btn);
      return btn;
    });
  }
  private drawWatermark(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, system-ui, sans-serif';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.38)';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 4;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      'MechLab | GitHub @zxy041013',
      Math.max(0, this.width - 16),
      Math.max(0, this.height - 12)
    );
    ctx.restore();
  }

  public render(opts: {
    parts: MechanicalPartMeta[];
    partMatrices: Float32Array;
    mvp: Float32Array;
    showLabels: boolean;
    explode: number;
    selectedPartId: number | null;
    hands: TrackedHandFrame[];
    snapRipple?: SnapRippleEffect | null;
    handPointer?: HandPointerOverlayState | null;
    isVirtualHand?: boolean;
    cleanMode: boolean;
    hasPrincipleCard: boolean;
    isolateSelected?: boolean;
  }): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    // 1. Render glowing 21-keypoint MediaPipe hand skeletons + optional snap shockwave + finger reticle
    if (opts.hands.length > 0) {
      this.drawHands(ctx, opts.hands, Boolean(opts.isVirtualHand));
    }
    if (opts.snapRipple) {
      this.drawSnapRipple(ctx, opts.snapRipple);
    }
    if (opts.handPointer) {
      this.drawHandPointerReticle(ctx, opts.handPointer);
    }   
    this.drawWatermark(ctx);
    

    // 2. Render projected engineering callout leader lines & position clickable pills
    // Keep #callout-layer itself pointer-events: none so direct 3D canvas click/drag never gets occluded!
    this.calloutLayer.style.pointerEvents = 'none';
    const labelAlpha = opts.showLabels ? Math.min(1, 0.55 + opts.explode * 0.45) : 0;
    if (!opts.showLabels) {
      this.calloutLayer.style.opacity = '0';
      for (const el of this.calloutEls) {
        el.style.display = 'none';
      }
      return;
    }

    this.calloutLayer.style.opacity = String(labelAlpha);

    const leftCardEdge = opts.cleanMode ? 24 : 326;
    const rightCardEdge = opts.hasPrincipleCard && !opts.cleanMode ? this.width - 348 : this.width - 28;
    const centerX = (leftCardEdge + rightCardEdge) * 0.5;
    const availHalf = Math.max(120, (rightCardEdge - leftCardEdge) * 0.5);

    const layouts: CalloutLayoutItem[] = opts.parts.map((part, idx) => {
      const [wx, wy, wz] = transformPointMat4(
        opts.partMatrices,
        part.anchorMatrixIndex * 16,
        part.anchorLocalPos[0],
        part.anchorLocalPos[1],
        part.anchorLocalPos[2]
      );
      const screen = projectToScreen(opts.mvp, wx, wy, wz, this.width, this.height);
      const pillW = Math.max(115, this.calloutEls[idx]?.offsetWidth || 152);

      const dxFromCenter = screen.x - centerX;
      const side: -1 | 1 = Math.abs(dxFromCenter) > 42
        ? (dxFromCenter < 0 ? -1 : 1)
        : (part.labelHint[0] < 0 ? -1 : 1);

      const minLeftAnchorX = leftCardEdge + pillW + 14;
      const maxRightAnchorX = rightCardEdge - pillW - 14;
      const spreadX = Math.min(availHalf - pillW - 18, Math.max(115, availHalf * 0.44));

      const desiredX = side < 0
        ? Math.max(minLeftAnchorX, Math.min(screen.x - 56, centerX - Math.max(90, spreadX)))
        : Math.min(maxRightAnchorX, Math.max(screen.x + 56, centerX + Math.max(90, spreadX)));
      const desiredY = Math.max(88, Math.min(this.height - 96, screen.y + part.labelHint[1] * 26));

      return {
        part,
        anchorX: screen.x,
        anchorY: screen.y,
        labelX: desiredX,
        labelY: desiredY,
        side,
        visible: screen.visible,
      };
    });

    for (const side of [-1, 1] as const) {
      const group = layouts
        .filter((item) => item.side === side && item.visible)
        .sort((a, b) => a.labelY - b.labelY);
      const minGap = Math.max(26, Math.min(42, (this.height - 190) / Math.max(1, group.length)));
      for (let i = 1; i < group.length; i++) {
        if (group[i].labelY - group[i - 1].labelY < minGap) {
          group[i].labelY = group[i - 1].labelY + minGap;
        }
      }
      const maxY = this.height - 92;
      for (let i = group.length - 1; i >= 0; i--) {
        if (group[i].labelY > maxY) {
          group[i].labelY = maxY;
        }
        if (i > 0 && group[i].labelY - group[i - 1].labelY < minGap) {
          group[i - 1].labelY = group[i].labelY - minGap;
        }
      }
    }

    for (let i = 0; i < layouts.length; i++) {
      const item = layouts[i];
      const el = this.calloutEls[i];
      if (!el) continue;

      const isHiddenByIsolate =
        Boolean(opts.isolateSelected) && opts.selectedPartId !== null && item.part.id !== opts.selectedPartId;
      if (!item.visible || isHiddenByIsolate) {
        el.style.display = 'none';
        continue;
      }

      const isSelected = opts.selectedPartId === item.part.id;
      const isDimmed = opts.selectedPartId !== null && !isSelected;

      el.style.display = 'inline-flex';
      el.classList.toggle('active', isSelected);
      el.classList.toggle('dimmed', isDimmed);
      el.classList.toggle('align-right', item.side < 0);
      el.style.transform = `translate3d(${item.labelX.toFixed(1)}px, ${item.labelY.toFixed(1)}px, 0) translate(${item.side < 0 ? '-100%' : '0%'}, -50%)`;

      const elbowX = item.labelX + (item.side < 0 ? 18 : -18);
      const elbowY = item.labelY;

      ctx.save();
      ctx.globalAlpha = isSelected ? 0.96 : (isDimmed ? 0.18 : 0.56 * labelAlpha);
      ctx.strokeStyle = isSelected ? item.part.accentColor : 'rgba(220, 238, 255, 0.72)';
      ctx.lineWidth = isSelected ? 1.5 : 1.0;

      ctx.beginPath();
      ctx.moveTo(item.anchorX, item.anchorY);
      ctx.lineTo(elbowX, elbowY);
      ctx.lineTo(item.labelX, elbowY);
      ctx.stroke();

      ctx.fillStyle = item.part.accentColor;
      ctx.beginPath();
      ctx.arc(item.anchorX, item.anchorY, isSelected ? 3.8 : 2.5, 0, Math.PI * 2);
      ctx.fill();

      if (isSelected) {
        ctx.strokeStyle = item.part.accentColor;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.arc(item.anchorX, item.anchorY, 8.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawHands(ctx: CanvasRenderingContext2D, hands: TrackedHandFrame[], isVirtual: boolean): void {
    const w = this.width;
    const h = this.height;

    ctx.save();
    for (const hand of hands) {
      const lm = hand.landmarks;
      const pcX = hand.palmCenter.x * w;
      const pcY = hand.palmCenter.y * h;
      const accentStroke = hand.isBackhand
        ? 'rgba(204, 152, 255, 0.88)'
        : 'rgba(255, 244, 218, 0.82)';
      const glowColor = hand.isBackhand
        ? 'rgba(186, 118, 255, 0.45)'
        : 'rgba(255, 214, 128, 0.35)';

      // Subtle holographic radial palm aura (gives volumetric sci-fi presence!)
      const auraR = isVirtual ? 125 : 85;
      const grad = ctx.createRadialGradient(pcX, pcY, 8, pcX, pcY, auraR);
      grad.addColorStop(0, hand.isBackhand ? 'rgba(184, 110, 255, 0.16)' : 'rgba(92, 206, 255, 0.12)');
      grad.addColorStop(0.55, hand.isBackhand ? 'rgba(150, 90, 255, 0.05)' : 'rgba(255, 218, 140, 0.04)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(pcX, pcY, auraR, 0, Math.PI * 2);
      ctx.fill();

      // Delicate translucent holographic palm membrane polygon
      ctx.fillStyle = hand.isBackhand
        ? 'rgba(196, 134, 255, 0.08)'
        : 'rgba(255, 236, 195, 0.065)';
      ctx.beginPath();
      PALM_POLY.forEach((idx, k) => {
        const px = lm[idx].x * w;
        const py = lm[idx].y * h;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fill();

      // Crisp 21-keypoint wireframe bones with subtle bloom
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = isVirtual ? 12 : 6;
      ctx.strokeStyle = accentStroke;
      ctx.lineWidth = isVirtual ? 2.1 : 1.7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(lm[a].x * w, lm[a].y * h);
        ctx.lineTo(lm[b].x * w, lm[b].y * h);
      }
      ctx.stroke();

      // Glowing 21 joint nodes
      ctx.shadowBlur = isVirtual ? 10 : 4;
      for (let i = 0; i < lm.length; i++) {
        const px = lm[i].x * w;
        const py = lm[i].y * h;
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        const isWrist = i === 0;
        ctx.fillStyle = isTip
          ? '#ffffff'
          : hand.isBackhand
            ? 'rgba(220, 178, 255, 0.92)'
            : 'rgba(255, 234, 185, 0.88)';
        ctx.beginPath();
        ctx.arc(px, py, isTip ? 4.0 : (isWrist ? 4.2 : 2.5), 0, Math.PI * 2);
        ctx.fill();

        if (isTip && isVirtual) {
          ctx.strokeStyle = hand.isBackhand ? 'rgba(206, 152, 255, 0.45)' : 'rgba(255, 224, 148, 0.42)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.arc(px, py, 8.0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.shadowBlur = 0;

      // Snap-armed visual feedback halo between thumb tip(4) & middle tip(12)
      if (hand.snapArmed) {
        const mx = ((lm[4].x + lm[12].x) * 0.5) * w;
        const my = ((lm[4].y + lm[12].y) * 0.5) * h;
        ctx.strokeStyle = 'rgba(255, 204, 72, 0.95)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.arc(mx, my, 17, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Two-hand golden-cyan tether line when both hands manipulate the 3D assembly
    if (hands.length === 2) {
      const a = hands[0].palmCenter;
      const b = hands[1].palmCenter;
      const ax = a.x * w, ay = a.y * h;
      const bx = b.x * w, by = b.y * h;

      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = 'rgba(110, 218, 255, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);

      const midX = (ax + bx) * 0.5;
      const midY = (ay + by) * 0.5;
      ctx.fillStyle = 'rgba(8, 14, 26, 0.84)';
      ctx.strokeStyle = 'rgba(110, 218, 255, 0.62)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.roundRect(midX - 48, midY - 12, 96, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#b4eeff';
      ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('双手缩放 / 旋转', midX, midY);
    }

    ctx.restore();
  }

  private drawSnapRipple(ctx: CanvasRenderingContext2D, ripple: SnapRippleEffect): void {
    const cx = ripple.x * this.width;
    const cy = ripple.y * this.height;
    const p = ripple.progress;
    const alpha = Math.pow(1 - p, 1.45);

    ctx.save();
    // Primary expanding golden energy ring
    const r1 = 14 + p * 110;
    ctx.strokeStyle = `rgba(255, 208, 86, ${(alpha * 0.95).toFixed(3)})`;
    ctx.lineWidth = 2.6 * (1 - p * 0.6);
    ctx.beginPath();
    ctx.arc(cx, cy, r1, 0, Math.PI * 2);
    ctx.stroke();

    // Secondary trailing cyan halo ring
    const r2 = 8 + p * 72;
    ctx.strokeStyle = `rgba(104, 224, 255, ${(alpha * 0.68).toFixed(3)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r2, 0, Math.PI * 2);
    ctx.stroke();

    // 8 radial crisp snap sparks
    ctx.strokeStyle = `rgba(255, 240, 175, ${(alpha * 0.92).toFixed(3)})`;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.25;
      const d0 = 12 + p * 54;
      const d1 = d0 + (1 - p) * 24;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * d0, cy + Math.sin(a) * d0);
      ctx.lineTo(cx + Math.cos(a) * d1, cy + Math.sin(a) * d1);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawHandPointerReticle(
    ctx: CanvasRenderingContext2D,
    p: HandPointerOverlayState
  ): void {
    const { x, y, hoverPartName, hoverAccent, dwellProgress, clickFlash } = p;
    const col = hoverAccent || '#58d5ff';
    const isLocked = Boolean(hoverPartName);

    ctx.save();
    // Soft ambient cursor glow
    const grad = ctx.createRadialGradient(x, y, 2, x, y, isLocked ? 34 : 22);
    grad.addColorStop(0, isLocked ? 'rgba(88, 213, 255, 0.34)' : 'rgba(255, 255, 255, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, isLocked ? 34 : 22, 0, Math.PI * 2);
    ctx.fill();

    // Outer targeting ring
    const ringR = isLocked ? 18 : 13;
    ctx.strokeStyle = isLocked ? col : 'rgba(220, 240, 255, 0.78)';
    ctx.lineWidth = isLocked ? 1.8 : 1.3;
    ctx.beginPath();
    ctx.arc(x, y, ringR, 0, Math.PI * 2);
    ctx.stroke();

    // 4 micro precision crosshairs
    ctx.strokeStyle = isLocked ? col : 'rgba(220, 240, 255, 0.75)';
    ctx.lineWidth = 1.4;
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * (ringR + 3), y + Math.sin(a) * (ringR + 3));
      ctx.lineTo(x + Math.cos(a) * (ringR + 8), y + Math.sin(a) * (ringR + 8));
      ctx.stroke();
    }

    // Center pinpoint dot
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, 3.0, 0, Math.PI * 2);
    ctx.fill();

    // Circular dwell-to-select progress ring (fills over 0.75s)
    if (dwellProgress > 0.02) {
      ctx.strokeStyle = col;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(
        x,
        y,
        ringR + 5,
        -Math.PI / 2,
        -Math.PI / 2 + Math.min(1, dwellProgress) * Math.PI * 2
      );
      ctx.stroke();
    }

    // Click confirmation ripple flash
    if (clickFlash > 0.01) {
      const flashR = ringR + (1 - clickFlash) * 34;
      ctx.strokeStyle = col;
      ctx.globalAlpha = clickFlash * 0.9;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(x, y, flashR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Floating target part preview badge right beside the index fingertip
    if (hoverPartName) {
      const label = `◎ ${hoverPartName}`;
      ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const tw = ctx.measureText(label).width;
      const bw = tw + 20;
      const bh = 26;
      const bx = x + 26 + bw > this.width - 16 ? x - 26 - bw : x + 26;
      const by = Math.max(14, Math.min(this.height - bh - 14, y - bh / 2));

      ctx.fillStyle = 'rgba(8, 14, 26, 0.88)';
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 13);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#eef8ff';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 10, by + bh / 2);
    }

    ctx.restore();
  }
}
