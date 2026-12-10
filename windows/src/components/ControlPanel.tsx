// Port of Sources/Views/ControlPanel/ControlPanelView.swift — mode tabs,
// family picker, reference-image zone, prompt editor with ✨ Improve,
// parameter chips, and the generate bar.

import { useEffect, useMemo, useRef, useState } from "react";
import { MediaKind, ParameterSpec, boolValue, intValue, stringValue } from "../lib/types";
import { openExternalURL } from "../lib/platform";
import { availableForKey, families, newestModelFirst } from "../lib/catalog";
import {
  draftEstimatedCost,
  draftSpec,
  hasAnnotatedRefs,
  maxRefImages,
  portraitSwapKind,
  swapImage,
  type SwapImageSlot,
  useDraft,
} from "../lib/draft";
import { improvePrompt, startGeneration, useGeneration } from "../lib/generation";
import { useSettings } from "../lib/settings";
import { useKeyStore } from "../lib/keyStore";
import { tr, trParam } from "../lib/lang";
import ModelIcon from "./ModelIcon";
import ChipMenu, { AspectGlyph } from "./ChipMenu";
import RefDropZone from "./RefDropZone";
import {
  AppleTokenQuote,
  isAppleTokenSpec,
  isAppleTokenVideoSpec,
  quoteAppleToken,
} from "../lib/appleTokenClient";

interface ControlPanelProps {
  appleTokenCatalog: {
    status: "loading" | "live" | "offline";
    count: number;
    revision: number;
    error: string | null;
  };
  onRefreshAppleToken: () => void;
}

export default function ControlPanel({
  appleTokenCatalog,
  onRefreshAppleToken,
}: ControlPanelProps) {
  useSettings((s) => s.lang);
  const draft = useDraft();
  const spec = draftSpec(draft);
  const catalogLabel = appleTokenCatalog.status === "loading"
    ? tr("AppleToken · syncing…", "AppleToken · 同步中…")
    : appleTokenCatalog.status === "live"
      ? tr(
          `AppleToken · ${appleTokenCatalog.count} live`,
          `AppleToken · ${appleTokenCatalog.count} 個即時模型`
        )
      : tr(`AppleToken · ${appleTokenCatalog.count} bundled`, `AppleToken · 內建 ${appleTokenCatalog.count} 個模型`);

  return (
    <>
      <ModeTabBar />
      <div className="panel-body">
        <div className="card">
          <div className="section-label">
            <span>{tr("Model", "模型")}</span>
            <button
              className={`model-catalog-status ${appleTokenCatalog.status}`}
              onClick={onRefreshAppleToken}
              disabled={appleTokenCatalog.status === "loading"}
              title={appleTokenCatalog.error ?? tr(
                "Refresh models enabled for this AppleToken account",
                "重新整理此 AppleToken 帳號可用的模型"
              )}
              aria-live="polite"
            >
              {catalogLabel}
            </button>
          </div>
          <ModelPicker catalogRevision={appleTokenCatalog.revision} />
          <button className="plain-button" onClick={() => void openExternalURL("https://github.com/cakemacaronsy/night-market-studio/blob/main/MODELS.md")}>
            {tr("Browse all image and video models", "瀏覽所有圖片與影片模型")}
          </button>
        </div>

        {portraitSwapKind(spec.endpoint) ? (
          <PortraitSwapInputs key={spec.endpoint} head={portraitSwapKind(spec.endpoint) === "head"} />
        ) : (
          <>
            {maxRefImages(draft) > 0 && <RefDropZone />}
            <PromptEditor />
          </>
        )}

        <div className="card">
          <div className="section-label">{tr("Settings", "設定")}</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {spec.parameters.map((param) => (
              <ParamChip key={param.key} param={param} />
            ))}
          </div>
        </div>
      </div>
      <GenerateBar />
    </>
  );
}

// MARK: - High-contrast model picker

function PortraitSwapInputs({ head }: { head: boolean }) {
  const draft = useDraft();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const chosenSlot = useRef<SwapImageSlot>("target");

  async function add(slot: SwapImageSlot, file: File) {
    if (loading) return;
    setLoading(true);
    setError(!(await draft.setSwapImage(slot, file)));
    setLoading(false);
  }

  return (
    <div className="card">
      <div className="section-label">{head ? tr("Head Swap", "換頭") : tr("Face Swap", "換臉")}</div>
      <input type="file" accept="image/*" hidden ref={input} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void add(chosenSlot.current, file);
      }} />
      <div className="swap-slots">
        {(["target", "source"] as const).map(slot => {
          const image = swapImage(draft.refImages, slot);
          const title = slot === "target" ? tr("Target image", "目標圖片")
            : head ? tr("Source head", "來源頭像") : tr("Source face", "來源臉孔");
          const description = slot === "target" ? tr("The photo to edit", "要修改的照片")
            : head ? tr("The head to insert", "要換上的頭部") : tr("The face to insert", "要換上的臉");
          return (
            <div className="swap-slot" key={slot}>
              <strong>{title}</strong>
              <small>{description}</small>
              <button className="swap-slot-upload" type="button" disabled={loading}
                aria-label={`${image ? tr("Replace", "更換") : tr("Add", "加入")} ${title}`}
                onClick={() => { chosenSlot.current = slot; input.current?.click(); }}
                onDragOver={event => event.preventDefault()}
                onDrop={event => {
                  event.preventDefault();
                  if (event.dataTransfer.files.length === 1) void add(slot, event.dataTransfer.files[0]);
                }}>
                {image ? <img src={image.previewURL} alt="" /> : tr("Add image", "加入圖片")}
              </button>
              {image && <button className="plain-button" disabled={loading} onClick={() => void draft.setSwapImage(slot, null)}>
                {tr("Remove", "移除")} {title}
              </button>}
            </div>
          );
        })}
      </div>
      {error && <p role="alert">{tr("This image couldn’t be opened.", "無法開啟這張圖片。")}</p>}
    </div>
  );
}

function ModelPicker({ catalogRevision }: { catalogRevision: number }) {
  const draft = useDraft();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const pickerRef = useRef<HTMLDivElement>(null);
  const options = useMemo(
    () => families.filter((family) => family.kind === draft.mode).sort(newestModelFirst),
    [draft.mode, catalogRevision]
  );
  const selected = options.find((family) => family.id === draft.modelID) ?? options[0];
  const searchTerms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = options.filter((family) => {
    const name = family.displayName.toLowerCase();
    return searchTerms.every((term) => name.includes(term));
  });
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!pickerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  useEffect(() => {
    setOpen(false);
    setSearch("");
  }, [draft.mode]);

  const choose = (id: string) => {
    draft.selectModel(id);
    setOpen(false);
    setSearch("");
  };

  const sections = (isNSFW: boolean) => {
    const groups = new Map<string, typeof options>();
    for (const model of filtered) {
      if (Boolean(model.isNSFW) !== isNSFW) continue;
      const name = model.displayName.replace(/^AppleToken · /i, "").split(" · ")[0]
        .toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^nsfw/, "");
      let family = "";
      if (/^(blueberry|happyhorse)/.test(name)) family = "HappyHorse";
      else if (/^(berry|wan(?!d))/.test(name)) family = "Wan";
      const label = [isNSFW ? "NSFW" : "", family].filter(Boolean).join(" · ") || "APPLETOKEN";
      const group = groups.get(label);
      if (group) group.push(model);
      else groups.set(label, [model]);
    }
    return [...groups];
  };

  const renderGroup = (label: string, group: typeof options) => {
    if (group.length === 0) return null;
    return (
      <div className="model-picker-group" key={label}>
        <div className="model-picker-group-label">
          <span>{label}</span>
          <span>{group.length}</span>
        </div>
        {group.map((family) => {
          const isSelected = family.id === draft.modelID;
          return (
            <button
              className={`model-picker-option${isSelected ? " selected" : ""}`}
              key={family.id}
              role="option"
              disabled={!availableForKey(family.id)}
              aria-selected={isSelected}
              onClick={() => choose(family.id)}
            >
              <span className="model-picker-check" aria-hidden="true">
                {isSelected ? "✓" : ""}
              </span>
              <ModelIcon name={family.displayName} />
              <span>{family.displayName}{!availableForKey(family.id) && tr(" · unavailable for this key", " · 此金鑰無法使用")}</span>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="model-picker" ref={pickerRef}>
      <button
        className="model-picker-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {selected && <ModelIcon name={selected.displayName} />}
        <span className="model-picker-trigger-label">{selected?.displayName ?? tr("No AppleToken models available", "沒有可用的 AppleToken 模型")}</span>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div className="model-picker-popover" role="listbox" aria-label={tr("Models", "模型")}>
          <div className="model-picker-search-wrap">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.25" />
              <path d="m10.3 10.3 3 3" />
            </svg>
            <input
              autoFocus
              className="model-picker-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={tr("Search models…", "搜尋模型…")}
            />
          </div>
          <div className="model-picker-options">
            {[...sections(false), ...sections(true)].map(([label, group]) => renderGroup(label, group))}
            {filtered.length === 0 && (
              <div className="model-picker-empty">{tr("No matching models", "找不到符合的模型")}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// MARK: - Mode tabs

function ModeTabBar() {
  const mode = useDraft((s) => s.mode);
  const selectMode = useDraft((s) => s.selectMode);
  const tab = (title: string, icon: string, kind: MediaKind) => (
    <button
      className={`mode-tab${mode === kind ? " selected" : ""}`}
      onClick={() => selectMode(kind)}
    >
      <span>{icon}</span>
      {title}
    </button>
  );
  return (
    <div className="mode-tabs">
      {tab(tr("Image", "圖片"), "🖼", "image")}
      {tab(tr("Video", "影片"), "🎞", "video")}
    </div>
  );
}

// MARK: - Prompt editor with ✨ Improve

function PromptEditor() {
  const draft = useDraft();
  const mockMode = useSettings((s) => s.mockMode);
  const hasKey = useKeyStore((s) => s.hasKey);

  const improve = async () => {
    const original = draft.prompt.trim();
    if (!original) return;
    draft.setImproving(true);
    const spec = draftSpec(useDraft.getState());
    try {
      const improved = await improvePrompt(original, spec, draft.jsonMode);
      useDraft.getState().applyImproved(improved);
      useDraft.getState().setImproving(false);
    } catch (error) {
      useDraft.getState().setImproving(
        false,
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  return (
    <div className="card">
      <div className="section-label">
        <span>{tr("Prompt", "提示詞")}</span>
        <span className="improve-controls">
          <button
            className={`small-button${draft.jsonMode ? " toggled" : ""}`}
            title={tr(
              "Structured mode: use this model's official prompt template",
              "結構化模式:使用此模型官方的提示詞模板"
            )}
            onClick={() => draft.setJsonMode(!draft.jsonMode)}
          >
            {"{ }"}
          </button>
          {draft.promptBackup !== null && (
            <button
              className="small-button"
              title={tr("Revert to your original prompt", "還原原始提示詞")}
              onClick={draft.revertImproved}
            >
              ↩
            </button>
          )}
          {draft.isImproving ? (
            <span className="spinner small" />
          ) : (
            <button
              className="small-button"
              disabled={
                draft.prompt.trim().length === 0 || (!mockMode && !hasKey)
              }
              title={tr(
                "Rewrite the prompt per this model's official prompting guide",
                "依此模型官方提示詞指南優化"
              )}
              onClick={() => void improve()}
            >
              ✨ {tr("Improve", "優化")}
            </button>
          )}
        </span>
      </div>
      <textarea
        className="prompt-editor"
        placeholder={
          draft.mode === "image"
            ? tr("Describe the image you want…", "描述你想生成的圖片…")
            : tr("Describe the video you want…", "描述你想生成的影片…")
        }
        value={draft.prompt}
        onChange={(e) => draft.setPrompt(e.target.value)}
      />
      {draft.improveError && <div className="error-text">{draft.improveError}</div>}
      {draft.mode === "video" && (
        <div className="movement-field">
          <div className="section-label">
            <span>{tr("Movement direction", "動作與鏡頭")}</span>
            <span>{tr("Optional", "選填")}</span>
          </div>
          <textarea
            className="movement-editor"
            placeholder={tr(
              "Example: subtle breathing and blinking, slow camera push-in, keep the face and hands consistent…",
              "例如：自然呼吸與眨眼、鏡頭緩慢推近、保持臉部與手部一致…"
            )}
            value={draft.movement}
            onChange={(event) => draft.setMovement(event.target.value)}
          />
        </div>
      )}
    </div>
  );
}

// MARK: - Parameter chips

function ParamChip({ param }: { param: ParameterSpec }) {
  const draft = useDraft();
  const kind = param.kind;

  if (kind.type === "toggle") {
    const isOn = boolValue(draft.paramValues[param.key]) ?? kind.defaultValue;
    return (
      <button
        className={`chip${isOn ? " on" : ""}`}
        onClick={() => draft.setValue(param.key, !isOn)}
      >
        {trParam(param.label)} {isOn ? tr("on", "開") : tr("off", "關")}
      </button>
    );
  }

  if (kind.type === "choice") {
    const current = stringValue(draft.paramValues[param.key]) ?? kind.defaultValue;
    const hasShape = (value: string) => param.key === "aspect_ratio" ||
      (["size", "image_size"].includes(param.key) && /^[1-9]\d*[x×][1-9]\d*$/i.test(value));
    return (
      <ChipMenu
        icon={hasShape(current) ? <AspectGlyph ratio={current} /> : undefined}
        label={`${trParam(param.label)} · ${current}`}
        options={kind.options}
        isSelected={(o) => o === current}
        onSelect={(o) => draft.setValue(param.key, o)}
        renderOption={
          kind.options.some(hasShape)
            ? (o) => (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  {hasShape(o) && <AspectGlyph ratio={o} />}
                  {o}
                </span>
              )
            : undefined
        }
      />
    );
  }

  const current = intValue(draft.paramValues[param.key]) ?? kind.defaultValue;
  const options = Array.from(
    { length: kind.max - kind.min + 1 },
    (_, i) => String(kind.min + i)
  );
  return (
    <ChipMenu
      label={`${trParam(param.label)} · ${current}`}
      options={options}
      isSelected={(o) => Number(o) === current}
      onSelect={(o) => draft.setValue(param.key, Number(o))}
    />
  );
}

// MARK: - Generate bar

function GenerateBar() {
  useSettings((s) => s.lang);
  const draft = useDraft();
  const mockMode = useSettings((s) => s.mockMode);
  const hasKey = useKeyStore((s) => s.hasKey);
  useGeneration((s) => s.running); // keep cost row fresh while jobs run
  const [starting, setStarting] = useState(false);
  const [pendingQuote, setPendingQuote] = useState<
    (AppleTokenQuote & { fingerprint: string }) | null
  >(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const spec = draftSpec(draft);
  const isAppleToken = isAppleTokenSpec(spec);
  const fingerprint = appleTokenFingerprint(draft);
  const quoteIsStale =
    pendingQuote !== null && pendingQuote.fingerprint !== fingerprint;

  let blockedReason: string | null = null;
  if (!availableForKey(draft.modelID)) {
    blockedReason = tr("Unavailable for this AppleToken key", "此 AppleToken 金鑰無法使用");
  } else if (!isAppleToken && !mockMode && !hasKey) {
    blockedReason = tr("Add your FAL key in Settings ⚙︎", "請在設定 ⚙︎ 加入你的 FAL 金鑰");
  } else if (
    isAppleToken &&
    spec.refImages.type === "startEnd" &&
    draft.refImages.length === 0 &&
    draft.appleTokenAssets.length === 0
  ) {
    blockedReason = tr(
      "This image-to-video model needs a starting image.",
      "此圖片轉影片模型需要一張起始圖片。"
    );
  } else if (
    isAppleToken &&
    draft.referencePurpose !== "start" &&
    draft.refImages.some((ref) => ref.appleTokenAsset.state === "uploading")
  ) {
    blockedReason = tr(
      "Wait for AppleToken to finish preparing the asset.",
      "請等待 AppleToken 完成素材準備。"
    );
  } else if (
    isAppleToken &&
    draft.referencePurpose !== "start" &&
    draft.refImages.some((ref) => ref.appleTokenAsset.state === "failed")
  ) {
    blockedReason = tr(
      "Retry the failed AppleToken asset, or use the image as a start frame.",
      "請重試失敗的 AppleToken 素材，或改用圖片作為起始畫格。"
    );
  } else if (
    isAppleToken &&
    draft.referencePurpose !== "start" &&
    draft.refImages.some((ref) => ref.appleTokenAsset.state === "local")
  ) {
    blockedReason = tr(
      "Prepare each local reference as an AppleToken asset, or attach an existing asset.",
      "請把每張本機參考圖準備成 AppleToken 素材，或附加既有素材。"
    );
  } else if (portraitSwapKind(spec.endpoint)) {
    if (!swapImage(draft.refImages, "target") || !swapImage(draft.refImages, "source")) {
      blockedReason = tr("Add a target image and a source image.", "請加入目標圖片與來源圖片。");
    }
  } else if (draft.prompt.trim().length === 0) {
    blockedReason = tr("Describe what you want to generate.", "先描述你想生成的內容。");
  } else if (draft.endImage !== null && draft.refImages.length === 0) {
    blockedReason = tr(
      "An end frame needs a start frame too.",
      "設定結尾畫格前,請先加入起始畫格。"
    );
  }

  const cost = draftEstimatedCost(draft);

  const generateFAL = async () => {
    if (starting) return;
    setQuoteError(null);
    setStarting(true);
    try {
      const state = useDraft.getState();
      const prompt = composedPrompt(state);
      await startGeneration(
        draftSpec(state),
        prompt,
        state.paramValues,
        state.refImages.map((r) => r.encoded.bytes),
        state.endImage?.encoded.bytes ?? null
      );
    } catch (error) {
      setQuoteError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  };

  const requestQuote = async () => {
    if (starting || blockedReason) return;
    setStarting(true);
    setQuoteError(null);
    setPendingQuote(null);
    try {
      const state = useDraft.getState();
      const currentSpec = draftSpec(state);
      const assetReferences = state.referenceMode === "appletoken"
        ? Array.from(new Set([
            ...state.appleTokenAssets.map((asset) => asset.reference),
            ...state.refImages.flatMap((ref) =>
              ref.appleTokenAsset.state === "active"
                ? [ref.appleTokenAsset.reference]
                : []
            ),
          ]))
        : [];
      const quote = mockMode
        ? {
            quoteID: isAppleTokenVideoSpec(currentSpec) ? "mock-quote" : null,
            price: 0,
            available: 0,
            estimated: false,
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
          }
        : await quoteAppleToken(
            currentSpec,
            composedPrompt(state),
            state.paramValues,
            state.refImages.map((ref) => ref.encoded.bytes),
            state.endImage?.encoded.bytes ?? null,
            assetReferences,
            new AbortController().signal
          );
      setPendingQuote({ ...quote, fingerprint: appleTokenFingerprint(state) });
    } catch (error) {
      setQuoteError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  };

  const confirmAppleToken = async () => {
    if (!pendingQuote || starting) return;
    const state = useDraft.getState();
    if (pendingQuote.fingerprint !== appleTokenFingerprint(state)) {
      setQuoteError("The prompt, movement, image, or settings changed. Get a new quote.");
      return;
    }
    if (Date.parse(pendingQuote.expiresAt) <= Date.now()) {
      setPendingQuote(null);
      setQuoteError("This quote expired. Get a new quote before generating.");
      return;
    }
    setStarting(true);
    setQuoteError(null);
    try {
      await startGeneration(
        draftSpec(state),
        composedPrompt(state),
        {
          ...state.paramValues,
          movement_direction: state.movement.trim(),
        },
        state.refImages.map((ref) => ref.encoded.bytes),
        state.endImage?.encoded.bytes ?? null,
        {
          quoteID: pendingQuote.quoteID,
          quotedPrice: pendingQuote.price,
        }
      );
      setPendingQuote(null);
    } catch (error) {
      setQuoteError(error instanceof Error ? error.message : String(error));
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="panel-footer">
      {mockMode && (
        <div className="mock-banner">
          ⚠️
          <span>
            {tr(
              "MOCK MODE — placeholders only, no real generation. Turn off in Settings.",
              "模擬模式 — 只會產生占位圖,不會真正生成。請到設定關閉。"
            )}
          </span>
        </div>
      )}
      {blockedReason && <div className="blocked-reason">{blockedReason}</div>}
      {quoteError && <div className="error-text">{quoteError}</div>}
      {isAppleToken && pendingQuote && (
        <div className={`quote-confirmation${quoteIsStale ? " stale" : ""}`}>
          <div>
            <div className="quote-title">
              {quoteIsStale
                ? tr("Quote needs refreshing", "報價需要更新")
                : tr("Ready for your confirmation", "等待你的確認")}
            </div>
            <div className="quote-detail">
              {quoteIsStale
                ? tr(
                    "Something changed. Nothing will be submitted until you get a new quote.",
                    "內容已變更。重新取得報價前不會送出任何生成。"
                  )
                : tr(
                    `Exact price $${pendingQuote.price.toFixed(5)}. Nothing has been submitted yet.`,
                    `確切價格 $${pendingQuote.price.toFixed(5)}。目前尚未送出。`
                  )}
            </div>
          </div>
          <button
            className="small-button"
            onClick={() => {
              setPendingQuote(null);
              setQuoteError(null);
            }}
          >
            {tr("Cancel", "取消")}
          </button>
        </div>
      )}
      <div className="generate-row">
        <div>
          <div className="cost-label">
            {isAppleToken ? tr("AppleToken price", "AppleToken 價格") : tr("Estimated cost", "預估費用")}
          </div>
          <div className="cost-value">
            {isAppleToken
              ? pendingQuote && !quoteIsStale
                ? `$${pendingQuote.price.toFixed(5)}`
                : tr("Quote required", "需要先報價")
              : cost > 0
                ? `~$${cost.toFixed(2)}`
                : "~$?"}
          </div>
        </div>
        <button
          className="generate-button"
          disabled={blockedReason !== null || starting}
          onClick={() =>
            void (isAppleToken
              ? pendingQuote && !quoteIsStale
                ? confirmAppleToken()
                : requestQuote()
              : generateFAL())
          }
        >
          {starting
            ? tr("Working…", "處理中…")
            : isAppleToken
              ? pendingQuote && !quoteIsStale
                ? tr("Confirm & generate", "確認並生成")
                : tr("Get exact quote", "取得確切報價")
              : `✦ ${tr("Generate", "生成")}`}
        </button>
      </div>
    </div>
  );
}

type DraftSnapshot = ReturnType<typeof useDraft.getState>;

function composedPrompt(state: DraftSnapshot): string {
  const swap = portraitSwapKind(draftSpec(state).endpoint);
  if (swap) return `Replace the ${swap} in the first image with the ${swap} from the second image.`;
  let prompt = state.prompt.trim();
  const hasReferences =
    state.refImages.length > 0 || state.appleTokenAssets.length > 0;
  if (state.mode === "video" && hasReferences) {
    if (state.referencePurpose === "subject") {
      prompt +=
        "\n\nReference intent: Preserve the supplied character or object identity. Do not treat the reference image as the opening frame or copy its composition.";
    } else if (state.referencePurpose === "style") {
      prompt +=
        "\n\nReference intent: Use the supplied image only for visual style, palette, lighting, and scene direction. Do not treat it as the opening frame or copy its composition.";
    }
  }
  const movement = state.movement.trim();
  if (movement) {
    prompt += `\n\nMovement direction: ${movement}`;
  }
  if (hasAnnotatedRefs(state)) {
    prompt +=
      "\n\nThe reference image contains red markup (arrows, circles, sketch lines, handwritten notes). Treat these markings as precise editing instructions for the marked areas. Do not include any of the red markup in the final output.";
  }
  return prompt;
}

function appleTokenFingerprint(state: DraftSnapshot): string {
  return JSON.stringify({
    model: draftSpec(state).id,
    prompt: state.prompt.trim(),
    movement: state.movement.trim(),
    parameters: state.paramValues,
    referencePurpose: state.referencePurpose,
    referenceMode: state.referenceMode,
    platformAssets: state.appleTokenAssets.map((asset) => asset.id),
    refs: state.refImages.map((ref) => ({
      id: ref.id,
      asset:
        ref.appleTokenAsset.state === "active"
          ? ref.appleTokenAsset.reference
          : ref.appleTokenAsset.state,
    })),
    endRef: state.endImage?.id ?? null,
  });
}
