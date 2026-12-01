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

interface StarCircle {
  x: number;
  y: number;
  translateX: number;
  translateY: number;
  size: number;
  alpha: number;
  targetAlpha: number;
  dx: number;
  dy: number;
  magnetism: number;
  isAccent: boolean;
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

function remapValue(
  value: number,
  start1: number,
  end1: number,
  start2: number,
  end2: number,
): number {
  const remapped = ((value - start1) * (end2 - start2)) / (end1 - start1) + start2;
  return remapped > 0 ? remapped : 0;
}

export const Particles: React.FC<ParticlesProps> = ({
  className = '',
  quantity = 120,
  staticity = 45,
  ease = 42,
  size = 0.55,
  color = '#e0f2fe',
  accentColor = '#38bdf8',
  vx = 0,
  vy = 0,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const baseRgb = hexToRgb(color);
    const accentRgb = hexToRgb(accentColor);
    const circles: StarCircle[] = [];
    const mouse = { x: 0, y: 0 };
    const canvasSize = { w: 0, h: 0 };
    let rafId = 0;

    const createStar = (): StarCircle => ({
      x: Math.random() * Math.max(1, canvasSize.w),
      y: Math.random() * Math.max(1, canvasSize.h),
      translateX: 0,
      translateY: 0,
      size: Math.random() * 1.55 + size,
      alpha: 0,
      targetAlpha: parseFloat((Math.random() * 0.55 + 0.25).toFixed(2)),
      dx: (Math.random() - 0.5) * 0.14,
      dy: (Math.random() - 0.5) * 0.14,
      magnetism: 0.2 + Math.random() * 4.2,
      isAccent: Math.random() < 0.28,
    });

    const drawStar = (star: StarCircle, update = false) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rgb = star.isAccent ? accentRgb : baseRgb;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.translate(star.translateX, star.translateY);
      ctx.beginPath();
      ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${star.alpha})`;
      ctx.fill();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (!update) {
        circles.push(star);
      }
    };

    const initStars = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvasSize.w = container.offsetWidth;
      canvasSize.h = container.offsetHeight;
      canvas.width = canvasSize.w * dpr;
      canvas.height = canvasSize.h * dpr;
      canvas.style.width = `${canvasSize.w}px`;
      canvas.style.height = `${canvasSize.h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasSize.w, canvasSize.h);

      circles.length = 0;
      const responsiveCount = Math.max(
        50,
        Math.round((quantity * Math.min(1.4, (canvasSize.w * canvasSize.h) / (1280 * 800)))),
      );
      for (let i = 0; i < responsiveCount; i++) {
        const star = createStar();
        if (reducedMotion) star.alpha = star.targetAlpha;
        drawStar(star);
      }
    };

    const handleMouseMove = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const { w, h } = canvasSize;
      const x = event.clientX - rect.left - w / 2;
      const y = event.clientY - rect.top - h / 2;
      if (x < w / 2 && x > -w / 2 && y < h / 2 && y > -h / 2) {
        mouse.x = x;
        mouse.y = y;
      }
    };

    const handleMouseLeave = () => {
      mouse.x = 0;
      mouse.y = 0;
    };

    const tick = () => {
      ctx.clearRect(0, 0, canvasSize.w, canvasSize.h);

      // Subtle cursor radial aura behind stars
      if (mouse.x !== 0 || mouse.y !== 0) {
        const cx = canvasSize.w / 2 + mouse.x;
        const cy = canvasSize.h / 2 + mouse.y;
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, 240);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.08)');
        grad.addColorStop(0.45, 'rgba(30, 63, 216, 0.04)');
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvasSize.w, canvasSize.h);
      }

      for (let i = circles.length - 1; i >= 0; i--) {
        const star = circles[i];
        const edge = [
          star.x + star.translateX - star.size,
          canvasSize.w - star.x - star.translateX - star.size,
          star.y + star.translateY - star.size,
          canvasSize.h - star.y - star.translateY - star.size,
        ];
        const closestEdge = Math.min(...edge);
        const remapClosestEdge = parseFloat(remapValue(closestEdge, 0, 24, 0, 1).toFixed(2));
        if (remapClosestEdge > 1) {
          star.alpha = Math.min(star.targetAlpha, star.alpha + 0.02);
        } else {
          star.alpha = star.targetAlpha * remapClosestEdge;
        }

        star.x += star.dx + vx;
        star.y += star.dy + vy;
        star.translateX += (mouse.x / (staticity / star.magnetism) - star.translateX) / ease;
        star.translateY += (mouse.y / (staticity / star.magnetism) - star.translateY) / ease;

        drawStar(star, true);

        if (
          star.x < -star.size ||
          star.x > canvasSize.w + star.size ||
          star.y < -star.size ||
          star.y > canvasSize.h + star.size
        ) {
          circles.splice(i, 1);
          drawStar(createStar());
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    initStars();
    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(tick);
    }

    const ro = new ResizeObserver(() => initStars());
    ro.observe(container);
    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    window.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseleave', handleMouseLeave);
    };
  }, [quantity, staticity, ease, size, color, accentColor, vx, vy]);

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
