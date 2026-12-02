import { describe, expect, it } from "vitest";
import {
  applyRecipeToPhotos,
  attachPhotoMaskAndMetadata,
  canRemixRecipe,
  captureFrameToActiveRoll,
  closeRollEarly,
  confirmSwitchRollStock,
  createInitialAppState,
  createRemixedPhotoSession,
  deleteRollPhotos,
  getActiveRoll,
  importPhotoToRoll,
  loadAppState,
  saveAppState,
  setAutoSaveToPhotosPreference,
  setExportFormatPreference,
  setHapticsPreference,
  setPreserveCameraSettingsPreference,
  setPuristRollModePreference,
  setSavedCameraPrefs,
  setShowFocalTagPreference,
  switchRollStock,
  updatePhotoRecipe,
} from "@/lib/rollStorage";
import { createDefaultRecipe } from "@/lib/filmStocks";
const sampleFrame = "/studio-low-tide.jpg";

describe("rollStorage & 24-frame roll lifecycle", () => {
  it("keeps a captured flash and its developed preview with the original photo", () => {
    const flash = captureFrameToActiveRoll(createInitialAppState(), sampleFrame, { flashFired: true }, {
      previewDataUrl: "/developed-preview.jpg",
    });
    expect(flash.photo).toMatchObject({
      originalDataUrl: sampleFrame,
      previewDataUrl: "/developed-preview.jpg",
      flashFired: true,
      caption: "Frame 01",
    });
    const ambient = captureFrameToActiveRoll(flash.nextState, sampleFrame);
    const pasted = applyRecipeToPhotos(ambient.nextState, [ambient.photo.id], flash.photo.recipe);
    expect(pasted.photos.find((photo) => photo.id === ambient.photo.id)?.recipe.flashFired).toBeUndefined();
    const reverse = applyRecipeToPhotos(pasted, [flash.photo.id], ambient.photo.recipe);
    expect(reverse.photos.find((photo) => photo.id === flash.photo.id)?.recipe.flashFired).toBe(true);
  });

  it("restores readable captions on older captures without changing their original photo", async () => {
    const oldFrame = captureFrameToActiveRoll(createInitialAppState(), sampleFrame, { flashFired: true }, "data:image/jpeg;base64,OLD_THUMBNAIL");
    const key = "trouvaille_app_state_v2";
    window.localStorage.setItem(key, JSON.stringify(oldFrame.nextState));
    try {
      const state = await loadAppState();
      expect(state.photos.find((photo) => photo.id === oldFrame.photo.id)).toMatchObject({
        caption: "Frame 01",
        originalDataUrl: sampleFrame,
        recipe: { flashFired: true },
      });
    } finally {
      window.localStorage.removeItem(key);
    }
  });

  it("replaces only the old demo originals and fills the sample collection on load", async () => {
    const original = createInitialAppState();
    const legacy = captureFrameToActiveRoll(original, "data:image/jpeg;base64,OLD");
    legacy.photo.id = "ph_seed_1";
    legacy.nextState.rolls[0].frameIds = [legacy.photo.id];
    const real = importPhotoToRoll(legacy.nextState, "/my-photograph.jpg", "dune-200");
    const key = "trouvaille_app_state_v2";
    window.localStorage.setItem(key, JSON.stringify(real.nextState));
    try {
      const updated = await loadAppState();
      expect(updated.photos).toHaveLength(13);
      expect(updated.photos.find((photo) => photo.id === "ph_seed_1")).toMatchObject({
        originalDataUrl: "/studio-roll/volcanic-shore.jpg",
        rollId: original.activeRollId,
        frameNumber: 1,
      });
      expect(updated.photos.find((photo) => photo.id === real.photo.id)).toEqual(real.photo);
      expect(getActiveRoll(updated).frameIds).toEqual(["ph_seed_1"]);
      expect(new Set(updated.photos.filter((photo) => photo.id !== real.photo.id).map((photo) => photo.originalDataUrl)).size).toBe(12);
      expect((await loadAppState()).photos).toEqual(updated.photos);
    } finally {
      window.localStorage.removeItem(key);
    }
  });

  it("starts a fresh install with an empty camera roll, photo library, and mirrorCamera enabled", () => {
    const state = createInitialAppState();
    expect(getActiveRoll(state).frameIds).toEqual([]);
    expect(state.photos).toEqual([]);
    expect(state.mirrorCamera).toBe(true);
    expect(state.finderStyle).toBe("glass");
  });

  it("keeps frame numbers monotonic after mid-roll deletions and reopens completed rolls if frames are deleted", () => {
    let state = createInitialAppState();
    for (let i = 0; i < 24; i++) {
      state = captureFrameToActiveRoll(state, sampleFrame).nextState;
    }
    expect(getActiveRoll(state).status).toBe("completed");

    const frame5 = state.photos.find((p) => p.frameNumber === 5)!;
    const frame24 = state.photos.find((p) => p.frameNumber === 24)!;
    state = deleteRollPhotos(state, [frame5.id, frame24.id]);

    const reopened = getActiveRoll(state);
    expect(reopened.status).toBe("active");
    expect(reopened.completedAt).toBeUndefined();
    expect(reopened.frameIds).toHaveLength(22);

    const nextShot = captureFrameToActiveRoll(state, sampleFrame);
    expect(nextShot.photo.frameNumber).toBe(24);
  });

  it("switches stocks in 1 tap by default (Zero-Friction) and requires confirmation when Purist 24-Roll Mode is enabled", () => {
    let state0 = createInitialAppState();
    for (let i = 0; i < 3; i++) state0 = captureFrameToActiveRoll(state0, sampleFrame).nextState;
    const active0 = getActiveRoll(state0);
    expect(active0.stock).toBe("aster-400");
    expect(active0.frameIds.length).toBe(3);

    // Zero-Friction default: switches immediately without blocking modal while still parking roll
    const instant = switchRollStock(state0, "noir-800");
    expect(instant.requiresConfirm).toBe(false);
    expect(getActiveRoll(instant.nextState).stock).toBe("noir-800");
    expect(instant.nextState.rolls.find((r) => r.id === active0.id)?.status).toBe("parked");

    // Opt-in Purist 24-Roll Mode: requires explicit confirmation mid-roll and parks/resumes properly
    const puristState0 = setPuristRollModePreference(state0, true);
    const check = switchRollStock(puristState0, "noir-800");
    expect(check.requiresConfirm).toBe(true);
    expect(check.activeFrameCount).toBe(3);

    const state1 = confirmSwitchRollStock(puristState0, "noir-800");
    const active1 = getActiveRoll(state1);
    expect(active1.stock).toBe("noir-800");
    expect(active1.frameIds.length).toBe(0);

    const parkedAster = state1.rolls.find((r) => r.id === active0.id);
    expect(parkedAster?.status).toBe("parked");

    // Capture one Noir frame, then switch back to Aster: resumes the 3-frame parked Aster roll
    const { nextState: state2 } = captureFrameToActiveRoll(
      state1,
      sampleFrame,
    );
    const checkBack = switchRollStock(state2, "aster-400");
    expect(checkBack.requiresConfirm).toBe(true);
    expect(checkBack.parkedMatchFrameCount).toBe(3);

    const state3 = confirmSwitchRollStock(state2, "aster-400");
    const resumed = getActiveRoll(state3);
    expect(resumed.id).toBe(active0.id);
    expect(resumed.status).toBe("active");
    expect(resumed.frameIds.length).toBe(3);
  });

  it("supports disk-backed photoFileUri/maskFileUri, async mask attachment, and preferences", async () => {
    let state = createInitialAppState();
    state = setAutoSaveToPhotosPreference(state, true);
    state = setExportFormatPreference(state, "jpeg");
    const { nextState, photo } = captureFrameToActiveRoll(state, "", undefined, {
      photoFileUri: "file:///var/mobile/Documents/photos/shot-1.heic",
    });
    expect(photo.photoFileUri).toBe("file:///var/mobile/Documents/photos/shot-1.heic");
    expect(photo.originalDataUrl).toBe("file:///var/mobile/Documents/photos/shot-1.heic");

    const withMask = attachPhotoMaskAndMetadata(nextState, photo.id, {
      maskFileUri: "file:///var/mobile/Documents/photos/mask-1.jpg",
    });
    const updated = withMask.photos.find((p) => p.id === photo.id)!;
    expect(updated.maskFileUri).toBe("file:///var/mobile/Documents/photos/mask-1.jpg");
    expect(updated.subjectMaskDataUrl).toBe("file:///var/mobile/Documents/photos/mask-1.jpg");
    expect(withMask.autoSaveToPhotos).toBe(true);
    expect(withMask.exportFormat).toBe("jpeg");
  });

  it("marks roll completed at frame 24 and exposes rollCompleted flag", () => {
    let state = createInitialAppState();
    state = closeRollEarly(state); // starts fresh 0/24 Aster roll
    let completed = false;

    for (let i = 1; i <= 24; i++) {
      const res = captureFrameToActiveRoll(state, sampleFrame);
      state = res.nextState;
      completed = res.rollCompleted;
      expect(res.photo.frameNumber).toBe(i);
    }

    expect(completed).toBe(true);
    const active = getActiveRoll(state);
    expect(active.status).toBe("completed");
    expect(active.frameIds.length).toBe(24);
  });

  it("imports photo as standalone item without consuming a 24-frame roll slot", () => {
    const state0 = createInitialAppState();
    const beforeRollCount = getActiveRoll(state0).frameIds.length;
    const { nextState, photo } = importPhotoToRoll(
      state0,
      sampleFrame,
      "dune-200",
    );

    expect(photo.source).toBe("import");
    expect(photo.rollId).toBeUndefined();
    expect(photo.frameNumber).toBeUndefined();
    expect(getActiveRoll(nextState).frameIds.length).toBe(beforeRollCount);
  });

  it("preserves originalDataUrl non-destructively on recipe edits", () => {
    const { nextState: state0 } = captureFrameToActiveRoll(createInitialAppState(), sampleFrame);
    const target = state0.photos[0];
    const originalUrl = target.originalDataUrl;
    const editedRecipe = {
      ...createDefaultRecipe("ember-100", false),
      light: 72,
      grain: 60,
    };

    const state1 = updatePhotoRecipe(state0, target.id, editedRecipe);
    const updated = state1.photos.find((p) => p.id === target.id)!;

    expect(updated.originalDataUrl).toBe(originalUrl);
    expect(updated.recipe.stock).toBe("ember-100");
    expect(updated.recipe.light).toBe(72);
    expect(updated.recipe.dateStamp).toBe(false);
  });

  it("blocks remixing when allowRemix is false and attaches lineage when true", () => {
    const { nextState: state0 } = captureFrameToActiveRoll(createInitialAppState(), sampleFrame);
    const photoId = state0.photos[0].id;
    const allowedRecipe = state0.sharedRecipes.find((r) => r.allowRemix === true)!;
    const blockedRecipe = state0.sharedRecipes.find((r) => r.allowRemix === false)!;

    expect(canRemixRecipe(allowedRecipe)).toBe(true);
    expect(canRemixRecipe(blockedRecipe)).toBe(false);

    expect(() =>
      createRemixedPhotoSession(state0, blockedRecipe, photoId),
    ).toThrow();

    const remixedState = createRemixedPhotoSession(state0, allowedRecipe, photoId);
    const remixedPhoto = remixedState.photos.find((p) => p.id === photoId)!;
    expect(remixedPhoto.recipe.stock).toBe(allowedRecipe.values.stock);
    expect(remixedPhoto.parentRecipe?.recipeId).toBe(allowedRecipe.id);
    expect(remixedPhoto.parentRecipe?.authorHandle).toBe(
      allowedRecipe.authorHandle,
    );
  });

  it("persists haptics, focal tag, and preserved camera preferences cleanly", async () => {
    let state = createInitialAppState();
    state = setHapticsPreference(state, false);
    state = setShowFocalTagPreference(state, false);
    state = setPreserveCameraSettingsPreference(state, true);
    state = setSavedCameraPrefs(state, {
      ratio: "4:5",
      guide: "grid",
      levelEnabled: true,
      delay: 3,
      wbPreset: "daylight",
      tempOverride: 50,
      tintOverride: 50,
      doubleExposure: true,
    });
    const key = "trouvaille_app_state_v2";
    await saveAppState(state);
    try {
      const loaded = await loadAppState();
      expect(loaded.hapticsEnabled).toBe(false);
      expect(loaded.showFocalTag).toBe(false);
      expect(loaded.preserveCameraSettings).toBe(true);
      expect(loaded.savedCameraPrefs).toMatchObject({
        ratio: "4:5",
        guide: "grid",
        levelEnabled: true,
        delay: 3,
        wbPreset: "daylight",
        doubleExposure: true,
      });
    } finally {
      window.localStorage.removeItem(key);
    }
  });

  it("persists captureRotation and subjectMaskDataUrl on captured roll frames", async () => {
    const state0 = createInitialAppState();
    const maskUrl = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
    const { nextState, photo } = captureFrameToActiveRoll(state0, sampleFrame, undefined, {
      captureRotation: 90,
      subjectMaskDataUrl: maskUrl,
    });
    expect(photo.captureRotation).toBe(90);
    expect(photo.subjectMaskDataUrl).toBe(maskUrl);

    const key = "trouvaille_app_state_v2";
    await saveAppState(nextState);
    try {
      const loaded = await loadAppState();
      const restored = loaded.photos.find((p) => p.id === photo.id);
      expect(restored?.captureRotation).toBe(90);
      expect(restored?.subjectMaskDataUrl).toBe(maskUrl);
    } finally {
      window.localStorage.removeItem(key);
    }
  });

  it("preserves vibrance and sharpen across recipe copy/paste", async () => {
    const { applyRecipeToPhotos } = await import("@/lib/rollStorage");
    const s0 = createInitialAppState();
    const first = captureFrameToActiveRoll(s0, sampleFrame);
    const second = captureFrameToActiveRoll(first.nextState, sampleFrame);
    const styled = {
      ...createDefaultRecipe("aster-400", false),
      vibrance: 42,
      sharpen: 35,
      halation: 28,
      bloom: 22,
    };
    const pasted = applyRecipeToPhotos(second.nextState, [second.photo.id], styled);
    const target = pasted.photos.find((p) => p.id === second.photo.id)!;
    expect(target.recipe.vibrance).toBe(42);
    expect(target.recipe.sharpen).toBe(35);
    expect(target.recipe.halation).toBe(28);
    expect(target.recipe.bloom).toBe(22);
  });
});
