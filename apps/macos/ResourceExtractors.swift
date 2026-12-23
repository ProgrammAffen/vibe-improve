import Foundation
import NaturalLanguage
import PDFKit
import Vision
import ImageIO
import AVFoundation
import CoreFoundation
import Darwin

enum ResourceExtractors {
    // These formats are read as literal source text, never interpreted or
    // executed. Keep an explicit allowlist instead of guessing binary files.
    private static let plainTextExtensions: Set<String> = [
        "txt", "text", "md", "markdown", "csv", "tsv", "srt", "vtt",
        "json", "jsonl", "ndjson", "xml", "yaml", "yml", "toml", "ini",
        "cfg", "conf", "log", "html", "htm", "css", "js", "mjs", "cjs",
        "jsx", "ts", "tsx", "py", "swift", "java", "kt", "kts",
        "c", "h", "cpp", "cxx", "cc", "hpp", "cs", "go", "rs", "rb",
        "php", "sh", "bash", "zsh", "fish", "sql", "r", "lua"
    ]

    static func isPlainText(_ fileExtension: String) -> Bool {
        plainTextExtensions.contains(fileExtension.lowercased())
    }

    static func format(_ fileExtension: String) -> String {
        switch fileExtension.lowercased() {
        case "pdf": return "pdf"
        case "docx", "md", "markdown", "txt", "rtf", "csv", "tsv", "text": return "document"
        case "srt", "vtt": return "captions"
        case "m4a", "mp3", "wav", "aac", "aif", "aiff", "flac", "ogg": return "audio"
        case "mp4", "m4v", "mov", "webm", "mkv", "avi": return "video"
        default: return isPlainText(fileExtension) ? "document" : "file"
        }
    }

    // Lesson materials have actual preview support. Keep planning extraction's
    // historical extension-based classification separate: here a filename is
    // not proof that a binary file can be displayed or that data is text.
    struct LessonFileType {
        let format: String
        let mimeType: String
        var isText: Bool {
            mimeType.hasPrefix("text/plain;") || mimeType.hasPrefix("text/markdown;") || mimeType.hasPrefix("text/vtt;")
        }
        var isImage: Bool { mimeType.hasPrefix("image/") }
    }

    private static let lessonMediaMimes: [String: String] = [
        "mp3": "audio/mpeg", "m4a": "audio/mp4", "aac": "audio/aac", "wav": "audio/wav",
        "aif": "audio/aiff", "aiff": "audio/aiff", "flac": "audio/flac", "ogg": "audio/ogg",
        "oga": "audio/ogg", "opus": "audio/ogg", "mp4": "video/mp4", "m4v": "video/mp4",
        "mov": "video/quicktime", "webm": "video/webm"
    ]
    private static let lessonImageMimes: [String: String] = [
        "public.png": "image/png", "public.jpeg": "image/jpeg", "com.compuserve.gif": "image/gif",
        "org.webmproject.webp": "image/webp", "com.microsoft.bmp": "image/bmp",
        "com.microsoft.ico": "image/x-icon", "public.avif": "image/avif"
    ]
    private static func lessonImageMime(_ type: String) -> String? {
        if let mime = lessonImageMimes[type] { return mime }
        // HEIC/HEIF are available in WebKit on macOS 14 and later. Other
        // ImageIO-only encodings (TIFF, JPEG2000, RAW) are not advertised as
        // supported readers just because native metadata can be decoded.
        if #available(macOS 14.0, *) {
            if type == "public.heic" { return "image/heic" }
            if type == "public.heif" { return "image/heif" }
        }
        return nil
    }

    /// A bounded classification read is only used for format/encoding, not
    /// for AI extraction, storage or automatic parsing. Large source text
    /// previews already use the same maximum prefix.
    private static func lessonPrefix(_ url: URL, expected: String, maximum: Int = 4 * 1024 * 1024) throws -> (Data, Bool) {
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw ResourceError.unavailable }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              metadata.st_size >= 0, expected == identity(metadata) else { throw ResourceError.unavailable }
        let length = Int(min(off_t(maximum), metadata.st_size))
        let complete = Int64(length) == Int64(metadata.st_size)
        var data = Data(), buffer = [UInt8](repeating: 0, count: 65_536)
        while data.count < length {
            let count = Darwin.read(descriptor, &buffer, min(buffer.count, length - data.count))
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { throw ResourceError.unavailable }
            data.append(contentsOf: buffer.prefix(count))
        }
        guard fstat(descriptor, &metadata) == 0, expected == identity(metadata), stamp(url) == expected else {
            throw ResourceError.unavailable
        }
        return (data, complete)
    }

    private static func textScalars(_ value: String) -> Bool {
        value.unicodeScalars.allSatisfy { scalar in
            let number = scalar.value
            // Common line/indent whitespace is allowed; embedded NUL, C0/C1
            // binary controls and Unicode noncharacters are not source text.
            return number == 9 || number == 10 || number == 12 || number == 13 ||
                number >= 32 && !(0x7f...0x9f).contains(number) &&
                !(0xfdd0...0xfdef).contains(number) && number & 0xffff != 0xfffe && number & 0xffff != 0xffff
        }
    }

    private static func decodedSource(_ data: Data, encoding: String.Encoding, bom: Int,
                                      complete: Bool, maxTrim: Int) -> String? {
        let body = data.dropFirst(bom)
        for trim in 0...(complete ? 0 : min(maxTrim, body.count)) {
            let bytes = Data(body.dropLast(trim))
            // Round-trip to reject decoders that silently replace invalid
            // bytes or unpaired Unicode surrogates.
            guard let text = String(data: bytes, encoding: encoding),
                  text.data(using: encoding) == bytes, textScalars(text) else { continue }
            return text
        }
        return nil
    }

    private static func lessonLegacyTextName(_ url: URL) -> Bool {
        let ext = url.pathExtension.lowercased(), name = url.lastPathComponent.lowercased()
        return isPlainText(ext) ||
            ["vim", "tex", "bib", "rst", "adoc", "properties", "env", "mdx", "rmd", "rtf", "org", "bat", "ps1",
             "pl", "pm", "clj", "scala", "el", "lisp", "hs", "toml", "make", "cmake", "gradle", "diff", "patch",
             "dockerfile", "nfo", "readme"].contains(ext) ||
            ["readme", "makefile", "dockerfile", "license", "copying", ".env", ".vimrc", ".gitignore"].contains(name)
    }

    private static func lessonTextCharset(_ data: Data, complete: Bool, url: URL) -> String? {
        // UTF-32 BOMs must be recognized before their shorter UTF-16 prefix.
        let unicode: [([UInt8], String.Encoding, String, Int)] = [
            ([0xff, 0xfe, 0, 0], .utf32LittleEndian, "utf-32le", 3),
            ([0, 0, 0xfe, 0xff], .utf32BigEndian, "utf-32be", 3),
            ([0xff, 0xfe], .utf16LittleEndian, "utf-16le", 3),
            ([0xfe, 0xff], .utf16BigEndian, "utf-16be", 3),
            ([0xef, 0xbb, 0xbf], .utf8, "utf-8", 3)
        ]
        for (signature, encoding, charset, maxTrim) in unicode where data.starts(with: signature) {
            return decodedSource(data, encoding: encoding, bom: signature.count, complete: complete, maxTrim: maxTrim) == nil ? nil : charset
        }
        if decodedSource(data, encoding: .utf8, bom: 0, complete: complete, maxTrim: 3) != nil { return "utf-8" }
        if data.count >= 4 {
            // BOM-less UTF-16 is accepted only with convincing ASCII stride;
            // guessing an arbitrary binary as UTF-16 would be unsafe.
            var even = 0, odd = 0, evenNonzero = 0, oddNonzero = 0
            let sample = data.prefix(4096)
            for (i, byte) in sample.enumerated() {
                if i.isMultiple(of: 2) { if byte == 0 { even += 1 } else { evenNonzero += 1 } }
                else { if byte == 0 { odd += 1 } else { oddNonzero += 1 } }
            }
            if even >= 2, even * 4 > sample.count, even > odd * 8, oddNonzero >= even,
               decodedSource(data, encoding: .utf16BigEndian, bom: 0, complete: complete, maxTrim: 3) != nil {
                return "utf-16be"
            }
            if odd >= 2, odd * 4 > sample.count, odd > even * 8, evenNonzero >= odd,
               decodedSource(data, encoding: .utf16LittleEndian, bom: 0, complete: complete, maxTrim: 3) != nil {
                return "utf-16le"
            }
        }
        guard !data.contains(0), !data.starts(with: [0x50, 0x4b, 0x03, 0x04]),
              !data.starts(with: [0x1f, 0x8b]), !data.starts(with: [0x7f, 0x45, 0x4c, 0x46]),
              !data.starts(with: [0x37, 0x7a, 0xbc, 0xaf]), !data.starts(with: [0x52, 0x61, 0x72, 0x21])
        else { return nil }
        guard !["bin", "zip", "7z", "gz", "bz2", "xz", "rar", "exe", "dmg", "app", "pkg", "o", "a", "dylib",
                 "doc", "docx", "xls", "xlsx", "ppt", "pptx", "sqlite", "db", "mp4", "mkv", "avi"].contains(url.pathExtension.lowercased())
        else { return nil }
        // Windows Chinese text and legacy configs are accepted if the bytes
        // round-trip and the decoded non-ASCII text is predominantly Han.
        let gb = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        if let decoded = decodedSource(data, encoding: gb, bom: 0, complete: complete, maxTrim: 3) {
            let nonASCII = decoded.unicodeScalars.filter { $0.value > 127 }
            let han = nonASCII.filter { (0x3400...0x9fff).contains($0.value) || (0x20000...0x323af).contains($0.value) }
            if han.count >= 2, han.count * 2 >= nonASCII.count { return "gb18030" }
        }
        // CP1252 has a permissive byte repertoire; only permit it as a
        // legacy fallback for named text sources with a readable Latin shape.
        if lessonLegacyTextName(url),
           let decoded = decodedSource(data, encoding: .windowsCP1252, bom: 0, complete: complete, maxTrim: 0) {
            let significant = decoded.unicodeScalars.filter { !$0.properties.isWhitespace }
            let readable = significant.filter { CharacterSet.alphanumerics.contains($0) || CharacterSet.punctuationCharacters.contains($0) }
            if significant.count >= 2, readable.count * 4 >= significant.count * 3 { return "windows-1252" }
        }
        return nil
    }

    private static func lessonMedia(_ url: URL, data: Data) -> LessonFileType? {
        let ext = url.pathExtension.lowercased()
        guard let mime = lessonMediaMimes[ext] else { return nil }
        func at(_ offset: Int, _ text: String) -> Bool {
            let bytes = Array(text.utf8)
            return data.count >= offset + bytes.count && data.dropFirst(offset).starts(with: bytes)
        }
        let header = [UInt8](data.prefix(12))
        switch ext {
        case "wav": guard at(0, "RIFF") && at(8, "WAVE") else { return nil }
        case "aif", "aiff": guard at(0, "FORM") && (at(8, "AIFF") || at(8, "AIFC")) else { return nil }
        case "flac": guard at(0, "fLaC") else { return nil }
        case "mp3": guard at(0, "ID3") || header.count >= 3 && header[0] == 0xff && header[1] & 0xe0 == 0xe0 else { return nil }
        case "aac": guard at(0, "ADIF") || header.count >= 3 && header[0] == 0xff && header[1] & 0xf6 == 0xf0 else { return nil }
        case "m4a", "mp4", "m4v", "mov":
            guard at(4, "ftyp") || at(4, "moov") || at(4, "mdat") || at(4, "wide") || at(4, "free") else { return nil }
        case "ogg", "oga", "opus":
            // WebKit can play Vorbis/Opus Ogg even where AVFoundation does
            // not expose the container. Reject unknown Ogg codecs.
            guard at(0, "OggS"),
                  data.range(of: Data("OpusHead".utf8)) != nil || data.range(of: Data([1] + Array("vorbis".utf8))) != nil else { return nil }
            return LessonFileType(format: "audio", mimeType: mime)
        case "webm":
            guard header.starts(with: [0x1a, 0x45, 0xdf, 0xa3]),
                  data.range(of: Data("webm".utf8)) != nil else { return nil }
            if ["V_VP8", "V_VP9", "V_AV1"].contains(where: { data.range(of: Data($0.utf8)) != nil }) {
                return LessonFileType(format: "video", mimeType: mime)
            }
            if ["A_OPUS", "A_VORBIS"].contains(where: { data.range(of: Data($0.utf8)) != nil }) {
                return LessonFileType(format: "audio", mimeType: "audio/webm")
            }
            return nil
        default: return nil
        }
        let asset = AVURLAsset(url: url)
        guard asset.isPlayable else { return nil }
        if mime.hasPrefix("video/") {
            if !asset.tracks(withMediaType: .video).isEmpty {
                return LessonFileType(format: "video", mimeType: mime)
            }
            if !asset.tracks(withMediaType: .audio).isEmpty {
                return LessonFileType(format: "audio", mimeType: ext == "mov" ? "audio/quicktime" : "audio/mp4")
            }
            return nil
        }
        return asset.tracks(withMediaType: .audio).isEmpty ? nil : LessonFileType(format: "audio", mimeType: mime)
    }

    static func lessonFileType(_ url: URL, stamp expected: String) throws -> LessonFileType? {
        let (bytes, complete) = try lessonPrefix(url, expected: expected)
        let ext = url.pathExtension.lowercased()
        let result: LessonFileType?
        if bytes.starts(with: "%PDF-".utf8) || ext == "pdf" && bytes.prefix(1024).range(of: Data("%PDF-".utf8)) != nil {
            if let pdf = PDFDocument(url: url), !pdf.isLocked, pdf.pageCount > 0 {
                result = LessonFileType(format: "pdf", mimeType: "application/pdf")
            } else { result = nil }
        } else if let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
                  let type = CGImageSourceGetType(source), let mime = lessonImageMime(type as String),
                  CGImageSourceGetCount(source) > 0,
                  CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceThumbnailMaxPixelSize: 32,
                    kCGImageSourceShouldCache: false
                  ] as CFDictionary) != nil {
            result = LessonFileType(format: "file", mimeType: mime)
        } else if let media = lessonMedia(url, data: bytes) {
            result = media
        } else if let charset = lessonTextCharset(bytes, complete: complete, url: url) {
            if ext == "svg", complete {
                let xml = LessonSVGRoot()
                let parser = XMLParser(data: bytes)
                parser.shouldResolveExternalEntities = false
                parser.delegate = xml
                if parser.parse(), xml.root == "svg" {
                    result = LessonFileType(format: "file", mimeType: "image/svg+xml")
                } else { result = LessonFileType(format: "document", mimeType: "text/plain; charset=" + charset) }
            } else {
                // Genuine source text still opens as text even when its
                // suffix is unusual or misleading.
                let markdown = ext == "md" || ext == "markdown" || ext == "mdown" || ext == "mkd"
                let captions = ext == "vtt" || ext == "srt"
                let mime = markdown ? "text/markdown" : ext == "vtt" ? "text/vtt" : "text/plain"
                result = LessonFileType(format: captions ? "captions" : "document", mimeType: mime + "; charset=" + charset)
            }
        } else { result = nil }
        guard stamp(url) == expected else { throw ResourceError.unavailable }
        return result
    }

    static func lessonTextDecoded(_ data: Data, mime: String) -> String? {
        guard let charset = mime.components(separatedBy: "charset=").last, charset != mime else { return nil }
        let encoding: String.Encoding
        var bom = 0
        switch charset {
        case "utf-8": encoding = .utf8; if data.starts(with: [0xef, 0xbb, 0xbf]) { bom = 3 }
        case "utf-16le": encoding = .utf16LittleEndian; if data.starts(with: [0xff, 0xfe]) { bom = 2 }
        case "utf-16be": encoding = .utf16BigEndian; if data.starts(with: [0xfe, 0xff]) { bom = 2 }
        case "utf-32le": encoding = .utf32LittleEndian; if data.starts(with: [0xff, 0xfe, 0, 0]) { bom = 4 }
        case "utf-32be": encoding = .utf32BigEndian; if data.starts(with: [0, 0, 0xfe, 0xff]) { bom = 4 }
        case "gb18030": encoding = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
        case "windows-1252": encoding = .windowsCP1252
        default: return nil
        }
        return decodedSource(data, encoding: encoding, bom: bom, complete: true, maxTrim: 0)
    }

    /// MIME for historical entries that predate validation. Preserve binary
    /// preview compatibility for those entries while identifying old and
    /// extensionless text by actual bytes, never serving HTML as active text.
    static func lessonPreviewMime(_ item: LearningResource, url: URL) throws -> String? {
        if let type = item.lessonMimeType { return type }
        let ext = url.pathExtension.lowercased()
        let images: [String: String] = [
            "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp"
        ]
        if ext == "pdf" { return "application/pdf" }
        if let type = images[ext] ?? lessonMediaMimes[ext] { return type }
        guard let expected = item.stamp else { return nil }
        return try lessonFileType(url, stamp: expected)?.mimeType
    }

    static func extract(_ item: LearningResource) -> ResourceExtraction {
        if item.isLink {
            guard let url = PublicResourceWeb.address(item.origin) else { return failure("invalidLink") }
            return PublicResourceWeb.fetch(url)
        }
        guard let url = try? fileURL(item) else { return failure("moved") }
        do {
            // Old library entries for JSON and code were labeled "file".
            // Read their verified originals without rewriting their references.
            let format = item.format == "file" && isPlainText(url.pathExtension) ? "document" : item.format
            switch format {
            case "pdf":
                return try pdf(data: read(url, stamp: item.stamp, maximum: 32 * 1024 * 1024))
            case "document":
                return try document(url, stamp: item.stamp)
            case "captions":
                return captions(try read(url, stamp: item.stamp, maximum: 1024 * 1024))
            case "audio", "video":
                if let data = item.captions { return captions(data) }
                if let embedded = ResourceMedia.embeddedCaptions(url) { return embedded }
                return ResourceExtraction(status: .attachment, reason: "captionsNeeded")
            default:
                return ResourceExtraction(status: .attachment, reason: "unsupported")
            }
        } catch ResourceError.limit {
            return ResourceExtraction(status: .attachment, reason: "fileTooLarge")
        } catch {
            return failure("readFailed")
        }
    }

    static func failure(_ reason: String) -> ResourceExtraction { ResourceExtraction(status: .needsAttention, reason: reason) }

    static func fileURL(_ item: LearningResource) throws -> URL {
        let url = URL(fileURLWithPath: item.origin)
        guard !item.isLink, !item.removed, let expected = item.stamp, stamp(url) == expected else { throw ResourceError.unavailable }
        return url
    }

    /// Diagnose an absent saved local path only; never follow a substituted
    /// symlink or mistake permissions and unsafe locations for a missing file.
    /// This does not authorize access to a different file or relax its stamp.
    static func isLocalSourceMissing(_ item: LearningResource) -> Bool {
        let url = URL(fileURLWithPath: item.origin)
        guard !item.isLink, !item.removed, item.stamp != nil,
              item.origin.hasPrefix("/"), url.path == item.origin,
              url.standardizedFileURL.path == item.origin else { return false }
        let parts = item.origin.split(separator: "/").map(String.init)
        guard !parts.isEmpty, !parts.contains("."), !parts.contains("..") else { return false }
        var directory = open("/", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else { return false }
        defer { close(directory) }
        for (index, part) in parts.enumerated() {
            var metadata = stat()
            if fstatat(directory, part, &metadata, AT_SYMLINK_NOFOLLOW) != 0 {
                return errno == ENOENT || errno == ENOTDIR
            }
            let kind = metadata.st_mode & S_IFMT
            // A dangling symlink is present, but may point outside the
            // authorized source path. It is not a missing original.
            if kind == S_IFLNK { return false }
            if index == parts.count - 1 { return false }
            if kind != S_IFDIR { return kind == S_IFREG }
            let child = openat(directory, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            // On a race or access failure remain conservative; a subsequent
            // attempt can diagnose a stable missing path.
            guard child >= 0 else { return false }
            close(directory)
            directory = child
        }
        return false
    }

    /// A new version may only be captured at the canonical path already
    /// recorded when the learner selected the source. Never follow a newly
    /// substituted symlink, including one in a parent directory.
    static func currentPlainTextSource(_ item: LearningResource) throws -> (url: URL, stamp: String, type: LessonFileType) {
        let url = URL(fileURLWithPath: item.origin)
        guard !item.isLink, !item.removed, item.draftID == nil, item.stamp != nil,
              item.origin.hasPrefix("/"), url.path == item.origin,
              url.standardizedFileURL.path == item.origin,
              item.lessonMimeType.map({ $0.hasPrefix("text/") }) ??
                (isPlainText(url.pathExtension) || item.format == "document" || item.format == "file" || item.format == "captions")
              else { throw ResourceError.unavailable }
        let parts = item.origin.split(separator: "/").map(String.init)
        guard let name = parts.last, !parts.contains("."), !parts.contains("..") else { throw ResourceError.unavailable }
        var directory = open("/", O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard directory >= 0 else { throw ResourceError.unavailable }
        defer { close(directory) }
        for part in parts.dropLast() {
            let child = openat(directory, part, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard child >= 0 else { throw ResourceError.unavailable }
            close(directory)
            directory = child
        }
        let descriptor = openat(directory, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw ResourceError.unavailable }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG else { throw ResourceError.unavailable }
        // Confirm that the path still resolves to the descriptor we opened.
        let current = identity(metadata)
        guard url.resolvingSymlinksInPath().path == item.origin, stamp(url) == current,
              let type = try lessonFileType(url, stamp: current), type.isText else { throw ResourceError.unavailable }
        return (url, current, type)
    }

    private static func identity(_ metadata: stat) -> String {
        "\(metadata.st_dev):\(metadata.st_ino):\(metadata.st_size):\(metadata.st_mtimespec.tv_sec):\(metadata.st_mtimespec.tv_nsec)"
    }

    static func stamp(_ url: URL) -> String? {
        var metadata = stat()
        guard lstat(url.path, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG else { return nil }
        return identity(metadata)
    }

    static func read(_ url: URL, stamp expected: String?, maximum: Int) throws -> Data {
        let descriptor = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard descriptor >= 0 else { throw ResourceError.unavailable }
        defer { close(descriptor) }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              expected == nil || expected == identity(metadata) else { throw ResourceError.unavailable }
        guard metadata.st_size <= maximum else { throw ResourceError.limit }
        var bytes = Data()
        var buffer = [UInt8](repeating: 0, count: 8192)
        while true {
            let count = Darwin.read(descriptor, &buffer, buffer.count)
            if count < 0 && errno == EINTR { continue }
            guard count >= 0 else { throw ResourceError.unavailable }
            if count == 0 { break }
            guard bytes.count + count <= maximum else { throw ResourceError.limit }
            bytes.append(contentsOf: buffer.prefix(count))
        }
        guard fstat(descriptor, &metadata) == 0, expected == nil || expected == identity(metadata) else { throw ResourceError.unavailable }
        return bytes
    }

    static func cleaned(_ text: String) -> String {
        text.replacingOccurrences(of: "[\\p{Cc}\\p{Cf}\\s]+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func decoded(_ data: Data) -> String? {
        if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) { return String(data: data, encoding: .utf16) }
        guard let text = String(data: data, encoding: .utf8), !text.contains("\0") else { return nil }
        return text.hasPrefix("\u{FEFF}") ? String(text.dropFirst()) : text
    }

    static func excerpts(_ entries: [(ResourceLocation, String)], minimumLetters: Int = 3,
                         partialReason: String? = nil, emptyReason: String = "empty", read: Int? = nil, total: Int? = nil) -> ResourceExtraction {
        let usable = entries.compactMap { location, raw -> (ResourceLocation, String)? in
            let text = String(cleaned(raw).prefix(1_100))
            guard text.unicodeScalars.lazy.filter({ CharacterSet.letters.contains($0) }).prefix(minimumLetters).count >= minimumLetters else { return nil }
            return (location, text)
        }
        guard !usable.isEmpty else { return failure(emptyReason) }
        let indexes = usable.count <= 12 ? Array(usable.indices) : (0..<12).map { $0 * (usable.count - 1) / 11 }
        let sample = indexes.map { index in ResourceSegment(id: "s\(index + 1)", location: usable[index].0, text: usable[index].1) }
        return ResourceExtraction(status: partialReason == nil ? .ready : .partial, reason: partialReason, segments: sample, read: read, total: total)
    }

    static func overview(_ segments: [ResourceSegment]) -> String? {
        guard let first = segments.first else { return nil }
        let tokenizer = NLTokenizer(unit: .sentence)
        var sentences: [String] = []
        var seen = Set<String>()
        for segment in segments {
            tokenizer.string = segment.text
            tokenizer.enumerateTokens(in: segment.text.startIndex..<segment.text.endIndex) { range, _ in
                let sentence = cleaned(String(segment.text[range]))
                let complete = sentence.last.map { ".!?。！？\"”".contains($0) } ?? false
                if (sentence.count >= 60 || complete && sentence.count >= 14),
                   sentence.unicodeScalars.lazy.filter({ CharacterSet.letters.contains($0) }).prefix(10).count == 10,
                   seen.insert(sentence).inserted {
                    sentences.append(sentence)
                }
                return true
            }
        }
        if sentences.isEmpty { sentences = [cleaned(first.text)] }
        let count = min(3, sentences.count)
        return (0..<count).map { index in
            let sentence = sentences[count == 1 ? 0 : index * (sentences.count - 1) / (count - 1)]
            return sentence.count <= 160 ? sentence : String(sentence.prefix(160)) + "…"
        }.joined(separator: "\n")
    }

    static func pdf(data: Data) -> ResourceExtraction {
        guard let document = PDFDocument(data: data), document.pageCount > 0 else { return failure("readFailed") }
        guard !document.isLocked else { return failure("encrypted") }
        let pageCount = document.pageCount
        var pages: [(ResourceLocation, String)] = [], ocrCount = 0
        for position in 0..<min(80, pageCount) {
            guard let page = document.page(at: position) else { continue }
            var text = cleaned(page.string ?? "")
            if text.count < 18 && ocrCount < 20 {
                ocrCount += 1
                if let recognized = recognize(page), recognized.count > text.count { text = recognized }
            }
            if text.unicodeScalars.contains(where: { CharacterSet.letters.contains($0) }) {
                pages.append((ResourceLocation(kind: "page", start: position + 1), text))
            }
        }
        return excerpts(pages, minimumLetters: 1, partialReason: pages.count == pageCount ? nil : "somePages",
                        read: pages.count, total: pageCount)
    }

    private static func recognize(_ page: PDFPage) -> String? {
        let size = page.bounds(for: .mediaBox).size
        guard size.width.isFinite, size.height.isFinite, size.width > 0, size.height > 0 else { return nil }
        let factor = 1440.0 / max(size.width, size.height)
        let image = page.thumbnail(of: CGSize(width: max(1, size.width * factor), height: max(1, size.height * factor)), for: .mediaBox)
        guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return nil }
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        let supported = (try? request.supportedRecognitionLanguages()) ?? []
        request.recognitionLanguages = ["zh-Hans", "en-US"].filter(supported.contains)
        request.usesLanguageCorrection = true
        guard (try? VNImageRequestHandler(cgImage: cgImage).perform([request])) != nil else { return nil }
        return cleaned((request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: " "))
    }

    private static func document(_ url: URL, stamp: String?) throws -> ResourceExtraction {
        let ext = url.pathExtension.lowercased()
        let paragraphs: [String]
        if ext == "docx" {
            guard self.stamp(url) == stamp else { throw ResourceError.unavailable }
            let output = try ResourceCommand.run("/usr/bin/unzip", ["-p", url.path, "word/document.xml"], maximum: 4 * 1024 * 1024, seconds: 10)
            guard self.stamp(url) == stamp, output.status == 0 else { throw ResourceError.unavailable }
            let reader = ResourceWordText()
            let parser = XMLParser(data: output.bytes)
            parser.shouldResolveExternalEntities = false
            parser.delegate = reader
            guard parser.parse() else { throw ResourceError.unavailable }
            paragraphs = reader.paragraphs
        } else {
            let data = try read(url, stamp: stamp, maximum: 2 * 1024 * 1024)
            let value: String?
            if ext == "rtf" {
                value = try? NSAttributedString(data: data, options: [.documentType: NSAttributedString.DocumentType.rtf], documentAttributes: nil).string
            } else { value = decoded(data) }
            guard let value else { return failure("encoding") }
            paragraphs = value.components(separatedBy: .newlines)
        }
        var entries: [(ResourceLocation, String)] = []
        var text = "", start = 1
        var skippedLongText = false
        for (index, line) in paragraphs.enumerated() {
            let paragraph = cleaned(line)
            if paragraph.isEmpty { continue }
            if !text.isEmpty && text.count + paragraph.count > 900 {
                entries.append((ResourceLocation(kind: "paragraph", start: start, end: index), text))
                text = ""
            }
            if text.isEmpty { start = index + 1 }
            if paragraph.count > 1_100 { skippedLongText = true }
            text += (text.isEmpty ? "" : " ") + String(paragraph.prefix(1_100))
            if entries.count >= 1500 { skippedLongText = true; break }
        }
        if !text.isEmpty { entries.append((ResourceLocation(kind: "paragraph", start: start, end: paragraphs.count), text)) }
        return excerpts(entries, partialReason: skippedLongText ? "sizeLimited" : nil)
    }

    static func captions(_ data: Data, within ranges: [ResourceLocation]? = nil) -> ResourceExtraction {
        guard let file = decoded(data) else { return failure("encoding") }
        let content = file.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        let time = #"(?m)^(\d{1,3}:)?(\d{2}):(\d{2})[,.](\d{3})[ \t]+-->[ \t]+(\d{1,3}:)?(\d{2}):(\d{2})[,.](\d{3})[^\n]*\n"#
        let regex = try! NSRegularExpression(pattern: time)
        var cues: [(ResourceLocation, String)] = []
        var incomplete = false
        for block in content.components(separatedBy: "\n\n").prefix(10_000) {
            let source = block as NSString
            guard let match = regex.firstMatch(in: block, range: NSRange(location: 0, length: source.length)) else {
                if block.contains("-->") { incomplete = true }
                continue
            }
            func integer(_ index: Int) -> Int {
                let range = match.range(at: index)
                return range.location == NSNotFound ? 0 : Int(source.substring(with: range).trimmingCharacters(in: CharacterSet(charactersIn: ":"))) ?? 0
            }
            let start = (integer(1) * 3600 + integer(2) * 60 + integer(3)) * 1000 + integer(4)
            let end = (integer(5) * 3600 + integer(6) * 60 + integer(7)) * 1000 + integer(8)
            guard start < end, integer(2) < 60, integer(3) < 60, integer(6) < 60, integer(7) < 60 else { incomplete = true; continue }
            let text = PublicResourceWeb.entities(source.substring(from: NSMaxRange(match.range)).replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression))
            let cue = cleaned(text)
            if cue.isEmpty { incomplete = true; continue }
            if let ranges, !ranges.contains(where: { start <= ($0.end ?? $0.start) && end >= $0.start }) { continue }
            if let last = cues.last, start >= last.0.start, start - (last.0.end ?? start) < 2500, end - last.0.start <= 30_000,
               last.1.count + cue.count < 1050 {
                cues[cues.count - 1] = (ResourceLocation(kind: "time", start: last.0.start, end: end), last.1 + " " + cue)
            } else { cues.append((ResourceLocation(kind: "time", start: start, end: end), cue)) }
        }
        let selected = ranges.map { ranges in cues.filter { cue in ranges.contains { cue.0.start <= ($0.end ?? $0.start) && (cue.0.end ?? cue.0.start) >= $0.start } } } ?? cues
        return excerpts(selected, partialReason: incomplete ? "someCaptions" : nil, emptyReason: "invalidCaptions")
    }
}

private final class LessonSVGRoot: NSObject, XMLParserDelegate {
    var root: String?
    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName: String?, attributes attributeDict: [String: String]) {
        if root == nil { root = elementName.lowercased().split(separator: ":").last.map(String.init) }
    }
}

private final class ResourceWordText: NSObject, XMLParserDelegate {
    private(set) var paragraphs: [String] = []
    private var buffer = "", collecting = false, paragraphDepth = 0
    func parser(_ parser: XMLParser, didStartElement name: String, namespaceURI: String?, qualifiedName: String?, attributes: [String: String]) {
        if name == "w:p" { paragraphDepth += 1 }
        if name == "w:t", paragraphDepth > 0 { collecting = true }
        if ["w:tab", "w:br"].contains(name), paragraphDepth > 0 { buffer += " " }
    }
    func parser(_ parser: XMLParser, foundCharacters text: String) {
        if collecting && buffer.count < 2_000 { buffer += String(text.prefix(2_000)) }
    }
    func parser(_ parser: XMLParser, didEndElement name: String, namespaceURI: String?, qualifiedName: String?) {
        if name == "w:t" { collecting = false }
        if name == "w:p" {
            paragraphDepth -= 1
            if !buffer.isEmpty { paragraphs.append(buffer); buffer = "" }
        }
    }
}

enum ResourceCommand {
    static func run(_ executable: String, _ arguments: [String], maximum: Int, seconds: Double,
                    continueWhile: (() -> Bool)? = nil) throws -> (bytes: Data, status: Int32) {
        let process = Process(), channel = Pipe()
        process.executableURL = URL(fileURLWithPath: executable)
        process.arguments = arguments
        process.environment = ["PATH": "/usr/bin:/bin", "LANG": "C"]
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = channel
        process.standardError = FileHandle.nullDevice
        try process.run()
        let timeout = DispatchSource.makeTimerSource(queue: .global(qos: .utility))
        let deadline = DispatchTime.now() + seconds
        if continueWhile == nil { timeout.schedule(deadline: deadline) }
        else { timeout.schedule(deadline: .now(), repeating: .milliseconds(250)) }
        timeout.setEventHandler {
            if (DispatchTime.now() >= deadline || continueWhile?() == false), process.isRunning {
                kill(process.processIdentifier, SIGKILL)
            }
        }
        timeout.resume()
        defer {
            timeout.cancel()
            if process.isRunning { kill(process.processIdentifier, SIGKILL); process.waitUntilExit() }
            try? channel.fileHandleForReading.close()
        }
        var data = Data()
        while let next = try channel.fileHandleForReading.read(upToCount: 8192), !next.isEmpty {
            guard data.count + next.count <= maximum else { throw ResourceError.limit }
            data.append(next)
        }
        process.waitUntilExit()
        return (data, process.terminationStatus)
    }
}
