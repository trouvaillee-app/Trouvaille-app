import { useEffect, useState } from "react";
import { isNativeIosCameraSupported, TrouvailleCamera } from "@/lib/nativeCamera";

const radians = Math.PI / 180;

export function CaptureHorizon() {
  const [roll, setRoll] = useState<number>();

  useEffect(() => {
    if (isNativeIosCameraSupported()) {
      let active = true;
      let handle: { remove: () => Promise<void> } | undefined;
      void TrouvailleCamera.addListener("deviceOrientation", ({ rollDeg }) => {
        if (!active || !Number.isFinite(rollDeg)) return;
        const normalized = ((rollDeg + 90) % 180 + 180) % 180 - 90;
        setRoll(Math.round(normalized * 2) / 2);
      }).then((listener) => {
        if (!active) void listener.remove();
        else handle = listener;
      }).catch(() => undefined);
      return () => {
        active = false;
        void handle?.remove();
      };
    }

    const measure = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (beta === null || gamma === null) {
        setRoll(undefined);
        return;
      }
      // Project world-up onto the screen using the third row of the device rotation matrix.
      const across = -Math.cos(beta * radians) * Math.sin(gamma * radians);
      const up = Math.sin(beta * radians);
      if (Math.hypot(across, up) < .25) {
        setRoll(undefined);
        return;
      }
      const screenAngle = screen.orientation?.angle ?? window.orientation ?? 0;
      const angle = Math.atan2(across, up) / radians - screenAngle;
      const normalized = ((angle + 90) % 180 + 180) % 180 - 90;
      setRoll(Math.round(normalized * 2) / 2);
    };
    window.addEventListener("deviceorientation", measure);
    return () => window.removeEventListener("deviceorientation", measure);
  }, []);

  if (roll === undefined) return null;
  const level = Math.abs(roll) <= 1;
  return (
    <div className="capture-horizon" data-level={level || undefined} aria-hidden="true">
      <span style={{ rotate: `${level ? 0 : Math.max(-32, Math.min(32, roll))}deg` }} />
    </div>
  );
}
