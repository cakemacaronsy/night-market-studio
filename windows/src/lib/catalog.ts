// Port of Sources/Models/ModelCatalog.swift — the full model catalog with
// family → variant endpoint routing.

import {
  AppleTokenCatalogModel,
  MediaKind,
  ModelFamily,
  ModelSpec,
  ParameterSpec,
} from "./types";
import snapshot from "../../../Sources/AppleTokenModels.json";
import { parseModels } from "./appleTokenModels";
import type { JSONValue } from "./types";
import { Pricing } from "./pricing";

// MARK: Shared option lists

const grokAspects = [
  "2:1", "20:9", "19.5:9", "16:9", "3:2", "4:3", "1:1",
  "3:4", "2:3", "9:16", "9:19.5", "9:20", "1:2",
];
const seedanceAspects = ["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];
const range = (from: number, to: number): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
const seedanceDurations = ["auto", ...range(4, 15)];
const seedance25Durations = ["auto", ...range(4, 30)];
const appleTokenDurations = range(4, 15);
const minimaxAspects = ["16:9", "21:9", "4:3", "1:1", "3:4", "9:16"];
const minimaxDurations = range(5, 15);
const klingDurations = range(3, 15);

const choice = (
  key: string,
  label: string,
  options: string[],
  defaultValue: string,
  encoding?: "stringToInt" | "seedreamImageSize"
): ParameterSpec => ({
  key,
  label,
  kind: { type: "choice", options, defaultValue },
  ...(encoding ? { encoding } : {}),
});

const toggle = (key: string, label: string, defaultValue: boolean): ParameterSpec => ({
  key,
  label,
  kind: { type: "toggle", defaultValue },
});

const stepper = (
  key: string,
  label: string,
  min: number,
  max: number,
  defaultValue: number
): ParameterSpec => ({
  key,
  label,
  kind: { type: "stepper", min, max, defaultValue },
});

function seedanceParams(resolutions: string[]): ParameterSpec[] {
  return [
    choice("resolution", "Resolution", resolutions, "720p"),
    choice("duration", "Duration", seedanceDurations, "auto"),
    choice("aspect_ratio", "Aspect", seedanceAspects, "auto"),
    toggle("generate_audio", "Audio", true),
  ];
}

function minimaxParams(includeAspect: boolean, aspectDefault = "16:9"): ParameterSpec[] {
  const params = [
    choice("duration", "Duration", minimaxDurations, "5", "stringToInt"),
    choice("resolution", "Resolution", ["768P", "2K", "4K"], "2K"),
  ];
  if (includeAspect) {
    const options =
      aspectDefault === "adaptive" ? ["adaptive", ...minimaxAspects] : minimaxAspects;
    params.push(choice("aspect_ratio", "Aspect", options, aspectDefault));
  }
  return params;
}

function klingParams(includeAspect: boolean): ParameterSpec[] {
  const params = [choice("duration", "Duration", klingDurations, "5")];
  if (includeAspect) {
    params.push(choice("aspect_ratio", "Aspect", ["16:9", "9:16", "1:1"], "16:9"));
  }
  params.push(toggle("generate_audio", "Audio", true));
  return params;
}

function ideogramParams(): ParameterSpec[] {
  return [
    choice("aspect_ratio", "Aspect", ["16:9", "9:16", "4:3", "3:4", "1:1"], "1:1", "seedreamImageSize"),
    choice("rendering_speed", "Quality", ["TURBO", "BALANCED", "QUALITY"], "BALANCED"),
    choice("style", "Style", ["AUTO", "GENERAL", "REALISTIC", "DESIGN"], "AUTO"),
    toggle("expand_prompt", "MagicPrompt", true),
    stepper("num_images", "Images", 1, 4, 1),
  ];
}

function qwenImage3Params(): ParameterSpec[] {
  return [
    choice("aspect_ratio", "Aspect", ["16:9", "9:16", "4:3", "3:4", "1:1"], "1:1", "seedreamImageSize"),
    toggle("enable_prompt_expansion", "Prompt expansion", true),
    choice("output_format", "Format", ["png", "jpeg", "webp"], "png"),
    stepper("num_images", "Images", 1, 4, 1),
  ];
}

// AppleToken exposes one catalog id per callable model. Keep the provider in
// every display label so similarly named FAL and AppleToken models are never
// mistaken for each other in the picker or gallery.
type AppleTokenVideoMode = "both" | "text" | "image";

interface AppleTokenVideoDefinition {
  id: string;
  label: string;
  mode: AppleTokenVideoMode;
  familyID?: string;
  specID?: string;
  durations?: string[];
  resolutions?: string[];
  aspects?: string[];
  audio?: boolean;
  fixedAudio?: boolean;
  price?: number;
}

interface AppleTokenImageDefinition {
  id: string;
  label: string;
  sizes: string[];
  price: number;
  responseFormat?: string;
  maxInputImages?: number;
}

function appleTokenSlug(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function appleTokenVideoParams(definition: AppleTokenVideoDefinition): ParameterSpec[] {
  const durations = definition.durations ?? (
    definition.id.endsWith("2.5") ? range(4, 30) : appleTokenDurations
  );
  const resolutions = definition.resolutions ?? (definition.id === "veo-3.1-generate-001"
    ? ["720p", "1080p"]
    : ["480p", "720p"]);
  const aspects = definition.aspects ?? ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"];
  return [
    choice("seconds", "Duration", durations, durations.includes("5") ? "5" : durations[0], "stringToInt"),
    choice("resolution", "Resolution", resolutions, resolutions.includes("720p") ? "720p" : resolutions[0]),
    choice("aspect_ratio", "Aspect", aspects, aspects.includes("16:9") ? "16:9" : aspects[0]),
    ...(definition.audio && definition.fixedAudio === undefined ? [toggle("generate_audio", "Audio", true)] : []),
  ];
}

function appleTokenVideoEntries(definition: AppleTokenVideoDefinition): {
  specs: ModelSpec[];
  family: ModelFamily;
} {
  const slug = appleTokenSlug(definition.id);
  const familyID = definition.familyID ?? `fam-appletoken-video-${slug}`;
  const baseID = definition.specID ?? `appletoken-video-${slug}`;
  const displayName = `AppleToken · ${definition.label}`;
  const makeSpec = (id: string, withImage: boolean): ModelSpec => ({
    id,
    displayName: withImage ? `${displayName} · Image to Video` : displayName,
    kind: "video",
    endpoint: `appletoken:video:${definition.id}`,
    queued: true,
    refImages: withImage ? { type: "startEnd" } : { type: "none" },
    ...(withImage ? { refPayloadKey: "image_url" } : {}),
    fixedPayload: definition.fixedAudio === undefined ? {} : { generate_audio: definition.fixedAudio },
    parameters: appleTokenVideoParams(definition),
    pricing: { type: "flat", cost: definition.price ?? 0 },
  });

  if (definition.mode === "image") {
    const spec = makeSpec(baseID, true);
    return {
      specs: [spec],
      family: {
        id: familyID,
        displayName,
        kind: "video",
        baseSpecID: spec.id,
        startEndSpecID: spec.id,
      },
    };
  }

  const base = makeSpec(baseID, false);
  if (definition.mode === "text") {
    return {
      specs: [base],
      family: { id: familyID, displayName, kind: "video", baseSpecID: base.id },
    };
  }

  const image = makeSpec(`${baseID}-i2v`, true);
  return {
    specs: [base, image],
    family: {
      id: familyID,
      displayName,
      kind: "video",
      baseSpecID: base.id,
      startEndSpecID: image.id,
    },
  };
}

function appleTokenImageEntries(definition: AppleTokenImageDefinition): {
  specs: ModelSpec[];
  family: ModelFamily;
} {
  const slug = appleTokenSlug(definition.id);
  const baseID = `appletoken-image-${slug}`;
  const editID = `${baseID}-edit`;
  const displayName = `AppleToken · ${definition.label}`;
  const defaultSize = definition.sizes.includes("2K") ? "2K" : definition.sizes[0];
  const parameters = defaultSize ? [choice("size", "Resolution", definition.sizes, defaultSize)] : [];
  const common = {
    kind: "image" as const,
    endpoint: `appletoken:image:${definition.id}`,
    queued: false,
    fixedPayload: { response_format: definition.responseFormat ?? "b64_json" },
    parameters,
    pricing: { type: "perImage" as const, byResolution: {}, base: definition.price },
  };
  return {
    specs: [
      { ...common, id: baseID, displayName, refImages: { type: "none" } },
      {
        ...common,
        id: editID,
        displayName: `${displayName} · Edit`,
        refImages: { type: "multiple", max: definition.maxInputImages ?? 10 },
        refPayloadKey: "image",
      },
    ],
    family: {
      id: `fam-appletoken-image-${slug}`,
      displayName,
      kind: "image",
      baseSpecID: baseID,
      ...(definition.maxInputImages ? { multipleSpecID: editID } : {}),
    },
  };
}

function liveVideoDefinition(model: AppleTokenCatalogModel): AppleTokenVideoDefinition {
  const allowedSeconds = model.constraints.allowedSeconds?.map(String);
  const minSeconds = model.constraints.minSeconds;
  const maxSeconds = model.constraints.maxSeconds;
  const boundedSeconds =
    minSeconds !== undefined &&
    maxSeconds !== undefined &&
    Number.isInteger(minSeconds) &&
    Number.isInteger(maxSeconds) &&
    minSeconds > 0 &&
    maxSeconds >= minSeconds &&
    maxSeconds - minSeconds <= 60
      ? range(minSeconds, maxSeconds)
      : undefined;
  const lowerID = model.ref.toLowerCase();
  const mode: AppleTokenVideoMode = (
    lowerID.endsWith("-i2v") ? "image" : lowerID.endsWith("-t2v") ? "text" : "both"
  );
  return {
    id: model.id,
    label: humanizeAppleTokenLabel(model.label) + " · " + model.ref.split("/")[0],
    mode,
    durations: allowedSeconds ?? boundedSeconds,
    resolutions: model.constraints.resolutions,
    aspects: model.constraints.aspectRatios,
    audio: model.constraints.audio,
    fixedAudio: /happyhorse-1\.1|tencent-vod\/(nsfw-)?minimax-h3$/.test(lowerID) ? true : undefined,
    price: model.pricing.from,
  };
}

function liveImageDefinition(model: AppleTokenCatalogModel): AppleTokenImageDefinition {
  return {
    id: model.id,
    label: humanizeAppleTokenLabel(model.label) + " · " + model.ref.split("/")[0],
    sizes: model.constraints.sizes ?? [],
    price: model.pricing.from ?? 0,
    responseFormat: model.constraints.responseFormats?.includes("b64_json") ? "b64_json" : "url",
    maxInputImages: model.constraints.maxInputImages ?? 0,
  };
}

function humanizeAppleTokenLabel(label: string): string {
  return label
    .split("/")
    .map((part) => part.replace(/[-_]+/g, " ").trim())
    .filter(Boolean)
    .join(" · ");
}

function buildLiveAppleTokenCatalog(models: AppleTokenCatalogModel[]): {
  specs: ModelSpec[];
  families: ModelFamily[];
  imageCount: number;
  videoCount: number;
} {
  const isNSFW = (model: AppleTokenCatalogModel) => /nsfw|免審|免审/i.test(model.ref + " " + model.label);
  const imageModels = models.filter((model) => model.modality === "image");
  const videoModels = models.filter((model) => model.modality === "video");
  const imageEntries = imageModels.map((model) => {
    const entry = appleTokenImageEntries(liveImageDefinition(model));
    entry.family.isNSFW = isNSFW(model);
    return entry;
  });
  const videoEntries = videoModels.map((model) => {
    const entry = appleTokenVideoEntries(liveVideoDefinition(model));
    entry.family.isNSFW = isNSFW(model);
    return entry;
  });
  return {
    specs: [
      ...imageEntries.flatMap((entry) => entry.specs),
      ...videoEntries.flatMap((entry) => entry.specs),
    ],
    families: [
      ...imageEntries.map((entry) => entry.family),
      ...videoEntries.map((entry) => entry.family),
    ],
    imageCount: imageModels.length,
    videoCount: videoModels.length,
  };
}

// MARK: Catalog

const bundledModels = parseModels(snapshot as unknown as JSONValue[]);
const bundledCatalog = buildLiveAppleTokenCatalog(bundledModels);
const discoveryKey = "appleTokenModelDiscovery.v1";
let discovery: Record<string, number> = {};
try { discovery = JSON.parse(localStorage.getItem(discoveryKey) ?? "{}") ?? {}; } catch { /* storage unavailable */ }

function rememberModels(models: ModelFamily[], time: number) {
  let changed = false;
  for (const model of models) {
    if (Number.isFinite(discovery[model.id])) continue;
    discovery[model.id] = time;
    changed = true;
  }
  if (changed) {
    try { localStorage.setItem(discoveryKey, JSON.stringify(discovery)); } catch { /* keep session order */ }
  }
}
rememberModels(bundledCatalog.families, 0);

const modelNames = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function newestModelFirst(a: ModelFamily, b: ModelFamily): number {
  if (Boolean(a.isNSFW) !== Boolean(b.isNSFW)) return a.isNSFW ? 1 : -1;
  const age = (discovery[b.id] ?? 0) - (discovery[a.id] ?? 0);
  if (age) return age;
  const label = (model: ModelFamily) => model.displayName.replace(/^AppleToken · /i, "").split(" · ")[0].replace(/^(?:nsfw[- ]+)?(?:(?:dola|bytedance)[- ]+)?/i, "");
  const left = label(a), right = label(b);
  const brand = (name: string) => name.match(/^\p{L}+/u)?.[0] ?? "";
  const familyOrder = modelNames.compare(brand(left), brand(right));
  if (familyOrder) return familyOrder;
  const version = (name: string) => name.match(/\d+(?:\.\d+)*/)?.[0].split(".").map(Number) ?? [];
  const x = version(left), y = version(right);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (y[i] ?? -1) - (x[i] ?? -1);
    if (diff) return diff;
  }
  return modelNames.compare(b.displayName, a.displayName) || a.id.localeCompare(b.id);
}

let accountFamilies: Set<string> | null = null;

export function availableForKey(id: string): boolean {
  return id.startsWith("fam-appletoken-") && (accountFamilies === null || accountFamilies.has(id));
}

export const allSpecs: ModelSpec[] = [
  ...bundledCatalog.specs,
  // ---- Images (sync fal.run) ----
  {
    id: "grok",
    displayName: "Grok Imagine v2",
    kind: "image",
    endpoint: "xai/grok-imagine-image/v2.0/text-to-image",
    queued: false,
    refImages: { type: "none" },
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("aspect_ratio", "Aspect", grokAspects, "16:9"),
      choice("resolution", "Resolution", ["1k", "2k"], "2k"),
      choice("quality", "Quality", ["low", "medium"], "medium"),
      stepper("num_images", "Images", 1, 4, 1),
    ],
    pricing: Pricing.grok,
  },
  {
    id: "grok-edit",
    displayName: "Grok Imagine v2 Edit",
    kind: "image",
    endpoint: "xai/grok-imagine-image/v2.0/edit",
    queued: false,
    refImages: { type: "multiple", max: 4 },
    refPayloadKey: "image_urls",
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("resolution", "Resolution", ["1k", "2k"], "2k"),
      choice("quality", "Quality", ["low", "medium"], "medium"),
      stepper("num_images", "Images", 1, 4, 1),
    ],
    pricing: Pricing.grok,
  },
  {
    id: "seedream",
    displayName: "Seedream 5.0 Pro",
    kind: "image",
    endpoint: "bytedance/seedream/v5/pro/text-to-image",
    queued: false,
    refImages: { type: "none" },
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("aspect_ratio", "Aspect", ["16:9", "9:16", "4:3", "3:4", "1:1"], "16:9", "seedreamImageSize"),
      stepper("num_images", "Images", 1, 6, 1),
    ],
    pricing: Pricing.seedream,
  },
  {
    id: "seedream-edit",
    displayName: "Seedream 5.0 Pro Edit",
    kind: "image",
    endpoint: "bytedance/seedream/v5/pro/edit",
    queued: false,
    refImages: { type: "multiple", max: 10 },
    refPayloadKey: "image_urls",
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("aspect_ratio", "Aspect", ["16:9", "9:16", "4:3", "3:4", "1:1"], "16:9", "seedreamImageSize"),
      stepper("num_images", "Images", 1, 6, 1),
    ],
    pricing: Pricing.seedream,
  },
  {
    id: "gpt-image",
    displayName: "GPT Image 2 (OpenAI)",
    kind: "image",
    endpoint: "openai/gpt-image-2",
    queued: false,
    refImages: { type: "none" },
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("aspect_ratio", "Aspect", ["auto", "16:9", "9:16", "4:3", "3:4", "1:1"], "auto", "seedreamImageSize"),
      choice("quality", "Quality", ["auto", "low", "medium", "high"], "high"),
      stepper("num_images", "Images", 1, 4, 1),
    ],
    pricing: Pricing.gptImage,
  },
  {
    id: "gpt-image-edit",
    displayName: "GPT Image 2 Edit (OpenAI)",
    kind: "image",
    endpoint: "openai/gpt-image-2/edit",
    queued: false,
    refImages: { type: "multiple", max: 16 },
    refPayloadKey: "image_urls",
    fixedPayload: { output_format: "png" },
    parameters: [
      choice("aspect_ratio", "Aspect", ["auto", "16:9", "9:16", "4:3", "3:4", "1:1"], "auto", "seedreamImageSize"),
      choice("quality", "Quality", ["auto", "low", "medium", "high"], "high"),
      stepper("num_images", "Images", 1, 4, 1),
    ],
    pricing: Pricing.gptImage,
  },
  {
    id: "ideogram",
    displayName: "Ideogram V3",
    kind: "image",
    endpoint: "fal-ai/ideogram/v3",
    queued: true,
    refImages: { type: "none" },
    parameters: ideogramParams(),
    pricing: Pricing.ideogram,
  },
  {
    id: "ideogram-remix",
    displayName: "Ideogram V3 · Remix",
    kind: "image",
    endpoint: "fal-ai/ideogram/v3/remix",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    parameters: ideogramParams(),
    pricing: Pricing.ideogram,
  },
  {
    id: "ideogram-style",
    displayName: "Ideogram V3 · Style References",
    kind: "image",
    endpoint: "fal-ai/ideogram/v3",
    queued: true,
    refImages: { type: "multiple", max: 4 },
    refPayloadKey: "image_urls",
    parameters: ideogramParams(),
    pricing: Pricing.ideogram,
  },
  {
    id: "qwen-image-3",
    displayName: "Qwen Image 3",
    kind: "image",
    endpoint: "alibaba/qwen-image-3/text-to-image",
    queued: true,
    refImages: { type: "none" },
    parameters: qwenImage3Params(),
    pricing: Pricing.qwenImage3,
  },
  {
    id: "qwen-image-3-edit",
    displayName: "Qwen Image 3 · Edit",
    kind: "image",
    endpoint: "alibaba/qwen-image-3/edit",
    queued: true,
    refImages: { type: "multiple", max: 3 },
    refPayloadKey: "image_urls",
    parameters: qwenImage3Params(),
    pricing: Pricing.qwenImage3,
  },

  // ---- Video: Seedance 2.5 (queue, up to 30 s) ----
  {
    id: "seedance-25",
    displayName: "Seedance 2.5",
    kind: "video",
    endpoint: "bytedance/seedance-2.5/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", seedance25Durations, "auto"),
      choice("aspect_ratio", "Aspect", seedanceAspects, "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.seedance25,
  },
  {
    id: "seedance-25-i2v",
    displayName: "Seedance 2.5 · Image to Video",
    kind: "video",
    endpoint: "bytedance/seedance-2.5/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", seedance25Durations, "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.seedance25,
  },

  // ---- Video: Seedance 2.0 (queue) ----
  {
    id: "seedance",
    displayName: "Seedance 2.0",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: seedanceParams(["480p", "720p"]),
    pricing: Pricing.seedance,
  },
  {
    id: "seedance-i2v",
    displayName: "Seedance 2.0 · Image to Video",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", seedanceDurations, "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.seedance,
  },
  {
    id: "seedance-ref",
    displayName: "Seedance 2.0 · Reference to Video",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/reference-to-video",
    queued: true,
    refImages: { type: "multiple", max: 9 },
    refPayloadKey: "image_urls",
    parameters: seedanceParams(["480p", "720p", "1080p", "4k"]),
    pricing: Pricing.seedance,
  },
  {
    id: "seedance-fast",
    displayName: "Seedance 2.0 Fast",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/fast/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: seedanceParams(["480p", "720p"]),
    pricing: Pricing.seedanceFast,
  },
  {
    id: "seedance-fast-i2v",
    displayName: "Seedance 2.0 Fast · Image to Video",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/fast/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", seedanceDurations, "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.seedanceFast,
  },
  {
    id: "seedance-fast-ref",
    displayName: "Seedance 2.0 Fast · Reference to Video",
    kind: "video",
    endpoint: "bytedance/seedance-2.0/fast/reference-to-video",
    queued: true,
    refImages: { type: "multiple", max: 9 },
    refPayloadKey: "image_urls",
    parameters: seedanceParams(["480p", "720p", "1080p", "4k"]),
    pricing: Pricing.seedanceFast,
  },

  // ---- Video: MiniMax H3 (queue) ----
  {
    id: "minimax",
    displayName: "MiniMax H3",
    kind: "video",
    endpoint: "minimax/h3/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: minimaxParams(true),
    pricing: Pricing.minimax,
  },
  {
    id: "minimax-i2v",
    displayName: "MiniMax H3 · Image to Video",
    kind: "video",
    endpoint: "minimax/h3/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: minimaxParams(false),
    pricing: Pricing.minimax,
  },
  {
    id: "minimax-ref",
    displayName: "MiniMax H3 · Reference to Video",
    kind: "video",
    endpoint: "minimax/h3/reference-to-video",
    queued: true,
    refImages: { type: "multiple", max: 9 },
    refPayloadKey: "reference_image_urls",
    parameters: minimaxParams(true, "adaptive"),
    pricing: Pricing.minimax,
  },

  // ---- Video: Kling v3 Pro (queue) ----
  {
    id: "kling",
    displayName: "Kling v3 Pro",
    kind: "video",
    endpoint: "fal-ai/kling-video/v3/pro/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: klingParams(true),
    pricing: Pricing.kling,
  },
  {
    id: "kling-i2v",
    displayName: "Kling v3 Pro · Image to Video",
    kind: "video",
    endpoint: "fal-ai/kling-video/v3/pro/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "start_image_url",
    endImagePayloadKey: "end_image_url",
    parameters: klingParams(false),
    pricing: Pricing.kling,
  },

  // ---- Video: Grok Imagine Video 1.5 (queue) ----
  {
    id: "grok-video",
    displayName: "Grok Imagine Video",
    kind: "video",
    endpoint: "xai/grok-imagine-video/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", range(6, 15), "6", "stringToInt"),
      choice("aspect_ratio", "Aspect", ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3"], "16:9"),
    ],
    pricing: Pricing.grokVideo,
  },
  {
    id: "grok-video-i2v",
    displayName: "Grok Imagine Video · Image to Video",
    kind: "video",
    endpoint: "xai/grok-imagine-video/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    parameters: [
      choice("resolution", "Resolution", ["480p", "720p"], "720p"),
      choice("duration", "Duration", range(6, 15), "6", "stringToInt"),
    ],
    pricing: Pricing.grokVideo,
  },

  // ---- Video: Wan 2.7 (queue) ----
  {
    id: "wan",
    displayName: "Wan 2.7",
    kind: "video",
    endpoint: "fal-ai/wan/v2.7/text-to-video",
    queued: true,
    refImages: { type: "none" },
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p"], "1080p"),
      choice("duration", "Duration", range(2, 15), "5", "stringToInt"),
      choice("aspect_ratio", "Aspect", ["16:9", "9:16", "1:1", "4:3", "3:4"], "16:9"),
    ],
    pricing: Pricing.wan,
  },
  {
    id: "wan-i2v",
    displayName: "Wan 2.7 · Image to Video",
    kind: "video",
    endpoint: "fal-ai/wan/v2.7/image-to-video",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p"], "1080p"),
      choice("duration", "Duration", range(2, 15), "5", "stringToInt"),
    ],
    pricing: Pricing.wan,
  },

  // ---- Video: LTX-2.5 (Lightricks, queue) ----
  {
    id: "ltx-pro",
    displayName: "LTX-2.5 Pro",
    kind: "video",
    endpoint: "lightricks/ltx-2.5/text-to-video/pro",
    queued: true,
    refImages: { type: "none" },
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p"], "720p"),
      choice("duration", "Duration", ["auto", "6", "8", "10"], "auto"),
      choice("aspect_ratio", "Aspect", ["16:9", "9:16"], "16:9"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.ltxPro,
  },
  {
    id: "ltx-pro-i2v",
    displayName: "LTX-2.5 Pro · Image to Video",
    kind: "video",
    endpoint: "lightricks/ltx-2.5/image-to-video/pro",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p"], "720p"),
      choice("duration", "Duration", ["auto", "6", "8", "10"], "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.ltxPro,
  },
  {
    id: "ltx-fast",
    displayName: "LTX-2.5 Fast",
    kind: "video",
    endpoint: "lightricks/ltx-2.5/text-to-video/fast",
    queued: true,
    refImages: { type: "none" },
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p", "1440p", "4k"], "720p"),
      choice("duration", "Duration", ["auto", "6", "8", "10", "12", "14", "16", "18", "20"], "auto"),
      choice("aspect_ratio", "Aspect", ["16:9", "9:16"], "16:9"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.ltxFast,
  },
  {
    id: "ltx-fast-i2v",
    displayName: "LTX-2.5 Fast · Image to Video",
    kind: "video",
    endpoint: "lightricks/ltx-2.5/image-to-video/fast",
    queued: true,
    refImages: { type: "startEnd" },
    refPayloadKey: "image_url",
    endImagePayloadKey: "end_image_url",
    parameters: [
      choice("resolution", "Resolution", ["720p", "1080p", "1440p", "4k"], "720p"),
      choice("duration", "Duration", ["auto", "6", "8", "10", "12", "14", "16", "18", "20"], "auto"),
      toggle("generate_audio", "Audio", true),
    ],
    pricing: Pricing.ltxFast,
  },
];

export function modelsFor(kind: MediaKind): ModelSpec[] {
  return allSpecs.filter((s) => s.kind === kind);
}

export function specFor(id: string): ModelSpec | undefined {
  return allSpecs.find((s) => s.id === id);
}

export function defaultModelID(kind: MediaKind): string {
  return kind === "image" ? "grok" : "seedance";
}

// MARK: Families — one picker entry per model; the endpoint variant
// (text-to-x / image-to-video / edit / reference) resolves automatically
// from the reference images the user provides.

export const families: ModelFamily[] = [...bundledCatalog.families];

let appleTokenSpecCount = bundledCatalog.specs.length;
let appleTokenFamilyCount = bundledCatalog.families.length;

/** Replace only the AppleToken slice of the catalog with the models enabled
 * for the current account. FAL entries and the offline fallback stay intact. */
export function replaceAppleTokenCatalog(models: AppleTokenCatalogModel[] | null): {
  imageCount: number;
  videoCount: number;
} {
  const active = buildLiveAppleTokenCatalog(models ?? bundledModels);
  if (models !== null) rememberModels(active.families, Date.now());
  accountFamilies = models === null ? null : new Set(active.families.map(f => f.id));
  const live = active;
  allSpecs.splice(0, appleTokenSpecCount, ...live.specs);
  families.splice(0, appleTokenFamilyCount, ...live.families);
  appleTokenSpecCount = live.specs.length;
  appleTokenFamilyCount = live.families.length;
  return { imageCount: active.imageCount, videoCount: active.videoCount };
}

export function familyFor(id: string): ModelFamily | undefined {
  return families.find((f) => f.id === id);
}

/** Map a concrete spec id (e.g. "seedance-i2v" from an old gallery item)
 *  back to its family for the picker. */
export function familyIDForSpecID(specID: string): string | undefined {
  return families.find(
    (f) => f.baseSpecID === specID || f.singleSpecID === specID || f.startEndSpecID === specID || f.multipleSpecID === specID
  )?.id;
}

export function defaultFamilyID(kind: MediaKind): string {
  return families.find(f => f.kind === kind && f.id.startsWith("fam-appletoken-") && availableForKey(f.id))?.id
    ?? "";
}
