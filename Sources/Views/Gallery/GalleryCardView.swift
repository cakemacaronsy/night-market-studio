// Usage: GalleryCardView displays saved media and retry availability for its current provider route.
import SwiftUI

/// One card on the gallery wall: thumbnail with hover Download/Delete for
/// finished works, a spinner card while generating, error card on failure.
struct GalleryCardView: View {
    let item: GalleryItem
    let onSelect: () -> Void
    let onDelete: () -> Void

    @Environment(\.studioTheme) private var theme
    @Environment(LibraryStore.self) private var library
    @Environment(GenerationManager.self) private var generator
    @Environment(GenerationDraft.self) private var draft
    @State private var isHovering = false
    @State private var thumbnail: NSImage?
    @State private var mosaic: NSImage?
    @State private var previewChecked = false
    @State private var saveToast: (text: String, ok: Bool)?   // 2 s feedback after Save to Downloads

    private let cardHeight: CGFloat = 168

    var body: some View {
        content
            .frame(height: cardHeight)
            .frame(maxWidth: .infinity)
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .contentShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(theme.surface)
                    .overlay { RoundedRectangle(cornerRadius: 16).strokeBorder(theme.ink.opacity(0.11)) }
            )
            .onHover { hovering in
                withAnimation(.easeInOut(duration: 0.12)) {
                    isHovering = hovering
                }
            }

    }

    @ViewBuilder
    private var content: some View {
        switch item.status {
        case .generating:
            generatingCard
        case .failed(let message):
            failedCard(message)
        case .completed:
            completedCard
        }
    }

    // MARK: Completed

    private var completedCard: some View {
        ZStack(alignment: .topTrailing) {
            Button(action: onSelect) {
                Rectangle()
                    .fill(Color(nsColor: .quaternarySystemFill))
                    .overlay {
                        if item.isHidden == true {
                            if let mosaic {
                                Image(nsImage: mosaic)
                                    .resizable()
                                    .interpolation(.none)
                                    .scaledToFill()
                            }
                        } else if let thumbnail {
                            Image(nsImage: thumbnail)
                                .resizable()
                                .aspectRatio(contentMode: .fill)
                        } else if previewChecked {
                            Label(tr("Preview unavailable", "無法預覽"), systemImage: item.kind == .image ? "photo" : "film")
                        } else {
                            ProgressView().controlSize(.small)
                        }
                    }
                    .clipped()
                    .overlay {
                        if item.isHidden == true {
                            Color.black.opacity(0.55)
                            Label(tr("Protected preview", "已遮蔽預覽"), systemImage: "eye.slash")
                                .font(.callout.weight(.semibold))
                                .foregroundStyle(.white)
                        }
                    }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.kind == .image ? tr("Open image", "開啟圖片") : tr("Open video", "開啟影片"))
            .accessibilityValue(item.createdAt.formatted(date: .abbreviated, time: .shortened))

            if item.kind == .video && item.isHidden != true {
                videoBadge
                    .frame(maxWidth: .infinity, maxHeight: .infinity,
                           alignment: .bottomLeading)
            }

            if isHovering && item.isHidden != true {
                HStack(spacing: 6) {
                    if item.kind == .image, let url = library.mediaFileURL(for: item) {
                        overlayButton("video.circle.fill",
                                      help: tr("Make video from this image", "一鍵轉成影片")) {
                            draft.makeVideo(from: url)
                        }
                        overlayButton("photo.badge.arrow.down.fill",
                                      help: tr("Use as reference image", "作為參考圖")) {
                            draft.useAsReference(fileURL: url)
                        }
                    }
                    overlayButton(saveToast?.ok == true ? "checkmark.circle.fill" : "arrow.down.circle.fill",
                                  help: tr("Save to Downloads", "儲存到「下載」")) {
                        saveToDownloads()
                    }
                    overlayButton("trash.circle.fill", help: tr("Delete", "刪除")) {
                        onDelete()
                    }
                }
                .padding(8)
                .transition(.opacity)
            }

            if let toast = saveToast {
                Label(toast.text, systemImage: toast.ok ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 6)
                    .background((toast.ok ? Color.green : Color.orange).opacity(0.85), in: Capsule())
                    .padding(8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomTrailing)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .allowsHitTesting(false)
            }
        }
        .task(id: [item.thumbnailFileName, item.fileName, String(item.isHidden == true)]) {
            loadThumbnail()
        }
    }

    private var videoBadge: some View {
        Image(systemName: "play.fill")
            .font(.caption)
            .foregroundStyle(.white)
            .padding(6)
            .background(.black.opacity(0.5), in: Circle())
            .padding(8)
            .allowsHitTesting(false)
    }

    private func overlayButton(_ symbol: String, help: String,
                               action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.system(size: 22))
                .symbolRenderingMode(.palette)
                .foregroundStyle(.white, .black.opacity(0.55))
        }
        .buttonStyle(.plain)
        .help(help)
    }

    /// Copy to ~/Downloads and flash a confirmation (or the error) on the card.
    private func saveToDownloads() {
        let result: (text: String, ok: Bool)
        do {
            let url = try library.downloadToDownloads(item)
            result = (tr("Saved to Downloads · \(url.lastPathComponent)",
                         "已儲存到「下載」· \(url.lastPathComponent)"), true)
        } catch {
            result = (tr("Save failed: \(error.localizedDescription)",
                         "儲存失敗：\(error.localizedDescription)"), false)
        }
        withAnimation(.spring(duration: 0.3)) { saveToast = result }
        Task {
            try? await Task.sleep(for: .seconds(2))
            withAnimation(.easeOut(duration: 0.25)) { saveToast = nil }
        }
    }

    private func loadThumbnail() {
        defer { previewChecked = true }
        thumbnail = nil
        mosaic = nil
        let previewURL = library.thumbnailFileURL(for: item)
        let image = previewURL.flatMap { NSImage(contentsOf: $0) }
            ?? (item.kind == .image ? library.mediaFileURL(for: item).flatMap { NSImage(contentsOf: $0) } : nil)
        guard let image else { return }
        if item.isHidden == true {
            guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 8, pixelsHigh: 6,
                                                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
                  let context = NSGraphicsContext(bitmapImageRep: bitmap) else { return }
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = context
            context.imageInterpolation = .high
            image.draw(in: NSRect(x: 0, y: 0, width: 8, height: 6), from: .zero, operation: .copy, fraction: 1)
            NSGraphicsContext.restoreGraphicsState()
            let masked = NSImage(size: NSSize(width: 8, height: 6))
            masked.addRepresentation(bitmap)
            mosaic = masked
        } else {
            thumbnail = image
        }
    }

    // MARK: Generating

    private var generatingCard: some View {
        ZStack(alignment: .topTrailing) {
            VStack(spacing: 8) {
                ProgressView()
                Text(tr("Generating…", "生成中…"))
                    .font(.callout.weight(.medium))
                    .foregroundStyle(.secondary)
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let elapsed = Int(context.date.timeIntervalSince(item.createdAt))
                    Text("\(statusLine) · \(elapsed)s")
                        .font(.caption)
                        .foregroundStyle(.tertiary)
                        .monospacedDigit()
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            if isHovering {
                Button {
                    generator.cancel(item.id)
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 22))
                        .symbolRenderingMode(.palette)
                        .foregroundStyle(.white, .black.opacity(0.55))
                }
                .buttonStyle(.plain)
                .help("Cancel")
                .padding(8)
                .transition(.opacity)
            }
        }
    }

    private var statusLine: String {
        switch generator.liveStatus[item.id] {
        case "IN_QUEUE": return "queued"
        case "IN_PROGRESS": return "in progress"
        case "DOWNLOADING": return "downloading"
        case "GENERATING", .none: return "working"
        case .some(let other): return other.lowercased()
        }
    }

    // MARK: Failed

    private func failedCard(_ message: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: "exclamationmark.triangle")
                .font(.title3)
                .foregroundStyle(.orange)
            Text(message)
                .font(.caption)
                .foregroundStyle(.secondary)
                .lineLimit(3)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 10)
            HStack(spacing: 10) {
                Button(tr("Retry", "重試")) {
                    generator.retry(item)
                }.disabled(!ModelStore.shared.appleToken.specs.contains { $0.id == item.modelID })
                .controlSize(.small)
                Button(tr("Delete", "刪除"), role: .destructive) {
                    onDelete()
                }
                .controlSize(.small)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
