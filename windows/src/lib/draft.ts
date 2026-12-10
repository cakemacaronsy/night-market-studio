// Port of Sources/Views/ControlPanel/GenerationDraft.swift — the in-progress
// state of the control panel, including the family → endpoint-variant
// resolution driven by the provided reference images.

import { create } from "zustand";
import {
  GalleryItem,
  JSONValue,
  MediaKind,
  ModelSpec,
  ParameterSpec,
  paramDefaultValue,
} from "./types";
import {
  defaultFamilyID,
  familyFor,
  familyIDForSpecID,
  specFor,
} from "./catalog";
import { estimateCost } from "./pricing";
import { EncodedImage, encodeForUpload, bytesToBlob } from "./imageEncoding";
import { readEndRefBytes, readMediaBytes, readRefBytes } from "./library";
import { tr } from "./lang";
import type { AppleTokenAssetRecord } from "./appleTokenClient";

/** A reference image the user dropped in, already encoded for upload. */
export type AppleTokenAssetState =
  | { state: "local" }
  | { state: "uploading" }
  | { state: "active"; id: string; reference: string }
  | { state: "failed"; message: string };

export type SwapImageSlot = "target" | "source";

export function portraitSwapKind(endpoint: string): "face" | "head" | null {
  if (endpoint === "appletoken:image:mdl_ybzhs8drt6") return "face";
  if (endpoint === "appletoken:image:mdl_edec8tnk2e") return "head";
  return null;
}

export function swapImage(refs: RefImage[], slot: SwapImageSlot): RefImage | undefined {
  const positional = refs[slot === "target" ? 0 : 1];
  return refs.find(ref => ref.swapSlot === slot) ?? (positional?.swapSlot ? undefined : positional);
}

export interface RefImage {
  swapSlot?: SwapImageSlot;
  id: string;
  encoded: EncodedImage;
  previewURL: string; // object URL for display
  annotated: boolean; // true after Mark up (red edit markings baked in)
  appleTokenAsset: AppleTokenAssetState;
}

/** What the supplied images should do in a video request. Keeping this
 * explicit prevents a single identity/style image from silently becoming
 * frame one. */
export type ReferencePurpose = "start" | "subject" | "style";

export function makeRefImage(encoded: EncodedImage, annotated = false): RefImage {
  return {
    id: crypto.randomUUID(),
    encoded,
    previewURL: URL.createObjectURL(bytesToBlob(encoded.bytes, encoded.mime)),
    annotated,
    appleTokenAsset: { state: "local" },
  };
}

interface DraftState {
  mode: MediaKind;
  /** A family id ("fam-seedance"). */
  modelID: string;
  prompt: string;
  movement: string;
  paramValues: Record<string, JSONValue>;
  refImages: RefImage[];
  endImage: RefImage | null;
  referencePurpose: ReferencePurpose;
  referenceMode: "local" | "appletoken";
  appleTokenAssets: AppleTokenAssetRecord[];

  // Improve Prompt state
  jsonMode: boolean;
  isImproving: boolean;
  promptBackup: string | null; // enables revert after Improve
  improveError: string | null;

  setPrompt: (prompt: string) => void;
  setMovement: (movement: string) => void;
  setJsonMode: (on: boolean) => void;
  setValue: (key: string, value: JSONValue) => void;
  selectMode: (mode: MediaKind) => void;
  selectModel: (id: string) => void;
  setSwapImage: (slot: SwapImageSlot, file: Blob | null) => Promise<boolean>;
  addRefImages: (files: Blob[]) => Promise<void>;
  removeRefImage: (id: string) => void;
  setAppleTokenAssetState: (id: string, asset: AppleTokenAssetState) => void;
  setReferencePurpose: (purpose: ReferencePurpose) => void;
  setReferenceMode: (mode: "local" | "appletoken") => void;
  attachAppleTokenAsset: (asset: AppleTokenAssetRecord) => void;
  renameAppleTokenAsset: (id: string, name: string) => void;
  removeAppleTokenAsset: (id: string) => void;
  syncAppleTokenAssets: (assets: AppleTokenAssetRecord[]) => void;
  setEndImage: (file: Blob | null) => Promise<void>;
  applyAnnotation: (encoded: EncodedImage, refID: string) => void;
  applyImproved: (improved: string) => void;
  revertImproved: () => void;
  setImproving: (on: boolean, error?: string | null) => void;
  makeVideoFrom: (item: GalleryItem) => Promise<void>;
  useAsReference: (item: GalleryItem) => Promise<void>;
  loadItem: (item: GalleryItem) => Promise<void>;
}

function releaseRef(ref: RefImage | null): void {
  if (ref) URL.revokeObjectURL(ref.previewURL);
}

function appleTokenAssetNameKey(name: string): string {
  return name
    .toLocaleLowerCase()
    .replace(/\.(png|jpe?g|webp|gif)$/i, "")
    .trim();
}

export const useDraft = create<DraftState>((set, get) => ({
  mode: "image",
  modelID: defaultFamilyID("image"),
  prompt: "",
  movement: "",
  paramValues: {},
  refImages: [],
  endImage: null,
  referencePurpose: "subject",
  referenceMode: "local",
  appleTokenAssets: [],
  jsonMode: false,
  isImproving: false,
  promptBackup: null,
  improveError: null,

  setPrompt: (prompt) => set({ prompt }),
  setMovement: (movement) => set({ movement }),
  setJsonMode: (jsonMode) => set({ jsonMode }),
  setValue: (key, value) =>
    set((state) => ({ paramValues: { ...state.paramValues, [key]: value } })),

  selectMode: (mode) => {
    if (mode === get().mode) return;
    set({
      mode,
      ...(mode === "image"
        ? {
            referencePurpose: "subject" as const,
            referenceMode: "local" as const,
            appleTokenAssets: [],
          }
        : {}),
    });
    get().selectModel(defaultFamilyID(mode));
  },

  selectModel: (id) => {
    // Normalize: family id stays; a concrete spec id (old gallery items)
    // maps back to its family.
    let modelID: string;
    if (id === "" || familyFor(id)) {
      modelID = id;
    } else {
      const familyID = familyIDForSpecID(id);
      if (!familyID) return;
      modelID = familyID;
    }
    const nextFamily = familyFor(modelID);
    const keepsAppleTokenAssets =
      nextFamily?.kind === "video" &&
      nextFamily.displayName.startsWith("AppleToken ·");
    const currentPurpose = get().referencePurpose;
    const nextPurpose = supportsPurposeForFamily(nextFamily, currentPurpose)
      ? currentPurpose
      : supportsPurposeForFamily(nextFamily, "start")
        ? "start"
        : "subject";
    set({
      modelID,
      referencePurpose: nextPurpose,
      ...(!keepsAppleTokenAssets
        ? { referenceMode: "local" as const, appleTokenAssets: [] }
        : {}),
    });

    // Trim reference images to the new model's capability.
    const state = get();
    const max = maxRefImages(state);
    const trimmed = state.refImages.slice(0, Math.max(max, 0));
    state.refImages.slice(Math.max(max, 0)).forEach(releaseRef);
    let endImage = state.endImage;
    if (!supportsEndFrame({ ...state, refImages: trimmed, endImage })) {
      releaseRef(endImage);
      endImage = null;
    }
    set({ refImages: trimmed, endImage });

    // Keep values whose parameter still exists with the same kind of options;
    // reset the rest to the new model's defaults.
    const newSpec = draftSpec(get());
    const migrated: Record<string, JSONValue> = {};
    for (const param of newSpec.parameters) {
      const old = get().paramValues[param.key];
      migrated[param.key] =
        old !== undefined && isValidValue(old, param) ? old : paramDefaultValue(param);
    }
    set({ paramValues: migrated });
  },

  setSwapImage: async (slot, file) => {
    const modelID = get().modelID;
    if (!portraitSwapKind(draftSpec(get()).endpoint)) return false;
    const encoded = file ? await encodeForUpload(file).catch(() => undefined) : undefined;
    if (get().modelID !== modelID || (file && !encoded)) return false;
    const state = get();
    const target = swapImage(state.refImages, "target");
    const source = swapImage(state.refImages, "source");
    const replacement = encoded ? makeRefImage(encoded) : undefined;
    releaseRef((slot === "target" ? target : source) ?? null);
    const nextTarget = slot === "target" ? replacement : target;
    const nextSource = slot === "source" ? replacement : source;
    const refImages: RefImage[] = [];
    if (nextTarget) refImages.push({ ...nextTarget, swapSlot: "target" });
    if (nextSource) refImages.push({ ...nextSource, swapSlot: "source" });
    set({ refImages, referenceMode: "local", referencePurpose: "start", appleTokenAssets: [], endImage: null });
    return true;
  },

  addRefImages: async (files) => {
    set({ referenceMode: "local" });
    for (const file of files) {
      const state = get();
      if (portraitSwapKind(draftSpec(state).endpoint)) {
        if (!swapImage(state.refImages, "target")) await state.setSwapImage("target", file);
        else if (!swapImage(state.refImages, "source")) await state.setSwapImage("source", file);
        continue;
      }
      if (state.refImages.length >= maxRefImages(state)) break;
      try {
        const encoded = await encodeForUpload(file);
        set((s) => ({ refImages: [...s.refImages, makeRefImage(encoded)] }));
      } catch {
        // unreadable file — skip, matching the macOS behavior
      }
    }
  },

  removeRefImage: (id) =>
    set((state) => {
      const removed = state.refImages.find((r) => r.id === id);
      releaseRef(removed ?? null);
      return { refImages: state.refImages.filter((r) => r.id !== id) };
    }),

  setAppleTokenAssetState: (id, appleTokenAsset) =>
    set((state) => ({
      refImages: state.refImages.map((ref) =>
        ref.id === id ? { ...ref, appleTokenAsset } : ref
      ),
    })),

  setReferencePurpose: (referencePurpose) => {
    const state = get();
    const family = familyFor(state.modelID);
    if (!supportsPurposeForFamily(family, referencePurpose)) return;

    if (referencePurpose === "start") {
      const [first, ...unused] = state.refImages;
      unused.forEach(releaseRef);
      set({
        referencePurpose,
        referenceMode: "local",
        refImages: first ? [first] : [],
      });
      return;
    }

    releaseRef(state.endImage);
    const hasPreparedAssets =
      state.appleTokenAssets.length > 0 ||
      state.refImages.some((ref) => ref.appleTokenAsset.state === "active");
    set({
      referencePurpose,
      endImage: null,
      ...(isAppleTokenVideoFamily(family) && hasPreparedAssets
        ? { referenceMode: "appletoken" as const }
        : {}),
    });
  },

  setReferenceMode: (referenceMode) => set({ referenceMode }),

  attachAppleTokenAsset: (asset) =>
    set((state) => ({
      referencePurpose:
        state.referencePurpose === "style" ? "style" : "subject",
      referenceMode: "appletoken",
      appleTokenAssets: state.appleTokenAssets.some((item) => item.id === asset.id)
        ? state.appleTokenAssets
        : [...state.appleTokenAssets, asset],
    })),

  renameAppleTokenAsset: (id, name) =>
    set((state) => ({
      appleTokenAssets: state.appleTokenAssets.map((asset) =>
        asset.id === id ? { ...asset, name } : asset
      ),
    })),

  removeAppleTokenAsset: (id) =>
    set((state) => {
      const appleTokenAssets = state.appleTokenAssets.filter((asset) => asset.id !== id);
      return {
        appleTokenAssets,
        ...(appleTokenAssets.length === 0
          ? { referenceMode: "local" as const }
          : {}),
      };
    }),

  syncAppleTokenAssets: (assets) =>
    set((state) => {
      const activeAssets = assets.filter((asset) => asset.status === "active");
      const activeByID = new Map(activeAssets.map((asset) => [asset.id, asset]));
      // GET /assets is newest-first. Following the normalized name means an
      // attached "Aswang" automatically advances to a newly uploaded
      // "Aswang.jpg" version after Refresh, while unrelated assets stay put.
      const newestByName = new Map<string, AppleTokenAssetRecord>();
      for (const asset of activeAssets) {
        const key = appleTokenAssetNameKey(asset.name);
        if (!newestByName.has(key)) newestByName.set(key, asset);
      }
      const followed = state.appleTokenAssets
        .map((asset) =>
          newestByName.get(appleTokenAssetNameKey(asset.name)) ?? activeByID.get(asset.id)
        )
        .filter((asset): asset is AppleTokenAssetRecord => asset !== undefined);
      const appleTokenAssets = followed.filter(
        (asset, index) => followed.findIndex((candidate) => candidate.id === asset.id) === index
      );
      return {
        appleTokenAssets,
        ...(state.referenceMode === "appletoken" && appleTokenAssets.length === 0 &&
        !state.refImages.some((ref) => ref.appleTokenAsset.state === "active")
          ? { referenceMode: "local" as const }
          : {}),
      };
    }),

  setEndImage: async (file) => {
    releaseRef(get().endImage);
    if (!file) {
      set({ endImage: null });
      return;
    }
    try {
      const encoded = await encodeForUpload(file);
      set({ endImage: makeRefImage(encoded) });
    } catch {
      // unreadable file — leave unchanged
    }
  },

  applyAnnotation: (encoded, refID) => {
    const state = get();
    const index = state.refImages.findIndex((r) => r.id === refID);
    if (index >= 0) {
      releaseRef(state.refImages[index]);
      const refImages = [...state.refImages];
      refImages[index] = makeRefImage(encoded, true);
      set({ refImages });
      set({ referenceMode: "local" });
    } else if (state.endImage?.id === refID) {
      releaseRef(state.endImage);
      set({ endImage: makeRefImage(encoded, true) });
    }
  },

  applyImproved: (improved) =>
    set((state) => ({ promptBackup: state.prompt, prompt: improved })),

  revertImproved: () =>
    set((state) =>
      state.promptBackup !== null
        ? { prompt: state.promptBackup, promptBackup: null }
        : {}
    ),

  setImproving: (isImproving, improveError = null) =>
    set({ isImproving, improveError }),

  /** One-click image→video (OpenArt-style): jump to the default video family
   *  with this image as the start frame. */
  makeVideoFrom: async (item) => {
    const bytes = await readMediaBytes(item);
    if (!bytes) return;
    get().refImages.forEach(releaseRef);
    releaseRef(get().endImage);
    set({
      mode: "video",
      refImages: [],
      endImage: null,
      referencePurpose: "start",
      referenceMode: "local",
      appleTokenAssets: [],
    });
    get().selectModel(defaultFamilyID("video"));
    await get().addRefImages([bytesToBlob(bytes)]);
  },

  /** Load a finished work's image as a reference. If the current model takes
   *  no images at all, switch to the default video family (i2v). */
  useAsReference: async (item) => {
    const bytes = await readMediaBytes(item);
    if (!bytes) return;
    let state = get();
    if (maxRefImages(state) === 0) {
      set({ mode: "video" });
      state.selectModel(defaultFamilyID("video"));
    }
    state = get();
    const family = familyFor(state.modelID);
    const purpose = supportsPurposeForFamily(family, "subject")
      ? "subject"
      : "start";
    get().setReferencePurpose(purpose);
    state = get();
    if (maxRefImages(state) === 1) {
      state.refImages.forEach(releaseRef);
      set({ refImages: [] });
    }
    set({ referenceMode: "local", appleTokenAssets: [] });
    await get().addRefImages([bytesToBlob(bytes)]);
  },

  /** Restore a gallery item's prompt, model, and settings into the panel. */
  loadItem: async (item) => {
    const state = get();
    state.refImages.forEach(releaseRef);
    releaseRef(state.endImage);
    set({
      mode: item.kind,
      refImages: [],
      endImage: null,
      referencePurpose: "start",
      referenceMode: "local",
      appleTokenAssets: [],
    });
    if (familyIDForSpecID(item.modelID)) {
      get().selectModel(item.modelID);
    } else {
      get().selectModel(defaultFamilyID(item.kind));
    }
    const loadedSpec = specFor(item.modelID);
    if (loadedSpec?.refImages.type === "multiple") {
      get().setReferencePurpose("subject");
    }
    set({
      prompt: item.prompt,
      movement:
        typeof item.parameters.movement_direction === "string"
          ? item.parameters.movement_direction
          : "",
      promptBackup: null,
    });
    const spec = draftSpec(get());
    const paramValues = { ...get().paramValues };
    for (const param of spec.parameters) {
      const value = item.parameters[param.key];
      if (value !== undefined && isValidValue(value, param)) {
        paramValues[param.key] = value;
      }
    }
    set({ paramValues });
    const refs = (await readRefBytes(item)).filter((b): b is Uint8Array => b !== null);
    await get().addRefImages(refs.map((b) => bytesToBlob(b)));
    const endBytes = await readEndRefBytes(item);
    if (endBytes) await get().setEndImage(bytesToBlob(endBytes));
  },
}));

function isValidValue(value: JSONValue, param: ParameterSpec): boolean {
  switch (param.kind.type) {
    case "choice":
      return typeof value === "string" && param.kind.options.includes(value);
    case "toggle":
      return typeof value === "boolean";
    case "stepper":
      return (
        typeof value === "number" &&
        value >= param.kind.min &&
        value <= param.kind.max
      );
  }
}

// MARK: Derived state (used by components via useDraft selectors)

type DraftLike = Pick<
  DraftState,
  | "mode"
  | "modelID"
  | "refImages"
  | "endImage"
  | "referencePurpose"
  | "referenceMode"
  | "appleTokenAssets"
>;

function isAppleTokenVideoFamily(family: ReturnType<typeof familyFor>): boolean {
  return family?.kind === "video" && family.displayName.startsWith("AppleToken ·");
}

function supportsPurposeForFamily(
  family: ReturnType<typeof familyFor>,
  purpose: ReferencePurpose
): boolean {
  if (!family) return false;
  if (family.kind === "image") return purpose === "subject";
  if (purpose === "start") return family.startEndSpecID !== undefined;
  return family.multipleSpecID !== undefined || isAppleTokenVideoFamily(family);
}

export function supportsReferencePurpose(
  state: DraftLike,
  purpose: ReferencePurpose
): boolean {
  return supportsPurposeForFamily(familyFor(state.modelID), purpose);
}

function referenceCount(state: DraftLike): number {
  const family = familyFor(state.modelID);
  const isAppleTokenVideo =
    family?.kind === "video" && family.displayName.startsWith("AppleToken ·");
  if (isAppleTokenVideo && state.referenceMode === "appletoken") {
    const uploadedLocalAssets = state.refImages.filter(
      (ref) => ref.appleTokenAsset.state === "active"
    ).length;
    return state.appleTokenAssets.length + uploadedLocalAssets;
  }
  return state.refImages.length;
}

function resolvedVariantID(state: DraftLike): string {
  const family = familyFor(state.modelID);
  if (!family) return state.modelID;
  const refs = referenceCount(state);
  if (refs === 0 && state.endImage === null) {
    return family.baseSpecID;
  }
  if (family.kind === "image") {
    if (refs === 1 && family.singleSpecID) return family.singleSpecID;
    if (refs > 1 && family.multipleSpecID) return family.multipleSpecID;
  }
  if (state.referencePurpose !== "start" && family.multipleSpecID) {
    return family.multipleSpecID;
  }
  if (state.referencePurpose === "start" && family.startEndSpecID) {
    return family.startEndSpecID;
  }
  // AppleToken character/style references use reusable asset:// inputs. The
  // image-capable spec is still used for quoting, then the client replaces the
  // frame field with input_references.
  if (isAppleTokenVideoFamily(family) && family.startEndSpecID) {
    return family.startEndSpecID;
  }
  return family.multipleSpecID ?? family.baseSpecID;
}

/** The concrete endpoint spec, resolved from the family + the reference
 *  images currently provided: none → text-to-x, one (or an end frame) →
 *  image-to-video, several → edit/reference variant. */
export function draftSpec(state: DraftLike): ModelSpec {
  return specFor(resolvedVariantID(state)) ?? {
    id: "", displayName: "No AppleToken models available", kind: state.mode, endpoint: "", queued: false,
    refImages: {type: "none"}, parameters: [], pricing: {type: "flat", cost: 0}
  };
}

/** Short label showing which endpoint the current inputs resolve to. */
export function variantCaption(state: DraftLike): string | null {
  const family = familyFor(state.modelID);
  if (!family) return null;
  if (state.referenceMode === "appletoken" && referenceCount(state) > 0) {
    return state.referencePurpose === "style"
      ? tr("Role: style / scene reference", "角色：風格／場景參考")
      : tr("Role: character / object reference", "角色：人物／物件參考");
  }
  const variant = resolvedVariantID(state);
  if (variant === family.baseSpecID) {
    const baseSpec = specFor(family.baseSpecID);
    if (baseSpec?.refImages.type === "startEnd") {
      return tr("Mode: image → video (start frame)", "模式:圖生影片(起始畫格)");
    }
    return state.mode === "video"
      ? tr("Mode: text → video", "模式:文生影片")
      : tr("Mode: text → image", "模式:文生圖");
  }
  if (variant === family.singleSpecID) {
    return tr("Mode: image remix", "模式:圖片重混");
  }
  if (variant === family.startEndSpecID) {
    return state.referencePurpose === "start"
      ? tr("Role: start frame", "角色：起始畫格")
      : tr("Mode: references → video", "模式:參考圖生影片");
  }
  return state.mode === "video"
    ? state.referencePurpose === "style"
      ? tr("Role: style / scene reference", "角色：風格／場景參考")
      : tr("Role: character / object reference", "角色：人物／物件參考")
    : tr("Mode: image edit", "模式:圖片編輯");
}

/** Capacity across the family's variants (so the drop zone can offer every
 *  possibility and the variant resolves from what's provided). */
export function maxRefImages(state: DraftLike): number {
  const family = familyFor(state.modelID);
  if (family) {
    if (family.kind === "video" && state.referencePurpose === "start") {
      return family.startEndSpecID ? 1 : 0;
    }
    if (family.kind === "video" && state.referencePurpose !== "start") {
      if (family.multipleSpecID) {
        const multipleSpec = specFor(family.multipleSpecID);
        return multipleSpec?.refImages.type === "multiple"
          ? multipleSpec.refImages.max
          : 0;
      }
      return isAppleTokenVideoFamily(family) ? 9 : 0;
    }
    let capacity = family.singleSpecID || family.startEndSpecID ? 1 : 0;
    if (family.multipleSpecID) {
      const multipleSpec = specFor(family.multipleSpecID);
      if (multipleSpec && multipleSpec.refImages.type === "multiple") {
        capacity = Math.max(capacity, multipleSpec.refImages.max);
      }
    }
    return capacity;
  }
  const spec = draftSpec(state);
  switch (spec.refImages.type) {
    case "none": return 0;
    case "startEnd": return 1;
    case "multiple": return spec.refImages.max;
  }
}

/** End frame is only meaningful while the inputs resolve to the
 *  image-to-video variant (zero or one start image). */
export function supportsEndFrame(state: DraftLike): boolean {
  if (state.referencePurpose !== "start") return false;
  if (state.referenceMode === "appletoken" && referenceCount(state) > 0) return false;
  const family = familyFor(state.modelID);
  if (family) {
    if (!family.startEndSpecID || state.refImages.length > 1) return false;
    return specFor(family.startEndSpecID)?.endImagePayloadKey !== undefined;
  }
  const spec = draftSpec(state);
  return spec.refImages.type === "startEnd" && spec.endImagePayloadKey !== undefined;
}

export function draftEstimatedCost(
  state: DraftLike & Pick<DraftState, "paramValues">
): number {
  return estimateCost(draftSpec(state), state.paramValues);
}

export function hasAnnotatedRefs(state: DraftLike): boolean {
  if (state.referenceMode === "appletoken") return false;
  return (
    state.refImages.some((r) => r.annotated) || state.endImage?.annotated === true
  );
}
