// Usage: ModelStore.shared.remoteCatalog.refresh() loads enabled media models with GET only.
import Foundation
import Observation

nonisolated enum MediaAPIError: Error, LocalizedError {
    case message(String)
    case audioValidation(String)
    static let originTimeout = "The provider timed out (HTTP 524). Studio did not receive a result. Check the provider before retrying."
    var errorDescription: String? {
        switch self {
        case .message(let text), .audioValidation(let text): return text
        }
    }
}

nonisolated struct MediaHTTP {
    let apiKey: String
    let base: String
    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 300
        config.timeoutIntervalForResource = 1800
        return URLSession(configuration: config)
    }()

    func data(_ path: String, body: [String: JSONValue]? = nil,
              expectedModelID: String? = nil) async throws -> Data {
        guard let url = URL(string: base + path) else { throw MediaAPIError.message("Invalid API URL") }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(apiKey)", forHTTPHeaderField: "Authorization")
        request.setValue("FALStudio/1.5", forHTTPHeaderField: "User-Agent")
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try JSONValue.encodeToData(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await Self.session.data(for: request)
        guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            if status == 524 { throw MediaAPIError.message(MediaAPIError.originTimeout) }
            if status == 400, let validation = Self.audioValidationMessage(data) {
                throw MediaAPIError.audioValidation(validation)
            }
            throw MediaAPIError.message(Self.failureMessage(status: status, data: data))
        }
        if let expectedModelID, let routedID = http.value(forHTTPHeaderField: "X-AppleToken-Model-Id"),
           routedID != expectedModelID {
            throw MediaAPIError.message("AppleToken quoted a different model. Refresh the catalog and check the price again.")
        }
        return data
    }

    static func audioValidationMessage(_ data: Data) -> String? {
        guard let result = try? JSONDecoder().decode([String: JSONValue].self, from: data),
              let error = result["error"]?.objectValue,
              error["code"]?.stringValue == "validation_error",
              let message = error["message"]?.stringValue,
              error["param"]?.stringValue == "generate_audio" || message.localizedCaseInsensitiveContains("generate_audio") else {
            return nil
        }
        return String(message.prefix(280))
    }

    static func failureMessage(status: Int, data: Data) -> String {
        let result = try? JSONDecoder().decode([String: JSONValue].self, from: data)
        let providerError = result?["error"]?.objectValue ?? [:]
        let code = providerError["code"]?.stringValue
        if status == 401 || status == 403 {
            return "The provider denied access. Check the API key and your access to this model in Settings."
        }
        if status == 429 { return "The provider is busy or has limited requests. Try again shortly." }
        if let message = providerError["message"]?.stringValue ?? result?["message"]?.stringValue,
           !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let text = String(message.prefix(280))
            if text.localizedCaseInsensitiveContains("currently inactive") || text.localizedCaseInsensitiveContains("not accepting requests") {
                return text + ". Choose another model or try again later."
            }
            return code == "validation_error" ? "This model can’t use these settings. \(text)" : text
        }
        if status >= 500 { return "The provider is temporarily unavailable (HTTP \(status)). Studio did not receive a result." }
        if status == 400 || status == 422 { return "This model couldn’t use the selected settings or references. Review them and try again." }
        return "The provider couldn’t complete the request (HTTP \(status))."
    }

    func json(_ path: String, body: [String: JSONValue]? = nil,
              expectedModelID: String? = nil) async throws -> [String: JSONValue] {
        try JSONDecoder().decode([String: JSONValue].self,
                                 from: await data(path, body: body, expectedModelID: expectedModelID))
    }
}

nonisolated extension JSONValue {
    var objectValue: [String: JSONValue] { if case .object(let value) = self { return value }; return [:] }
    var arrayValue: [JSONValue] { if case .array(let value) = self { return value }; return [] }
    var numberValue: Double? {
        switch self { case .double(let n): return n; case .int(let n): return Double(n); default: return nil }
    }
}

@Observable
final class RemoteMediaCatalog {
    private let bundled: [ModelSpec]
    private(set) var specs: [ModelSpec]
    private(set) var accountIDs: Set<String>?

    // The provider supplies no release dates. Keep the first discovery across refreshes.
    private let historyKey = "appleTokenModelDiscovery.v1"
    private(set) var discovered = UserDefaults.standard.dictionary(forKey: "appleTokenModelDiscovery.v1") as? [String: Double] ?? [:]

    private func remember(_ models: [ModelSpec], at time: Double) {
        var additions = discovered
        for model in models where additions[model.id] == nil { additions[model.id] = time }
        if additions != discovered {
            discovered = additions
            UserDefaults.standard.set(additions, forKey: historyKey)
        }
    }

    init() {
        let url = Bundle.main.url(forResource: "AppleTokenModels", withExtension: "json")
        let rows = url.flatMap { try? Data(contentsOf: $0) }
            .flatMap { try? JSONDecoder().decode([[String: JSONValue]].self, from: $0) } ?? []
        bundled = rows.filter(Self.supported).compactMap(Self.spec)
        specs = bundled
        remember(bundled, at: 0)
    }

    func defaultID(for kind: MediaKind) -> String {
        specs.first { $0.kind == kind && accountIDs?.contains($0.id) != false }?.id
            ?? specs.first { $0.kind == kind }?.id ?? ""
    }

    private(set) var status = ""
    private var revision = 0

    func refresh() async {
        revision += 1
        let current = revision
        guard let key = KeychainStore.appleTokenKey else { specs = bundled; accountIDs = nil; status = ""; return }
        status = tr("Connecting…", "連線中…")
        do {
            let data = try await MediaHTTP(apiKey: key, base: "https://appletoken.app/v2").json("/models")
            guard case .array(let rows) = data["data"] else { throw MediaAPIError.message("Unreadable AppleToken catalog") }
            guard current == revision else { return }
            let live = rows.map(\.objectValue).filter(Self.supported).compactMap(Self.spec)
            remember(live, at: Date().timeIntervalSince1970)
            let ids = Set(live.map(\.id))
            accountIDs = ids
            specs = live
            status = "AppleToken · \(live.count) " + tr("models", "個模型")
        } catch {
            if current == revision { specs = bundled; accountIDs = nil; status = error.localizedDescription }
        }
    }

    nonisolated static func supported(_ row: [String: JSONValue]) -> Bool {
        guard let kind = row["modality"]?.stringValue, ["image", "video"].contains(kind) else { return false }
        // Availability can contradict status=active when an upstream retires a model.
        if let status = row["status"]?.stringValue, status != "active" { return false }
        if row["availability"]?.objectValue["state"]?.stringValue == "unavailable" { return false }
        let name = (row["ref"]?.stringValue ?? row["id"]?.stringValue ?? "").lowercased()
        let identifiers = ["id", "ref", "label", "upstream_model"].compactMap { row[$0]?.stringValue?.lowercased() }
        guard !identifiers.contains(where: { $0.contains("grok") || $0.contains("glm-image") || $0.contains("glm image") }),
              !["gmi/z-image", "gmi/flux2-dev", "gmi/flux2-klein", "gmi/bria-fibo-generate-1.5"].contains(name) else { return false }
        if name == "gmi/kling-o1-image-to-video" { return false } // Provider rejects first frames on this ID.
        if ["lip-sync", "face-recognition", "avatar", "motion-control", "tts", "identify-face", "vcube-video-", "video-upscale", "minimax-h3-regeneration"].contains(where: name.contains) { return false }
        if kind == "image" {
            let formats = row["constraints"]?.objectValue["responseFormats"]?.arrayValue.compactMap(\.stringValue) ?? []
            return formats.contains("b64_json") || formats.contains("url")
        }
        return true
    }

    // AppleToken v2.69 uses audio=true for both optional and mandatory audio.
    nonisolated static func fixedAudio(_ row: [String: JSONValue]) -> Bool? {
        let names = ["upstream_model", "ref", "name", "label"].compactMap { row[$0]?.stringValue }
            .compactMap { $0.lowercased().split(separator: "/").last.map(String.init) }
            .map { $0.hasPrefix("nsfw-") ? String($0.dropFirst(5)) : $0 }
        if names.contains(where: { $0.hasPrefix("happyhorse-") }) { return true }
        switch row["ref"]?.stringValue?.lowercased() {
        case "tencent-vod/minimax-h3", "tencent-vod/nsfw-minimax-h3", "zaoseq/minimax-h3": return true
        default: break
        }
        let silentVariants: Set<String> = ["wand-vega-video-pro", "wand-vega-video-1.0-pro",
                                           "wand-vega-video-1.5-pro", "wand-vega-video-1.0-pro-fast",
                                           "wand-vega-video-1.0-pro-mini"]
        if names.contains(where: silentVariants.contains) { return false }
        return nil
    }

    nonisolated static func spec(_ row: [String: JSONValue]) -> ModelSpec? {
        guard let id = row["id"]?.stringValue, let kindText = row["modality"]?.stringValue,
              let kind = MediaKind(rawValue: kindText) else { return nil }
        let c = row["constraints"]?.objectValue ?? [:]
        let adapter = row["spec"]?.objectValue ?? [:]
        let audio = adapter["audio"]?.objectValue ?? [:]
        let ref = row["ref"]?.stringValue?.lowercased() ?? ""
        let omitAudio = ["gmi/happyhorse-1.0-i2v", "gmi/happyhorse-1.0-t2v"].contains(ref)
        let forcedAudio = ref == "siraya/kling-3.0-turbo"
        let audioPolicy = kind == .video ? (omitAudio ? nil : forcedAudio ? true : fixedAudio(row) ?? (audio["mode"]?.stringValue == "fixed" ? audio["value"]?.boolValue : nil)) : nil
        func strings(_ key: String) -> [String] {
            if let values = c[key]?.arrayValue.compactMap(\.stringValue), !values.isEmpty { return values }
            let field = adapter[key]?.objectValue ?? [:]
            if let value = field["value"]?.stringValue { return [value] }
            return field["values"]?.arrayValue.compactMap(\.stringValue) ?? []
        }
        var params: [ParameterSpec] = []
        func choice(_ key: String, _ label: String, _ options: [String], integer: Bool = false) {
            guard let first = options.first else { return }
            let preferred = options.contains("720p") ? "720p" : first
            params.append(ParameterSpec(key: key, label: label,
                                        kind: .choice(options: options, defaultValue: preferred),
                                        encoding: integer ? .stringToInt : .raw))
        }
        if kind == .image {
            choice("size", "Size", strings("sizes"))
            let quality = strings("qualities")
            if let first = quality.first {
                params.append(ParameterSpec(key: "quality", label: "Quality",
                    kind: .choice(options: quality, defaultValue: quality.contains("medium") ? "medium" : first)))
            }
            if c["acceptsN"]?.boolValue == true {
                params.append(ParameterSpec(key: "n", label: "Images", kind: .stepper(range: 1...max(1, min(c["maxN"]?.intValue ?? 1, 10)), defaultValue: 1)))
            }
        } else {
            let needsResolution = ["siraya/bytedance-seedance-1.0-pro", "siraya/bytedance-seedance-1.0-pro-fast", "siraya/nsfw-seedance-1.0-pro", "siraya/nsfw-seedance-1.0-pro-fast", "siraya/nsfw-seedance-2.0", "siraya/nsfw-seedance-2.0-fast", "siraya/nsfw-seedance-2.0-mini", "siraya/seedance-2.0", "siraya/seedance-2.0-fast", "siraya/seedance-2.0-mini", "siraya/happyhorse-1.0-r2v", "siraya/happyhorse-1.1-r2v", "siraya/kling-2.5-turbo", "siraya/kling-3.0", "siraya/kling-3.0-omni", "siraya/kling-3.0-turbo", "siraya/kling-o1", "siraya/minimax-h3-max", "siraya/wan2.7-i2v", "siraya/wan2.7-r2v", "siraya/wan2.7-t2v"].contains(ref)
            var resolutions = strings("resolutions")
            if ref == "minimax/minimax-hailuo-02" { resolutions = resolutions.filter { $0 != "512p" } }
            choice("resolution", "Resolution", resolutions.isEmpty && needsResolution ? ["720p"] : resolutions)
            let duration = adapter["seconds"]?.objectValue ?? [:]
            let allowed = (c["allowedSeconds"] ?? duration["values"])?.arrayValue.compactMap(\.intValue) ?? duration["value"]?.intValue.map { [$0] } ?? []
            let mode = c["modes"]?.objectValue["video_reference"]?.objectValue ?? [:]
            let lo = max(1, c["minSeconds"]?.intValue ?? mode["minSeconds"]?.intValue ?? duration["min"]?.intValue ?? 4)
            let hi = max(lo, min(60, c["maxSeconds"]?.intValue ?? mode["maxSeconds"]?.intValue ?? duration["max"]?.intValue ?? 10))
            let seconds = allowed.isEmpty ? Array(lo...hi) : allowed
            choice("seconds", "Duration", seconds.map(String.init), integer: true)
            // These two optional Seedance 2.5 request fields were verified by a live free quote.
            let seedance25 = (row["upstream_model"]?.stringValue ?? "").contains("Seedance-2.5")
            choice("aspect_ratio", "Aspect", strings("aspectRatios").isEmpty && (seedance25 || ["gmi/pixverse-v5.5-i2v", "gmi/pixverse-v5.5-t2v", "gmi/pixverse-v6-t2v", "minimax/minimax-h3", "minimax/minimax-h3-highspeed", "minimax/minimax-h3-lite", "minimax/minimax-h3-max", "siraya/kling-3.0", "siraya/kling-3.0-omni", "siraya/kling-o1", "siraya/minimax-h3-max"].contains(ref)) ? ["16:9", "9:16", "1:1"] : strings("aspectRatios"))
            if !omitAudio && audioPolicy == nil && (c["audio"]?.boolValue == true || audio["mode"]?.stringValue == "choice" || seedance25 || ref == "siraya/kling-3.0") {
                params.append(ParameterSpec(key: "generate_audio", label: "Audio", kind: .toggle(defaultValue: true)))
            }
        }
        let slug = ref.isEmpty ? (row["label"]?.stringValue ?? "").lowercased() : ref
        let parts = Set(slug.split(whereSeparator: { !$0.isLetter && !$0.isNumber }).map(String.init))
        let textOnly = kind == .video && (parts.contains("t2v") || parts.contains("text2video") || slug.contains("text-to-video"))
        let pairOnly = parts.contains("flf2v") || parts.contains("flfv")
        let frameOnly = ["gmi/kling-2.6","minimax/minimax-hailuo-2.3-fast","tencent-vod/vidu-q2-turbo"].contains(ref) || pairOnly || parts.contains("i2v") || parts.contains("image2video") || slug.contains("image-to-video")
        let referenceOnly = parts.contains("r2v") || slug.contains("reference-to-video") || ref == "sailflow/minimax-h3-ref"
        let gpuMiniMax = ["gputw/minimax-h3","zaoseq/minimax-h3"].contains(ref)
        let declaredRefs = c["maxInputImages"]?.intValue ?? c["references"]?.objectValue["image"]?.intValue ?? adapter["max_reference_images"]?.intValue
        let localImagesUnavailable = ["gmi/bytedance-seedream-4.0", "gmi/dola-seedream-5.0-lite", "gmi/dola-seedream-5.0-pro", "gmi/flux2-dev", "gmi/flux2-klein", "gmi/glm-image", "gmi/wan2.7-image", "gmi/wan2.7-image-pro", "gmi/z-image", "gmi/z-image-turbo"].contains(ref)
        let refs = localImagesUnavailable || textOnly || frameOnly ? 0 : min(30, max(0, declaredRefs ?? (referenceOnly ? 1 : 0)))
        let frames = textOnly || referenceOnly || kind != .video ? 0 : min(2, max(0, c["frameImages"]?.objectValue["max"]?.intValue ?? (pairOnly || gpuMiniMax ? 2 : frameOnly ? 1 : 0)))
        let support: RefImageSupport = refs > 0 ? .multiple(max: refs) : (frames > 0 ? .startEnd : .none)
        let title = row["label"]?.stringValue ?? row["ref"]?.stringValue ?? id
        var fixedPayload: [String: JSONValue] = [:]
        if kind == .image {
            let formats = strings("responseFormats").filter { $0 == "b64_json" || $0 == "url" }
            if let format = formats.contains("b64_json") ? "b64_json" : formats.first {
                fixedPayload["response_format"] = .string(format)
            }
        }
        if let audioPolicy { fixedPayload["generate_audio"] = .bool(audioPolicy) }
        return ModelSpec(id: "appletoken-" + id, displayName: "AppleToken · " + title + " · " + (ref.split(separator: "/").first.map(String.init) ?? "AppleToken"),
                         kind: kind, endpoint: id, queued: kind == .video,
                         refImages: support, refPayloadKey: refs > 0 ? "image_urls" : (frames > 0 ? "image_url" : nil),
                         endImagePayloadKey: frames > 1 ? "end_image_url" : nil, fixedPayload: fixedPayload,
                         parameters: params, pricing: .flat(0), isNSFW: ref.contains("nsfw") || title.lowercased().contains("nsfw") || title.contains("免審") || title.contains("免审"))
    }
}
