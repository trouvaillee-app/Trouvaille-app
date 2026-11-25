type TorchConstraintSet = MediaTrackConstraintSet & { torch?: boolean };

export function canUseCameraTorch(track: MediaStreamTrack) {
  try {
    const { torch } = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean | boolean[] };
    return torch === true || (Array.isArray(torch) && torch.includes(true));
  } catch {
    return false;
  }
}

/**
 * Toggle device torch using minimal constraint payloads so mobile Safari / WKWebView
 * and Android WebView do not reject unrelated stream constraints.
 */
export async function setCameraTorch(track: MediaStreamTrack, enabled: boolean, zoom?: number): Promise<void> {
  const torchConstraint: TorchConstraintSet = { torch: enabled };
  const lens = zoom === undefined ? {} : { zoom: { exact: zoom } };
  try {
    await track.applyConstraints({ ...lens, advanced: [torchConstraint] });
  } catch {
    await track.applyConstraints({ ...lens, ...torchConstraint });
  }
}

/**
 * Wait for the camera LED torch + AE loop to settle and deliver a lit video frame.
 */
export function waitForTorchExposure(
  signal: AbortSignal,
  video?: HTMLVideoElement,
  settleMs = 380,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let rafId: number | undefined;
    let frameCallbackId: number | undefined;

    const finish = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(settleTimer);
      window.clearTimeout(frameCapTimer);
      if (rafId !== undefined) cancelAnimationFrame(rafId);
      if (frameCallbackId !== undefined && video && typeof video.cancelVideoFrameCallback === "function") {
        video.cancelVideoFrameCallback(frameCallbackId);
      }
      signal.removeEventListener("abort", finish);
      resolve();
    };

    let frameCapTimer: number | undefined;
    const waitForFreshFrames = () => {
      if (settled || signal.aborted) {
        finish();
        return;
      }
      if (!video || typeof video.requestVideoFrameCallback !== "function") {
        finish();
        return;
      }
      let remainingFrames = 3;
      frameCapTimer = window.setTimeout(finish, 240);
      const onFrame = () => {
        if (settled || signal.aborted) {
          finish();
          return;
        }
        remainingFrames -= 1;
        if (remainingFrames <= 0) {
          finish();
        } else {
          frameCallbackId = video.requestVideoFrameCallback(onFrame);
        }
      };
      frameCallbackId = video.requestVideoFrameCallback(onFrame);
    };

    const settleTimer = window.setTimeout(waitForFreshFrames, settleMs);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function waitForRetinaFlashExposure(
  signal: AbortSignal,
  video?: HTMLVideoElement,
  settleMs = 240,
): Promise<void> {
  return waitForTorchExposure(signal, video, settleMs);
}
