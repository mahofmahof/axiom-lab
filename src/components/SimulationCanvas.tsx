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

  const paramKeys = spec.parameters.map((p) => p.key);
  const isDiscrete = spec.mode === 'discrete_map';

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
    ctx.fillStyle = '#fbfcfd';
    ctx.fillRect(0, 0, W, H);

    const evalPrimary = compileSafeEvaluator(spec.primaryExpr, paramKeys);
    const evalSecondary = spec.secondaryExpr ? compileSafeEvaluator(spec.secondaryExpr, paramKeys) : null;

    let xMin = spec.xRange[0] < spec.xRange[1] ? spec.xRange[0] : 0;
    let xMax = spec.xRange[0] < spec.xRange[1] ? spec.xRange[1] : 10;
    const xs: number[] = [];
    const ys1: number[] = [];
    const ys2: number[] = [];
    let yMin = Infinity;
    let yMax = -Infinity;

    if (isDiscrete && evalPrimary) {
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
        const y1 = evalPrimary ? evalPrimary(x, params) : NaN;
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
    ctx.strokeStyle = '#e5e9f0';
    ctx.lineWidth = 1;
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillStyle = '#6b7280';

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

    // Axis labels
    ctx.fillStyle = '#374151';
    ctx.font = '12px "IBM Plex Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isDiscrete ? 'Iteration (n)' : spec.xLabel, padL + plotW / 2, H - 8);
    ctx.save();
    ctx.translate(15, padT + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(isDiscrete ? 'State x_n' : spec.yLabel, 0, 0);
    ctx.restore();

    // Secondary curve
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

    // Primary curve / trajectory
    ctx.strokeStyle = '#1d4ed8';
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

    // Plot discrete points for iterative maps
    if (isDiscrete) {
      ctx.fillStyle = '#1d4ed8';
      for (let i = 0; i < xs.length; i++) {
        if (!Number.isFinite(ys1[i])) continue;
        ctx.beginPath();
        ctx.arc(toPxX(xs[i]), toPxY(ys1[i]), 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Highlight critical point for continuous curves
    if (!isDiscrete && typeof spec.highlightX === 'number' && spec.highlightX >= xMin && spec.highlightX <= xMax && evalPrimary) {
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
  }, [spec, params, isDiscrete]);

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
        <div className="font-mono" style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
          {isDiscrete ? `x_{n+1} = ${spec.primaryExpr}` : `f(x) = ${spec.primaryExpr}`}
        </div>
      </div>

      <div className="canvas-frame">
        <canvas ref={canvasRef} onMouseMove={handleMouseMove} onMouseLeave={() => setHoverPoint(null)} />
        {hoverPoint && (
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
