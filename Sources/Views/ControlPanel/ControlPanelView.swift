// Usage: Displays model controls and prompt editing on the selected theme.
import SwiftUI

struct ControlPanelView: View {
    @Environment(\.studioTheme) private var theme
    @Environment(GenerationDraft.self) private var draft
    @Environment(GenerationManager.self) private var generator

    var body: some View {
        // Observe the language so the panel re-renders on switch.
        let _ = Lang.shared.code
        VStack(spacing: 0) {
            ModeTabBar(draft: draft)
                .padding(.horizontal, 16)
                .padding(.top, 16)

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    modelPicker

                    if draft.isPortraitSwap {
                        PortraitSwapInputs(draft: draft).id(draft.spec.endpoint)
                    } else {
                        if draft.maxRefImages > 0 { ReferenceImageDropZone(draft: draft) }
                        promptEditor
                    }

                    ParameterChipsView(draft: draft)
                }
                .padding(16)
            }

            Divider()
            GenerateBar(draft: draft)
                .padding(16)
        }
        .background(theme.background)
        .onChange(of: ModelStore.shared.appleToken.accountIDs) { _, _ in
            if !ModelStore.shared.appleToken.specs.contains(where: { $0.id == draft.modelID }) {
                draft.selectModel(ModelStore.shared.appleToken.defaultID(for: draft.mode))
            }
        }
    }

    private var modelPicker: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(tr("Model", "模型"))
                .font(.system(.headline, design: .rounded))
                .foregroundStyle(theme.ink)
            let rows = ModelStore.shared.choices(for: draft.mode).map { choice in
                let unavailable = choice.id.hasPrefix("appletoken-") && ModelStore.shared.appleToken.accountIDs?.contains(choice.id) == false
                let family = ModelIcon.pickerFamily(for: choice.displayName)
                return ModelMenuRow(id: choice.id, title: choice.displayName, model: choice.displayName,
                                    section: choice.isNSFW ? "NSFW" : family,
                                    nsfwFamily: choice.isNSFW ? family : nil, enabled: !unavailable)
            }
            ModelLogoMenu(rows: rows, selection: draft.modelID, placeholder: tr("Choose model", "選擇模型"),
                          select: draft.selectModel)
                .frame(maxWidth: .infinity)
            Link(tr("Browse all image and video models", "瀏覽所有圖片與影片模型"),
                 destination: URL(string: "https://github.com/cakemacaronsy/night-market-studio/blob/main/MODELS.md")!)
                .font(.caption)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    private var promptEditor: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack {
                Text(tr("Prompt", "提示詞"))
                    .font(.system(.headline, design: .rounded))
                    .foregroundStyle(theme.ink)
                Spacer()
                improveControls
            }
            ZStack(alignment: .topLeading) {
                TextEditor(text: Binding(
                    get: { draft.prompt },
                    set: { draft.prompt = $0 }
                ))
                .font(.system(size: 14))
                .scrollContentBackground(.hidden)
                .frame(minHeight: 96, maxHeight: 180)
                if draft.prompt.isEmpty {
                    Text(draft.mode == .image
                         ? tr("Describe the image you want…", "描述你想生成的圖片…")
                         : tr("Describe the video you want…", "描述你想生成的影片…"))
                        .foregroundStyle(.tertiary)
                        .padding(.top, 8)
                        .padding(.leading, 5)
                        .allowsHitTesting(false)
                }
            }
            if let error = draft.improveError {
                Text(error)
                    .font(.caption2)
                    .foregroundStyle(.red)
                    .lineLimit(2)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    /// ✨ Improve (per-model official guidance) · {} JSON mode · ↩ revert
    private var improveControls: some View {
        HStack(spacing: 8) {
            Toggle(isOn: Binding(get: { draft.jsonMode }, set: { draft.jsonMode = $0 })) {
                Text("{ }")
                    .font(.caption.weight(.semibold))
            }
            .toggleStyle(.button)
            .controlSize(.small)
            .help(tr("Structured mode: use this model's official prompt template",
                     "結構化模式：使用此模型官方的提示詞模板"))

            if draft.promptBackup != nil {
                Button {
                    draft.revertImproved()
                } label: {
                    Image(systemName: "arrow.uturn.backward")
                }
                .buttonStyle(.borderless)
                .controlSize(.small)
                .help(tr("Revert to your original prompt", "還原原始提示詞"))
            }

            Button {
                improve()
            } label: {
                if draft.isImproving {
                    ProgressView()
                        .controlSize(.small)
                } else {
                    Label(tr("Improve", "優化"), systemImage: "wand.and.stars")
                        .font(.caption)
                }
            }
            .buttonStyle(.borderless)
            .controlSize(.small)
            .disabled(draft.isImproving
                      || draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                      || (!generator.mockMode && !generator.hasAPIKey))
            .help(tr("Rewrite the prompt per this model's official prompting guide",
                     "依此模型官方提示詞指南優化"))
        }
    }

    private func improve() {
        let original = draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !original.isEmpty else { return }
        draft.isImproving = true
        draft.improveError = nil
        let spec = draft.spec
        let json = draft.jsonMode
        Task {
            do {
                let improved = try await generator.improve(prompt: original, spec: spec, jsonMode: json)
                draft.applyImproved(improved)
            } catch {
                draft.improveError = error.localizedDescription
            }
            draft.isImproving = false
        }
    }
}

// MARK: - Mode tabs

struct ModeTabBar: View {
    @Environment(\.studioTheme) private var theme
    @Bindable var draft: GenerationDraft

    var body: some View {
        HStack(spacing: 4) {
            tab(tr("Image", "圖片"), systemImage: "photo", kind: .image)
            tab(tr("Video", "影片"), systemImage: "film", kind: .video)
        }
        .padding(4)
        .background(theme.surface, in: Capsule())
        .overlay { Capsule().strokeBorder(theme.ink.opacity(0.11)).allowsHitTesting(false) }
    }

    private func tab(_ title: String, systemImage: String, kind: MediaKind) -> some View {
        let selected = draft.mode == kind
        return Button {
            withAnimation(.easeInOut(duration: 0.15)) {
                draft.selectMode(kind)
            }
        } label: {
            Label(title, systemImage: systemImage)
                .font(.callout.weight(selected ? .semibold : .regular))
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(
                    Capsule().fill(selected ? Color.accentColor.opacity(0.18) : .clear)
                )
                .foregroundStyle(selected ? Color.accentColor : Color.secondary)
                .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Parameter chips

struct ParameterChipsView: View {
    @Bindable var draft: GenerationDraft

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(tr("Settings", "設定"))
                .font(.caption)
                .foregroundStyle(.secondary)
            if draft.spec.parameters.isEmpty {
                Text(tr("This model uses its endpoint defaults (edit in Settings → Models).",
                        "此模型使用端點預設值（可在設定 → 模型中編輯）。"))
                    .font(.caption)
                    .foregroundStyle(.tertiary)
            } else {
                FlowLayout(spacing: 8) {
                    ForEach(draft.spec.parameters) { param in
                        chip(for: param)
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .card()
    }

    @ViewBuilder
    private func chip(for param: ParameterSpec) -> some View {
        switch param.kind {
        case .choice(let options, _):
            Menu {
                ForEach(options, id: \.self) { option in
                    Button {
                        draft.setValue(.string(option), for: param.key)
                    } label: {
                        let selected = draft.value(for: param).stringValue == option
                        if showsAspectIcon(param, value: option) {
                            // Shape glyph shows the output orientation at a glance.
                            Label {
                                Text(selected ? "\(option) ✓" : option)
                            } icon: {
                                Image(nsImage: AspectGlyph.image(for: option))
                            }
                        } else if selected {
                            Label(option, systemImage: "checkmark")
                        } else {
                            Text(option)
                        }
                    }
                }
            } label: {
                let value = draft.value(for: param).stringValue ?? "?"
                chipLabel("\(trParam(param.label)) · \(value)", highlighted: false,
                          ratio: showsAspectIcon(param, value: value) ? value : nil)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()

        case .toggle:
            let isOn = draft.value(for: param).boolValue ?? false
            Button {
                draft.setValue(.bool(!isOn), for: param.key)
            } label: {
                chipLabel("\(trParam(param.label)) \(isOn ? tr("on", "開") : tr("off", "關"))",
                          highlighted: isOn)
            }
            .buttonStyle(.plain)

        case .stepper(let range, _):
            Menu {
                ForEach(Array(range), id: \.self) { n in
                    Button {
                        draft.setValue(.int(n), for: param.key)
                    } label: {
                        if draft.value(for: param).intValue == n {
                            Label(String(n), systemImage: "checkmark")
                        } else {
                            Text(String(n))
                        }
                    }
                }
            } label: {
                chipLabel("\(trParam(param.label)) · \(draft.value(for: param).intValue ?? 1)",
                          highlighted: false)
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
    }

    private func showsAspectIcon(_ param: ParameterSpec, value: String) -> Bool {
        if param.key == "aspect_ratio" { return true }
        return ["size", "image_size"].contains(param.key)
            && value.range(of: #"^[1-9][0-9]*[x×X][1-9][0-9]*$"#, options: .regularExpression) != nil
    }

    private func chipLabel(_ text: String, highlighted: Bool, ratio: String? = nil) -> some View {
        HStack(spacing: 5) {
            if let ratio {
                Image(nsImage: AspectGlyph.image(for: ratio))
                    .renderingMode(.template)
                    .accessibilityHidden(true)
            }
            Text(text)
        }
            .font(.caption)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(
                Capsule().fill(highlighted
                               ? Color.accentColor.opacity(0.18)
                               : Color(nsColor: .quaternarySystemFill))
            )
            .foregroundStyle(highlighted ? Color.accentColor : Color.primary)
    }
}

// MARK: - Generate bar

struct GenerateBar: View {
    @Bindable var draft: GenerationDraft
    @Environment(GenerationManager.self) private var generator

    private var blockedReason: String? {
        if draft.spec.id.isEmpty { return tr("No AppleToken models available for this mode.", "此模式沒有可用的 AppleToken 模型。") }
        if draft.spec.id.hasPrefix("appletoken-") {
            if ModelStore.shared.appleToken.accountIDs?.contains(draft.modelID) == false { return tr("Unavailable for this AppleToken key", "此 AppleToken 金鑰無法使用") }
            if !generator.mockMode && KeychainStore.appleTokenKey == nil { return tr("Add your AppleToken key in Settings", "請在設定加入 AppleToken 金鑰") }
        } else if !generator.mockMode && !generator.hasAPIKey {
            return tr("Add your FAL key in Settings (⌘,)", "請在設定（⌘,）加入你的 FAL 金鑰")
        }
        if draft.isPortraitSwap {
            guard draft.swapImage(in: .target) != nil, draft.swapImage(in: .source) != nil else {
                return tr("Add a target image and a source image.", "請加入目標圖片與來源圖片。")
            }
            return nil
        }
        if draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return tr("Describe what you want to generate.", "先描述你想生成的內容。")
        }
        if draft.endImage != nil && draft.refImages.isEmpty {
            return tr("An end frame needs a start frame too.", "設定結尾畫格前，請先加入起始畫格。")
        }
        // Families always have a no-reference variant; only custom models can
        // strictly require reference images.
        if ModelCatalog.family(id: draft.modelID) == nil && !draft.spec.id.hasPrefix("appletoken-") {
            switch draft.spec.refImages {
            case .startEnd where draft.refImages.isEmpty:
                return tr("Drop a start-frame image.", "請拖入起始畫格圖片。")
            case .multiple where draft.refImages.isEmpty:
                return tr("Drop at least one reference image.", "請至少拖入一張參考圖。")
            default:
                break
            }
        }
        return nil
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if generator.mockMode {
                Label(tr("MOCK MODE — placeholders only, no real generation. Turn off in Settings.",
                         "模擬模式 — 只會產生占位圖，不會真正生成。請到設定關閉。"),
                      systemImage: "exclamationmark.triangle.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.orange)
            }
            if let reason = blockedReason {
                Text(reason)
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(tr("Estimated cost", "預估費用"))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                    Text(draft.estimatedCost > 0
                         ? "~$\(draft.estimatedCost, specifier: "%.2f")"
                         : "~$?")
                        .font(.title3.weight(.semibold))
                        .monospacedDigit()
                }
                Spacer()
                Button {
                    var prompt = draft.isPortraitSwap ? draft.swapPrompt : draft.prompt.trimmingCharacters(in: .whitespacesAndNewlines)
                    if draft.hasAnnotatedRefs {
                        // The reference image carries Gemini-style red markup;
                        // tell the model to obey it and keep it out of the result.
                        prompt += "\n\nThe reference image contains red markup (arrows, circles, sketch lines, handwritten notes). Treat these markings as precise editing instructions for the marked areas. Do not include any of the red markup in the final output."
                    }
                    generator.start(
                        spec: draft.spec,
                        prompt: prompt,
                        values: draft.paramValues,
                        refDatas: draft.refImages.map(\.encoded.data),
                        endRefData: draft.endImage?.encoded.data
                    )
                } label: {
                    Label(draft.spec.id.hasPrefix("appletoken-") && !generator.mockMode ? tr("Get AppleToken quote", "取得 AppleToken 報價") : tr("Generate", "生成"), systemImage: "sparkles")
                        .font(.body.weight(.semibold))
                        .padding(.horizontal, 10)
                        .padding(.vertical, 4)
                }
                .buttonStyle(StudioProminentButtonStyle())
                .controlSize(.large)
                .disabled(blockedReason != nil)
            }
        }
    }
}
