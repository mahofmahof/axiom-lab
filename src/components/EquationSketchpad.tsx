import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Check } from 'lucide-react';

interface Props {
  onCapture: (base64Png: string) => void;
  onClose: () => void;
}

export const EquationSketchpad: React.FC<Props> = ({ onCapture, onClose }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, []);

  const getPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  };

  const handleDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current;
    if (!c) return;
    c.setPointerCapture(e.pointerId);
    const ctx = c.getContext('2d')!;
    const { x, y } = getPos(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    setDrawing(true);
    setHasInk(true);
  };

  const handleMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing || !canvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    const { x, y } = getPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleUp = () => setDrawing(false);

  const handleClear = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    setHasInk(false);
  };

  const handleUse = () => {
    const c = canvasRef.current;
    if (!c || !hasInk) return;
    const dataUrl = c.toDataURL('image/png');
    onCapture(dataUrl.split(',')[1]);
    onClose();
  };

  return (
    <div className="sketch-box">
      <div className="sketch-head">
        <span>Draw an equation or curve for Gemini Vision</span>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="preset-btn" onClick={handleClear}>
            <Trash2 size={12} style={{ marginRight: 4, verticalAlign: '-1px' }} />
            Clear
          </button>
          <button type="button" className="preset-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary-btn" style={{ padding: '4px 10px', fontSize: '0.78rem' }} disabled={!hasInk} onClick={handleUse}>
            <Check size={13} />
            <span>Attach sketch</span>
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={680}
        height={200}
        className="sketch-canvas"
        onPointerDown={handleDown}
        onPointerMove={handleMove}
        onPointerUp={handleUp}
        onPointerLeave={handleUp}
      />
    </div>
  );
};
