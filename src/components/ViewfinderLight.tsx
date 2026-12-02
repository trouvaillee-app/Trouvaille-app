import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type TouchEvent } from "react";
import { LockKeyhole, Sun } from "lucide-react";
import { clampCameraZoom } from "@/lib/captureFraming";
import { triggerMechanicalDetent } from "@/lib/haptics";
import { playDialTick } from "@/lib/soundEffects";

interface Point {
  x: number;
  y: number;
}

const lightLimit = 24;

export function ViewfinderLight({
  light,
  onLightChange,
  onSelectPoint,
  lockedPoint,
  onToggleLock,
  zoom = 1,
  onZoomChange,
}: {
  light: number;
  onLightChange: (light: number) => void;
  onSelectPoint: (point: Point) => Promise<boolean>;
  lockedPoint?: Point;
  onToggleLock?: (point: Point) => Promise<boolean>;
  zoom?: number;
  onZoomChange?: (zoom: number) => void;
}) {
  const surface = useRef<HTMLButtonElement>(null);
  const range = useRef<HTMLInputElement>(null);
  const focusRange = useRef(false);
  const hideTimer = useRef<number>(undefined);
  const holdTimer = useRef<number>(undefined);
  const pressedLock = useRef(false);
  const lastTap = useRef(0);
  const pinch = useRef<{ startDist: number; startZoom: number; activated: boolean }>(undefined);
  const drag = useRef<{ id: number; startX: number; startY: number; light: number; moved: boolean }>(undefined);
  const [meter, setMeter] = useState<{ point: Point; focused: boolean }>();
  const [visible, setVisible] = useState(false);
  const [adjusting, setAdjusting] = useState(false);

  useEffect(() => () => {
    window.clearTimeout(hideTimer.current);
    window.clearTimeout(holdTimer.current);
  }, []);
  useEffect(() => {
    if (!focusRange.current) return;
    const frame = requestAnimationFrame(() => {
      focusRange.current = false;
      range.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [meter]);

  const hideSoon = () => {
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (range.current?.matches(":focus-visible")) return;
      setVisible(false);
    }, 2800);
  };

  const showMeter = (point: Point) => {
    window.clearTimeout(hideTimer.current);
    setMeter({ point, focused: false });
    setVisible(true);
    void onSelectPoint(point).then((focused) => {
      if (focused) setMeter((current) => current?.point === point ? { point, focused } : current);
    });
  };

  const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (pinch.current || !event.isPrimary || event.button !== 0 || drag.current) return;
    pressedLock.current = false;
    const bounds = event.currentTarget.getBoundingClientRect();
    const point = { x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height };
    drag.current = { id: event.pointerId, startX: event.clientX, startY: event.clientY, light, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setAdjusting(false);
    showMeter(point);
    if (onToggleLock && !lockedPoint) {
      holdTimer.current = window.setTimeout(() => { void onToggleLock(point); }, 550);
    }
  };

  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (pinch.current) return;
    const gesture = drag.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    const distance = gesture.startY - event.clientY;
    if (Math.hypot(event.clientX - gesture.startX, distance) >= 7) window.clearTimeout(holdTimer.current);
    if (!gesture.moved && Math.abs(distance) < 6) return;
    gesture.moved = true;
    setAdjusting(true);
    const nextLight = Math.max(-lightLimit, Math.min(lightLimit, gesture.light + Math.round(distance / 4)));
    if (nextLight !== light) {
      if (nextLight === 0 || Math.floor(nextLight / 2) !== Math.floor(light / 2)) {
        playDialTick();
        void triggerMechanicalDetent(nextLight === 0 ? 0.85 : 0.4);
      }
      onLightChange(nextLight);
    }
  };

  const endDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.id !== event.pointerId) return;
    const moved = drag.current.moved;
    window.clearTimeout(holdTimer.current);
    drag.current = undefined;
    if (!moved && !pinch.current && light !== 0) {
      const now = performance.now();
      if (now - lastTap.current < 280) {
        onLightChange(0);
        lastTap.current = 0;
      } else {
        lastTap.current = now;
      }
    }
    hideSoon();
  };

  const handleTouchStart = (event: TouchEvent<HTMLButtonElement>) => {
    if (!onZoomChange || event.touches.length !== 2) return;
    const [t0, t1] = [event.touches[0], event.touches[1]];
    const startDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    if (startDist < 28) return;
    drag.current = undefined;
    window.clearTimeout(holdTimer.current);
    setVisible(false);
    pinch.current = {
      startDist,
      startZoom: zoom,
      activated: false,
    };
  };

  const handleTouchMove = (event: TouchEvent<HTMLButtonElement>) => {
    if (!onZoomChange || !pinch.current || event.touches.length !== 2) return;
    const [t0, t1] = [event.touches[0], event.touches[1]];
    const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
    if (!pinch.current.activated) {
      if (Math.abs(dist - pinch.current.startDist) < 14) return;
      pinch.current.activated = true;
      pinch.current.startDist = Math.max(28, dist);
      pinch.current.startZoom = zoom;
      return;
    }
    const nextZoom = clampCameraZoom(pinch.current.startZoom * (dist / Math.max(28, pinch.current.startDist)));
    onZoomChange(nextZoom);
  };

  const handleTouchEnd = (event: TouchEvent<HTMLButtonElement>) => {
    if (!pinch.current || event.touches.length >= 2) return;
    pinch.current = undefined;
  };

  const value = light > 0 ? `+${light}` : String(light);
  return (
    <div className="capture-meter" onKeyDown={(event) => {
      if (event.key !== "Escape" || !visible) return;
      event.preventDefault();
      setVisible(false);
      surface.current?.focus({ preventScroll: true });
    }}>
      <button
        ref={surface}
        type="button"
        className="capture-meter-surface"
        aria-label="Focus and adjust exposure"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onContextMenu={(event) => event.preventDefault()}
        onClick={(event) => {
          if (event.detail !== 0) return;
          focusRange.current = true;
          setAdjusting(true);
          showMeter({ x: .5, y: .5 });
        }}
      />
      {meter && (
        <div
          className="capture-meter-anchor"
          data-hidden={!visible || undefined}
          data-left={meter.point.x > .5 || undefined}
          data-metered={meter.focused || undefined}
          style={{ "--meter-x": `${meter.point.x * 100}%`, "--meter-y": `${meter.point.y * 100}%` } as CSSProperties}
          inert={!visible}
        >
          <span className="capture-meter-reticle" aria-hidden="true" />
          {adjusting && <div className="capture-meter-control">
            <Sun size={14} strokeWidth={1.6} aria-hidden="true" />
            <input
              ref={range}
              className="capture-meter-range"
              type="range"
              min={-lightLimit}
              max={lightLimit}
              value={light}
              aria-label="Exposure"
              aria-valuetext={value}
              onPointerDown={() => window.clearTimeout(hideTimer.current)}
              onPointerUp={hideSoon}
              onPointerCancel={hideSoon}
              onBlur={hideSoon}
              onChange={(event) => {
                const nextLight = Number(event.target.value);
                if (nextLight !== light && (nextLight === 0 || Math.floor(nextLight / 2) !== Math.floor(light / 2))) {
                  playDialTick();
                  void triggerMechanicalDetent(nextLight === 0 ? 0.85 : 0.4);
                }
                onLightChange(nextLight);
                hideSoon();
              }}
            />
            {light !== 0 && <span aria-hidden="true">{value}</span>}
            {onToggleLock && !lockedPoint && (
              <button type="button" className="capture-meter-lock-action" aria-label="Lock focus"
                onPointerDown={() => window.clearTimeout(hideTimer.current)}
                onFocus={() => window.clearTimeout(hideTimer.current)} onBlur={hideSoon}
                onClick={async (event) => {
                  const button = event.currentTarget;
                  if (await onToggleLock(meter.point) && document.activeElement === button) surface.current?.focus();
                  hideSoon();
                }}>
                <LockKeyhole size={13} strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
          </div>}
        </div>
      )}
      {lockedPoint && onToggleLock && (
        <button type="button" className="capture-meter-lock" aria-label="Unlock focus"
          style={{ "--meter-x": `${lockedPoint.x * 100}%`, "--meter-y": `${lockedPoint.y * 100}%` } as CSSProperties}
          onPointerDown={() => { pressedLock.current = true; }}
          onPointerCancel={() => { pressedLock.current = false; }}
          onClick={async (event) => {
            // Releasing the long press can synthesize a click where the unlock button just appeared.
            if (event.detail > 0 && !pressedLock.current) return;
            pressedLock.current = false;
            const button = event.currentTarget;
            if (await onToggleLock(lockedPoint) && document.activeElement === button) surface.current?.focus();
          }}>
          <span className="liquid-glass"><LockKeyhole size={13} strokeWidth={1.7} aria-hidden="true" /></span>
        </button>
      )}
    </div>
  );
}
