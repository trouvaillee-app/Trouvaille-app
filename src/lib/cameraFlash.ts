type TorchConstraintSet = MediaTrackConstraintSet & { torch?: boolean };
type TorchConstraints = Omit<MediaTrackConstraints, "advanced"> & TorchConstraintSet & { advanced?: TorchConstraintSet[] };

export function canUseCameraTorch(track: MediaStreamTrack) {
  try {
    const { torch } = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean | boolean[] };
    return torch === true || (Array.isArray(torch) && torch.includes(true));
  } catch {
    return false;
  }
}

export function setCameraTorch(track: MediaStreamTrack, enabled: boolean) {
  const { torch: _torch, advanced, ...constraints } = track.getConstraints() as TorchConstraints;
  const retained = (advanced ?? []).flatMap(({ torch: _previous, ...setting }) => (
    Object.keys(setting).length ? [setting] : []
  ));
  const torch: TorchConstraintSet = { torch: enabled };
  return track.applyConstraints({ ...constraints, advanced: [...retained, torch] });
}

export function waitForTorchExposure(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const complete = () => {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", complete);
      resolve();
    };
    const timer = window.setTimeout(complete, 160);
    signal.addEventListener("abort", complete, { once: true });
  });
}
