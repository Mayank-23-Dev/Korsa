import React, { useEffect, useRef } from 'react';
import { cn } from '@/lib/utils';

interface ParticlesProps {
  className?: string;
  quantity?: number;
  staticity?: number;
  ease?: number;
  size?: number;
  color?: string;
  accentColor?: string;
  vx?: number;
  vy?: number;
}

function hexToRgb(hex: string): [number, number, number] {
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean
      .split('')
      .map((char) => char + char)
      .join('');
  }
  const hexInt = Number.parseInt(clean, 16) || 0xffffff;
  return [(hexInt >> 16) & 255, (hexInt >> 8) & 255, hexInt & 255];
}

export const Particles: React.FC<ParticlesProps> = ({
  className = '',
  quantity = 120,
  size = 0.55,
  color = '#e0f2fe',
  accentColor = '#38bdf8',
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isMobileOrCoarse =
      window.innerWidth < 768 || window.matchMedia('(pointer: coarse)').matches;
    const baseRgb = hexToRgb(color);
    const accentRgb = hexToRgb(accentColor);

    const drawStaticStars = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, isMobileOrCoarse ? 1 : 2);
      const w = container.offsetWidth;
      const h = container.offsetHeight;
      if (w <= 0 || h <= 0) return;

      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const baseQty = isMobileOrCoarse ? Math.min(quantity, 40) : quantity;
      const count = Math.max(
        isMobileOrCoarse ? 24 : 50,
        Math.round(baseQty * Math.min(1.4, (w * h) / (1280 * 800))),
      );

      for (let i = 0; i < count; i++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        const r = Math.random() * 1.55 + size;
        const alpha = +(Math.random() * 0.5 + 0.22).toFixed(2);
        const rgb = Math.random() < 0.28 ? accentRgb : baseRgb;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
        ctx.fill();
      }
    };

    drawStaticStars();
    const ro = new ResizeObserver(() => drawStaticStars());
    ro.observe(container);

    return () => {
      ro.disconnect();
    };
  }, [quantity, size, color, accentColor]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn('pointer-events-none fixed inset-0 z-0 overflow-hidden', className)}
    >
      <canvas ref={canvasRef} className="size-full" />
    </div>
  );
};
