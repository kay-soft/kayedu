"use client";

import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from "react";

/** One stroke's points, as fractions of the pad's size, so a resize keeps the drawing. */
type Point = { x: number; y: number };

/**
 * A box to sign in with a finger, a pen or the mouse (AA7, T29). The pad is
 * paper: light in dark mode too, with ink in the text colour. The drawing
 * lives in the canvas the parent holds (`canvasRef`), which it reads on Save.
 * `resetKey` wipes it. A drawing is never kept in a draft (docs/02 §8).
 */
export function SignaturePad({
  canvasRef,
  resetKey,
  label,
  onInk,
}: {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  resetKey: number;
  label: string;
  /** Something was drawn. */
  onInk: () => void;
}) {
  const strokes = useRef<Point[][]>([]);
  const drawing = useRef<number | null>(null);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    // Twice the pixels at least: the signature is printed.
    const ratio = Math.max(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.scale(ratio, ratio);
    context.strokeStyle = getComputedStyle(canvas).color;
    context.fillStyle = context.strokeStyle;
    context.lineWidth = 2.4;
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const stroke of strokes.current) {
      const points = stroke.map((point) => ({ x: point.x * width, y: point.y * height }));
      context.beginPath();
      if (points.length === 1) {
        context.arc(points[0].x, points[0].y, 1.4, 0, Math.PI * 2);
        context.fill();
        continue;
      }
      context.moveTo(points[0].x, points[0].y);
      for (let index = 1; index < points.length - 1; index += 1) {
        const next = points[index + 1];
        // Through the middles of the segments: a smooth line, not a chain of corners.
        context.quadraticCurveTo(points[index].x, points[index].y, (points[index].x + next.x) / 2, (points[index].y + next.y) / 2);
      }
      const last = points[points.length - 1];
      context.lineTo(last.x, last.y);
      context.stroke();
    }
  }, [canvasRef]);

  useEffect(() => {
    strokes.current = [];
    drawing.current = null;
    redraw();
  }, [resetKey, redraw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvasRef, redraw]);

  const pointAt = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height };
  };

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-signature-pad
      className="theme-light block h-44 w-full cursor-crosshair touch-none rounded-lg border border-border-strong bg-surface text-text-primary"
      onPointerDown={(event) => {
        if (drawing.current !== null || (event.pointerType === "mouse" && event.button !== 0)) return;
        drawing.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
        strokes.current.push([pointAt(event)]);
        redraw();
        onInk();
      }}
      onPointerMove={(event) => {
        if (drawing.current !== event.pointerId) return;
        strokes.current[strokes.current.length - 1]?.push(pointAt(event));
        redraw();
      }}
      onPointerUp={(event) => {
        if (drawing.current === event.pointerId) drawing.current = null;
      }}
      onPointerCancel={(event) => {
        if (drawing.current === event.pointerId) drawing.current = null;
      }}
    />
  );
}
