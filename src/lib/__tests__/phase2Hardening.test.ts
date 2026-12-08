import { beforeEach, describe, expect, it, vi } from "vitest";
import { Directory, Filesystem } from "@capacitor/filesystem";
import {
  createEmptyLedger,
  evaluateExportAccess,
  recordUniqueExport,
} from "../exportQuota";
import {
  createInitialAppState,
  extractNativePhotoRefs,
  purgeOrphanedNativePhotoFiles,
} from "../rollStorage";
import {
  clampFunnelMeta,
  DEFAULT_MONETIZATION_POLICY,
  normalizeEditableHandle,
} from "../supabase";
import { createDefaultRecipe } from "../filmStocks";
import type { RollPhotoItem } from "@/types";

const { mockIsNativeIos, mockSaveImageToLibrary } = vi.hoisted(() => ({
  mockIsNativeIos: vi.fn(() => false),
  mockSaveImageToLibrary: vi.fn(async () => ({ saved: true, format: "heic" as const })),
}));

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Documents: "DOCUMENTS", Cache: "CACHE" },
  Filesystem: {
    deleteFile: vi.fn().mockResolvedValue(undefined),
    readdir: vi.fn().mockResolvedValue({ files: [] }),
  },
}));

vi.mock("../nativeCamera", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../nativeCamera")>();
  return {
    ...actual,
    isNativeIosCameraSupported: mockIsNativeIos,
    TrouvailleCamera: {
      ...actual.TrouvailleCamera,
      saveImageToLibrary: mockSaveImageToLibrary,
    },
  };
});

import { saveImageToGallery } from "../saveToGallery";

describe("Phase 2 hardening: quota, storage, saveToGallery & funnel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsNativeIos.mockReturnValue(false);
  });

  it("caps initialFreeExports > 100 accurately because MAX_STORED_IDS >= 500", () => {
    const policy = {
      ...DEFAULT_MONETIZATION_POLICY,
      mode: "metered" as const,
      exportQuotaEnabled: true,
      initialFreeExports: 150,
      monthlyFreeExports: 0,
    };
    const now = new Date(2026, 11, 8, 12, 0, 0);
    let ledger = createEmptyLedger(now);
    for (let i = 0; i < 150; i += 1) {
      ledger = recordUniqueExport({
        ledger,
        itemId: `photo_${i}`,
        hasPro: false,
        isSignedIn: true,
        policy,
        now,
      });
    }
    expect(ledger.initialIds.length).toBe(150);
    const next = evaluateExportAccess({
      ledger,
      policy,
      hasPro: false,
      isSignedIn: true,
      itemId: "photo_151",
      now,
    });
    expect(next.allowed).toBe(false);
    expect(next.remaining).toBe(0);
  });

  it("extractNativePhotoRefs includes Live Photo .mov, mask, preview and purges via Directory.Documents", async () => {
    const photo: RollPhotoItem = {
      id: "ph_abc",
      originalDataUrl: "trouvaille-cam://media/photos/cap_99-preview.jpg",
      previewDataUrl: "trouvaille-cam://media/photos/cap_99-preview.jpg",
      masterFileUri: "file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/photos/cap_99-master.heic",
      livePhotoVideoUri: "file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/photos/cap_99-live.mov",
      livePhotoWebPath: "trouvaille-cam://media/photos/cap_99-live.mov",
      maskFileUri: "file:///var/mobile/Containers/Data/Application/OLD-UUID/Documents/photos/cap_99-mask.jpg",
      createdAt: new Date().toISOString(),
      source: "capture",
      recipe: createDefaultRecipe("aster-400", false),
    };
    const refs = extractNativePhotoRefs(photo);
    expect(refs).toContain("trouvaille-cam://media/photos/cap_99-live.mov");
    expect(refs).toContain("trouvaille-cam://media/photos/cap_99-mask.jpg");
    expect(refs).toContain("trouvaille-cam://media/photos/cap_99-preview.jpg");

    const remaining = createInitialAppState();
    await purgeOrphanedNativePhotoFiles([photo], remaining);

    expect(Filesystem.deleteFile).toHaveBeenCalledWith({
      path: "photos/cap_99-master.heic",
      directory: Directory.Documents,
    });
    expect(Filesystem.deleteFile).toHaveBeenCalledWith({
      path: "photos/cap_99-live.mov",
      directory: Directory.Documents,
    });
    expect(Filesystem.deleteFile).toHaveBeenCalledWith({
      path: "photos/cap_99-mask.jpg",
      directory: Directory.Documents,
    });
  });

  it("saveImageToGallery propagates saved: false from native saveImageToLibrary", async () => {
    mockIsNativeIos.mockReturnValue(true);
    mockSaveImageToLibrary.mockResolvedValueOnce({ saved: false, format: "heic" });
    const res = await saveImageToGallery("data:image/jpeg;base64,/9j/4AAQ", "test.jpg", {
      format: "heic",
    });
    expect(res.saved).toBe(false);
  });

  it("clampFunnelMeta enforces <= 1800 UTF-8 bytes and normalizeEditableHandle rejects invalid handles", () => {
    const bigMeta: Record<string, unknown> = {};
    for (let i = 0; i < 40; i += 1) {
      bigMeta[`key_${i}`] = "x".repeat(120);
    }
    const clamped = clampFunnelMeta(bigMeta);
    const bytes = new TextEncoder().encode(JSON.stringify(clamped)).length;
    expect(bytes).toBeLessThanOrEqual(1800);
    expect(clamped._truncated).toBe(true);

    expect(normalizeEditableHandle("   @@@ ")).toBeNull();
    expect(normalizeEditableHandle("a")).toBeNull();
    expect(normalizeEditableHandle("@Studio.Film_01")).toBe("studio.film_01");
  });
});
