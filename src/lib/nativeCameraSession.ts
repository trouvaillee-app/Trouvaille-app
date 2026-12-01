// Serialize bridge start/stop across React effect cleanup and the next mount.
let tail: Promise<void> = Promise.resolve();

export function queueNativeCameraOperation<T>(operation: () => Promise<T>): Promise<T> {
  const result = tail.then(operation);
  tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
