/**
 * MechLab Defense Asset Exporter (Transparent Hi-Res PNG + Thesis/PPT BOM Markdown & CSV)
 * Copyright (c) 2026 zxy041013 (https://github.com/zxy041013/mech-particle-lab)
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { MechanicalModelDef } from '../types';

function slugifyModelName(model: MechanicalModelDef): string {
  const base = (model.id || model.name || 'model')
    .trim()
    .replace(/[^\w\u4e00-\u9fa5-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return base || 'mechlab-model';
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export interface TransparentExportOptions {
  glCanvas: HTMLCanvasElement;
  overlayCanvas: HTMLCanvasElement;
  calloutLayer: HTMLElement;
  renderWebGLSync: (includeReticle: boolean) => void;
  model: MechanicalModelDef;
  includeAnnotations: boolean;
}

/**
 * Exports a transparent-background HiDPI PNG straight from the live WebGL2 canvas.
 * Suitable for dragging directly into dark or light PowerPoint / Keynote / thesis defense slides.
 */
export async function exportTransparentPNG(opts: TransparentExportOptions): Promise<string> {
  const { glCanvas, overlayCanvas, calloutLayer, renderWebGLSync, model, includeAnnotations } = opts;
  const w = glCanvas.width;
  const h = glCanvas.height;
  if (w === 0 || h === 0) {
    throw new Error('画布尺寸异常，无法导出透明 PNG');
  }

  // Synchronously re-render the current particle state into the WebGL2 drawing buffer
  renderWebGLSync(includeAnnotations);

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('无法创建 2D 合成画布');

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(glCanvas, 0, 0, w, h);

  if (includeAnnotations) {
    ctx.drawImage(overlayCanvas, 0, 0, w, h);

    // Paint visible DOM callout pills cleanly onto the exported PNG
    const scaleX = w / Math.max(1, glCanvas.clientWidth || window.innerWidth);
    const scaleY = h / Math.max(1, glCanvas.clientHeight || window.innerHeight);
    const canvasRect = glCanvas.getBoundingClientRect();
    const pills = calloutLayer.querySelectorAll<HTMLButtonElement>('.callout-pill');

    ctx.save();
    for (const pill of pills) {
      if (pill.style.display === 'none') continue;
      const r = pill.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;

      const px = (r.left - canvasRect.left) * scaleX;
      const py = (r.top - canvasRect.top) * scaleY;
      const pw = r.width * scaleX;
      const ph = r.height * scaleY;
      const accent = pill.style.getPropertyValue('--accent').trim() || '#58d5ff';
      const text = pill.textContent?.trim() || '';

      drawRoundedRectPath(ctx, px, py, pw, ph, ph * 0.5);
      ctx.fillStyle = 'rgba(7, 11, 20, 0.84)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, scaleX);
      ctx.strokeStyle = pill.classList.contains('active')
        ? accent
        : 'rgba(255, 255, 255, 0.22)';
      ctx.stroke();

      // Colored indicator dot
      const dotR = 3.5 * scaleX;
      const dotX = px + 11 * scaleX + dotR;
      const dotY = py + ph * 0.5;
      ctx.beginPath();
      ctx.arc(dotX, dotY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.fill();

      // Label text
      ctx.fillStyle = '#edf4ff';
      ctx.font = `500 ${Math.round(12 * scaleX)}px -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(text, dotX + dotR + 6 * scaleX, py + ph * 0.52);
    }
    ctx.restore();
  }

  const blob = await new Promise<Blob | null>((resolve) => out.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG 编码失败');

  const suffix = includeAnnotations ? 'labeled' : 'clean';
  const filename = `mechlab-${slugifyModelName(model)}-${suffix}.png`;
  triggerDownload(blob, filename);
  return filename;
}

function escapeMdCell(text: string): string {
  return (text || '-').replace(/\|/g, '\\|').replace(/\r?\n+/g, ' ');
}

function escapeCsvCell(text: string): string {
  let s = (text || '').replace(/\r?\n/g, ' ');
  // CSV formula injection guard: Excel/WPS would evaluate cells starting with = + - @
  // (part names/specs can come from an imported manifest), so force them to plain text.
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",']/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatMotionLabel(model: MechanicalModelDef, partIdx: number): string {
  const m = model.parts[partIdx]?.motion;
  if (!m) return model.isCustom ? '静态/随装配体' : '程序联动';
  const axis = (m.axis || 'z').toUpperCase();
  const dir = m.direction === -1 ? '反向' : '正向';
  if (m.type === 'spin') return `绕 ${axis} 轴自转 (${dir} ${m.speed ?? 1} rad/s)`;
  if (m.type === 'reciprocate') return `沿 ${axis} 轴往复 (幅值 ${m.amplitude ?? 0.2})`;
  if (m.type === 'oscillate') return `绕 ${axis} 轴摆动 (幅值 ${m.amplitude ?? 0.3})`;
  return '静止固定';
}

export function buildBomMarkdown(model: MechanicalModelDef): string {
  const dateStr = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ${model.name} — BOM 零件清单与机械原理解析表`,
    '',
    `- **所属分类**：${model.category}`,
    `- **传动/结构链路**：${model.pipeline}`,
    `- **零件总数**：${model.parts.length} 个独立部件`,
    `- **导出日期**：${dateStr}`,
    '',
    '| 序号 | 部件名称 | 英文术语 | 核心机械原理 | 运动/力学公式 | 关键参数规格 | 关联专业课程 | 运动方式 |',
    '| :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  ];

  model.parts.forEach((p, idx) => {
    const specsStr = p.specs.map((s) => `${s.label}: ${s.value}`).join('；') || '-';
    const coursesStr = p.courses.join('、') || '-';
    lines.push(
      `| ${idx + 1} | **${escapeMdCell(p.name)}** | ${escapeMdCell(p.enName)} | ${escapeMdCell(p.principle)} | \`${escapeMdCell(p.formula)}\` | ${escapeMdCell(specsStr)} | ${escapeMdCell(coursesStr)} | ${escapeMdCell(formatMotionLabel(model, idx))} |`
    );
  });

  lines.push(
    '',
    '---',
    '> Generated offline by **MechLab (`mech-particle-lab`)** · Original Author: `@zxy041013` (<https://github.com/zxy041013/mech-particle-lab>) · License: GNU AGPL-3.0-or-later',
    ''
  );
  return lines.join('\n');
}

export function buildBomCSV(model: MechanicalModelDef): string {
  const header = [
    '序号',
    '模型名称',
    '部件名称',
    '英文术语',
    '核心机械原理',
    '运动/力学公式',
    '关键参数规格',
    '关联专业课程',
    '运动方式',
  ];
  const rows: string[] = [header.map(escapeCsvCell).join(',')];

  model.parts.forEach((p, idx) => {
    const specsStr = p.specs.map((s) => `${s.label}: ${s.value}`).join('；');
    const coursesStr = p.courses.join('、');
    const cols = [
      String(idx + 1),
      model.name,
      p.name,
      p.enName,
      p.principle,
      p.formula,
      specsStr,
      coursesStr,
      formatMotionLabel(model, idx),
    ];
    rows.push(cols.map(escapeCsvCell).join(','));
  });

  rows.push(
    ['', 'Source', 'MechLab by @zxy041013', 'https://github.com/zxy041013/mech-particle-lab', 'GNU AGPL-3.0-or-later', '', '', '', '']
      .map(escapeCsvCell)
      .join(',')
  );

  // Prefix UTF-8 BOM (\uFEFF) so WPS Spreadsheets & Microsoft Excel display Chinese cleanly
  return '\uFEFF' + rows.join('\r\n');
}

export function exportBomMarkdown(model: MechanicalModelDef): string {
  const md = buildBomMarkdown(model);
  const filename = `mechlab-bom-${slugifyModelName(model)}.md`;
  triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), filename);
  return filename;
}

export function exportBomCSV(model: MechanicalModelDef): string {
  const csv = buildBomCSV(model);
  const filename = `mechlab-bom-${slugifyModelName(model)}.csv`;
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), filename);
  return filename;
}
