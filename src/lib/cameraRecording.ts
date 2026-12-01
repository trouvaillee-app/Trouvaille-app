/** Record one canvas session. Each invocation owns and releases only its own tracks. */
export async function recordCameraClip(
  canvas: HTMLCanvasElement,
  fpsLimit: number | undefined,
  microphone: boolean,
  signal: AbortSignal,
  onStart: () => void,
  onMicDenied: () => void,
): Promise<Blob> {
  if (typeof MediaRecorder === "undefined" || typeof canvas.captureStream !== "function") {
    throw new Error("Video recording unavailable.");
  }
  const formats = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4;codecs=h264",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm",
  ].filter((type) => MediaRecorder.isTypeSupported(type));
  if (!formats.length) throw new Error("Video encoding unavailable.");

  const tracks: MediaStreamTrack[] = [];
  try {
    if (microphone) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        tracks.push(...mic.getTracks());
      } catch {
        if (!signal.aborted) onMicDenied();
      }
    }
    if (signal.aborted) throw new DOMException("Recording cancelled.", "AbortError");

    // A producer-paced canvas already draws at the requested cadence. A second,
    // unsynchronised capture clock can skip a painted frame at the same nominal fps.
    const frames = (fpsLimit === undefined ? canvas.captureStream() : canvas.captureStream(fpsLimit)).getVideoTracks();
    tracks.push(...frames);
    if (!frames.length || frames.every((track) => track.readyState === "ended")) {
      throw new Error("Video frame capture unavailable.");
    }

    const stream = new MediaStream(tracks);
    let encoder: MediaRecorder | undefined;
    for (const mimeType of formats) {
      try {
        encoder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
        break;
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotSupportedError")) throw error;
      }
    }
    if (!encoder) throw new Error("Video encoding unavailable.");

    const recorder = encoder;
    const chunks: Blob[] = [];
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: (() => void) | undefined;

    try {
      return await new Promise<Blob>((resolve, reject) => {
        stop = () => {
          try {
            timer = setTimeout(() => reject(new Error("The video encoder could not finish the clip.")), 10000);
            if (recorder.state !== "inactive") recorder.stop();
          } catch (error) {
            reject(error);
          }
        };
        recorder.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data);
        };
        recorder.onerror = () => reject(new Error("Video encoder stopped unexpectedly."));
        recorder.onstop = () => {
          if (!chunks.length) {
            reject(new Error("The clip has no recorded frames."));
            return;
          }
          resolve(new Blob(chunks, { type: recorder.mimeType || chunks[0].type }));
        };
        signal.addEventListener("abort", stop, { once: true });
        recorder.start(200);
        onStart();
      });
    } finally {
      clearTimeout(timer);
      if (stop) signal.removeEventListener("abort", stop);
      recorder.onstop = recorder.onerror = recorder.ondataavailable = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
  } finally {
    tracks.forEach((track) => track.stop());
  }
}
