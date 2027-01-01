import React, { useEffect, useRef, useState } from 'react';
import type { SimulationSpec } from '../../server/types';

interface Props {
  spec: SimulationSpec;
  params: Record<string, number>;
  onParamChange: (key: string, value: number) => void;
}

const ALLOWED_EXPR = /^[0-9a-zA-Z_+\-*/().,\s]+$/;

function compileSafeEvaluator(expr: string, paramKeys: string[]): ((x: number, p: Record<string, number>) => number) | null {
  if (!expr || !ALLOWED_EXPR.test(expr)) return null;
  if (/\b(window|document|globalThis|process|fetch|eval|Function|constructor|prototype|__proto__)\b/.test(expr)) {
    return null;
  }
  try {
    const fn = new Function('x', ...paramKeys, `"use strict"; return (${expr});`);
    return (x: number, p: Record<string, number>) => {
      const args = paramKeys.map((k) => p[k] ?? 1);
      const val = fn(x, ...args);
      return typeof val === 'number' && Number.isFinite(val) ? val : NaN;
    };
  } catch {
    return null;
  }
}

export const SimulationCanvas: React.FC<Props> = ({ spec, params, onParamChange }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hoverPoint, setHoverPoint] = useState<{ x: number; y: number } | null>(null);
  const [seriesCache, setSeriesCache] = useState<{ xs: number[]; ys: number[] }>({ xs: [], ys: [] });
  const [viewMode, setViewMode] = useState<'trajectory' | 'bifurcation'>('trajectory');

  const paramKeys = spec.parameters.map((p) => p.key);
  const isDiscrete = spec.mode === 'discrete_map';
  const canSweep = isDiscrete && spec.parameters.length > 0;
  const activeSweep = canSweep && viewMode === 'bifurcation';

  useEffect(() => {
    setViewMode('trajectory');
  }, [spec.primaryExpr, spec.mode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const W = rect.width;
    const H = rect.height;
    const padL = 54;
    const padR = 24;
    const padT = 24;
    const padB = 42;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0d1526';
    ctx.fillRect(0, 0, W, H);

    const evalPrimary = compileSafeEvaluator(spec.primaryExpr, paramKeys);
    if (!evalPrimary) return;

    // BIFURCATION SWEEP MODE
    if (activeSweep) {
      const sweepParam = spec.parameters[0];
      const pMin = sweepParam.min;
      const pMax = sweepParam.max;
      const samples = 280;
      const pts: Array<{ p: number; y: number }> = [];
      let yMin = Infinity;
      let yMax = -Infinity;

      for (let i = 0; i <= samples; i++) {
        const pv = pMin + ((pMax - pMin) * i) / samples;
        const localP = { ...params, [sweepParam.key]: pv };
        let curr = Number.isFinite(spec.initialX) ? (spec.initialX as number) : 0.2;
        for (let b = 0; b < 70; b++) {
          curr = evalPrimary(curr, localP);
          if (!Number.isFinite(curr) || Math.abs(curr) > 1e4) break;
        }
        for (let k = 0; k < 42; k++) {
          curr = evalPrimary(curr, localP);
          if (!Number.isFinite(curr) || Math.abs(curr) > 1e4) break;
          pts.push({ p: pv, y: curr });
          yMin = Math.min(yMin, curr);
          yMax = Math.max(yMax, curr);
        }
      }

      if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMin === yMax) {
        yMin = 0;
        yMax = 1;
      } else {
        const m = (yMax - yMin) * 0.1;
        yMin -= m;
        yMax += m;
      }

      const toPxX = (v: number) => padL + ((v - pMin) / (pMax - pMin)) * plotW;
      const toPxY = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

      // Grid
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillStyle = '#94a3b8';
      for (let g = 0; g <= 4; g++) {
        const gy = padT + (plotH * g) / 4;
        ctx.beginPath();
        ctx.moveTo(padL, gy);
        ctx.lineTo(W - padR, gy);
        ctx.stroke();
        ctx.textAlign = 'right';
        ctx.fillText((yMax - ((yMax - yMin) * g) / 4).toFixed(2), padL - 8, gy + 4);
      }
      for (let g = 0; g <= 5; g++) {
        const gx = padL + (plotW * g) / 5;
        ctx.beginPath();
        ctx.moveTo(gx, padT);
        ctx.lineTo(gx, H - padB);
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.fillText((pMin + ((pMax - pMin) * g) / 5).toFixed(2), gx, H - padB + 16);
      }

      // Axis labels
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '12px "IBM Plex Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${sweepParam.label} (${sweepParam.key})`, padL + plotW / 2, H - 8);
      ctx.save();
      ctx.translate(15, padT + plotH / 2);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText('Attractor x*', 0, 0);
      ctx.restore();

      // Draw attractor dots
      ctx.fillStyle = 'rgba(56, 189, 248, 0.65)';
      for (const pt of pts) {
        ctx.fillRect(toPxX(pt.p), toPxY(pt.y), 1.7, 1.7);
      }

      // Current slider vertical marker
      const curVal = params[sweepParam.key] ?? sweepParam.defaultValue;
      const cx = toPxX(curVal);
      ctx.strokeStyle = '#fb7185';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(cx, padT);
      ctx.lineTo(cx, H - padB);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#fb7185';
      ctx.font = '500 11px "IBM Plex Mono", monospace';
      ctx.textAlign = cx > W - 110 ? 'right' : 'left';
      ctx.fillText(`${sweepParam.key} = ${curVal.toFixed(2)}`, cx + (cx > W - 110 ? -6 : 6), padT + 14);
      setSeriesCache({ xs: [], ys: [] });
      return;
    }

    // STANDARD TRAJECTORY OR CONTINUOUS CURVE MODE
    const evalSecondary = spec.secondaryExpr ? compileSafeEvaluator(spec.secondaryExpr, paramKeys) : null;
    let xMin = spec.xRange[0] < spec.xRange[1] ? spec.xRange[0] : 0;
    let xMax = spec.xRange[0] < spec.xRange[1] ? spec.xRange[1] : 10;
    const xs: number[] = [];
    const ys1: number[] = [];
    const ys2: number[] = [];
    let yMin = Infinity;
    let yMax = -Infinity;

    if (isDiscrete) {
      const totalSteps = spec.steps ?? 50;
      xMin = 0;
      xMax = totalSteps;
      let curr = Number.isFinite(spec.initialX) ? (spec.initialX as number) : 0.2;
      for (let n = 0; n <= totalSteps; n++) {
        xs.push(n);
        ys1.push(curr);
        ys2.push(NaN);
        if (Number.isFinite(curr) && Math.abs(curr) < 1e6) {
          yMin = Math.min(yMin, curr);
          yMax = Math.max(yMax, curr);
        }
        const next = evalPrimary(curr, params);
        curr = Number.isFinite(next) && Math.abs(next) < 1e6 ? next : NaN;
      }
    } else {
      const N = 320;
      for (let i = 0; i <= N; i++) {
        const x = xMin + ((xMax - xMin) * i) / N;
        xs.push(x);
        const y1 = evalPrimary(x, params);
        const y2 = evalSecondary ? evalSecondary(x, params) : NaN;
        ys1.push(y1);
        ys2.push(y2);
        if (Number.isFinite(y1) && Math.abs(y1) < 1e6) {
          yMin = Math.min(yMin, y1);
          yMax = Math.max(yMax, y1);
        }
        if (Number.isFinite(y2) && Math.abs(y2) < 1e6) {
          yMin = Math.min(yMin, y2);
          yMax = Math.max(yMax, y2);
        }
      }
    }

    setSeriesCache({ xs, ys: ys1 });

    if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMin === yMax) {
      yMin = -1;
      yMax = 1;
    } else {
      const margin = (yMax - yMin) * 0.14;
      yMin -= margin;
      yMax += margin;
    }

    const toPxX = (x: number) => padL + ((x - xMin) / (xMax - xMin)) * plotW;
    const toPxY = (y: number) => padT + plotH - ((y - yMin) / (yMax - yMin)) * plotH;

    // Grid
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 1;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#94a3b8';

    for (let g = 0; g <= 4; g++) {
      const gy = padT + (plotH * g) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(W - padR, gy);
      ctx.stroke();
      const val = yMax - ((yMax - yMin) * g) / 4;
      ctx.textAlign = 'right';
      ctx.fillText(val.toFixed(2), padL - 8, gy + 4);
    }

    for (let g = 0; g <= 5; g++) {
      const gx = padL + (plotW * g) / 5;
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, H - padB);
      ctx.stroke();
      const val = xMin + ((xMax - xMin) * g) / 5;
      ctx.textAlign = 'center';
      ctx.fillText(isDiscrete ? String(Math.round(val)) : val.toFixed(1), gx, H - padB + 16);
    }

    if (yMin < 0 && yMax > 0) {
      const zy = toPxY(0);
      ctx.strokeStyle = '#94a3b8';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(padL, zy);
      ctx.lineTo(W - padR, zy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isDiscrete ? 'Iteration (n)' : spec.xLabel, padL + plotW / 2, H - 8);
    ctx.save();
    ctx.translate(15, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(isDiscrete ? 'State x_n' : spec.yLabel, 0, 0);
    ctx.restore();

    if (!isDiscrete && evalSecondary) {
      ctx.strokeStyle = '#b45309';
      ctx.lineWidth = 1.75;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(ys2[i])) {
          started = false;
          continue;
        }
        const px = toPxX(xs[i]);
        const py = toPxY(ys2[i]);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = isDiscrete ? 2.0 : 2.4;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < xs.length; i++) {
      if (!Number.isFinite(ys1[i])) {
        started = false;
        continue;
      }
      const px = toPxX(xs[i]);
      const py = toPxY(ys1[i]);
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();

    if (isDiscrete) {
      ctx.fillStyle = '#38bdf8';
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(ys1[i])) continue;
        ctx.beginPath();
        ctx.arc(toPxX(xs[i]), toPxY(ys1[i]), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!isDiscrete && typeof spec.highlightX === 'number' && spec.highlightX >= xMin && spec.highlightX <= xMax) {
      const hy = evalPrimary(spec.highlightX, params);
      if (Number.isFinite(hy)) {
        const hxPx = toPxX(spec.highlightX);
        const hyPx = toPxY(hy);
        ctx.strokeStyle = '#be123c';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hxPx, padT);
        ctx.lineTo(hxPx, H - padB);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#be123c';
        ctx.beginPath();
        ctx.arc(hxPx, hyPx, 5.5, 0, Math.PI * 2);
        ctx.fill();

        if (spec.highlightLabel) {
          ctx.font = '500 11px "IBM Plex Sans", sans-serif';
          ctx.textAlign = hxPx > W - 150 ? 'right' : 'left';
          ctx.fillText(spec.highlightLabel, hxPx + (hxPx > W - 150 ? -9 : 9), hyPx - 8);
        }
      }
    }
  }, [spec, params, isDiscrete, activeSweep]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || seriesCache.xs.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const padL = 54;
    const padR = 24;
    const plotW = rect.width - padL - padR;
    const relX = (e.clientX - rect.left - padL) / plotW;
    if (relX < 0 || relX > 1) {
      setHoverPoint(null);
      return;
    }
    const idx = Math.min(seriesCache.xs.length - 1, Math.max(0, Math.round(relX * (seriesCache.xs.length - 1))));
    const x = seriesCache.xs[idx];
    const y = seriesCache.ys[idx];
    if (Number.isFinite(y)) setHoverPoint({ x, y });
  };

  return (
    <div className="canvas-shell">
      <div className="canvas-head">
        <div>
          <h2 className="canvas-title">{spec.title}</h2>
          <p className="canvas-sub">{spec.subtitle}</p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
          <div className="font-mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
            {isDiscrete ? `x_{n+1} = ${spec.primaryExpr}` : `f(x) = ${spec.primaryExpr}`}
          </div>
          {canSweep && (
            <div className="seg-toggle">
              <button
                type="button"
                title="Plot step-by-step state trajectory x_n over iterations"
                className={viewMode === 'trajectory' ? 'active' : ''}
                onClick={() => setViewMode('trajectory')}
              >
                Trajectory
              </button>
              <button
                type="button"
                title="Sweep the primary parameter across its full range to reveal period-doubling and chaos"
                className={viewMode === 'bifurcation' ? 'active' : ''}
                onClick={() => setViewMode('bifurcation')}
              >
                Bifurcation sweep
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="canvas-frame">
        <canvas ref={canvasRef} onMouseMove={handleMouseMove} onMouseLeave={() => setHoverPoint(null)} />
        {hoverPoint && !activeSweep && (
          <div className="readout-chip">
            {isDiscrete ? `n = ${Math.round(hoverPoint.x)}` : `x = ${hoverPoint.x.toFixed(3)}`} &nbsp;|&nbsp; y = {hoverPoint.y.toFixed(4)}
          </div>
        )}
      </div>

      {spec.parameters.length > 0 && (
        <div className="sliders-grid">
          {spec.parameters.map((p) => {
            const val = params[p.key] ?? p.defaultValue;
            return (
              <div key={p.key} className="slider-control">
                <div className="slider-top">
                  <span>
                    {p.label} (<span className="font-mono">{p.key}</span>)
                  </span>
                  <span className="slider-val">
                    {val.toFixed(2)}
                    {p.unit ? ` ${p.unit}` : ''}
                  </span>
                </div>
                <input
                  type="range"
                  min={p.min}
                  max={p.max}
                  step={p.step}
                  value={val}
                  onChange={(e) => onParamChange(p.key, parseFloat(e.target.value))}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
