export type FocusMode = "continuous" | "single-shot";

type FocusCapabilities = MediaTrackCapabilities & { focusMode?: string[] };
type FocusSettings = MediaTrackSettings & { focusMode?: string };

export function getFocusModes(track: MediaStreamTrack): FocusMode[] {
  try {
    const modes = (track.getCapabilities() as FocusCapabilities).focusMode ?? [];
    return modes.filter((mode): mode is FocusMode => mode === "continuous" || mode === "single-shot");
  } catch {
    return [];
  }
}

/** Request continuous AF when the browser exposes it; do not fail camera startup on rejection. */
export async function enableContinuousAutofocus(
  track: MediaStreamTrack,
  modes: readonly FocusMode[],
): Promise<boolean> {
  if (!modes.includes("continuous")) return false;
  try {
    await track.applyConstraints({
      ...track.getConstraints(),
      focusMode: { ideal: "continuous" },
    } as MediaTrackConstraints);
    return (track.getSettings() as FocusSettings).focusMode === "continuous";
  } catch {
    return false;
  }
}
