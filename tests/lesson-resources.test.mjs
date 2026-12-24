import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {build} from 'esbuild';

test('lesson files, links and existing resources persist without parsing or affecting planning',
  {skip: process.platform !== 'darwin', timeout: 120_000}, async () => {
  await mkdir('tmp/checks/lesson-resources', {recursive: true});
  const run = await mkdtemp(resolve('tmp/checks/lesson-resources/native-'));
  const main = join(run, 'main.swift'), binary = join(run, 'lesson-resources');
  await writeFile(main, String.raw`import Foundation
import CoreFoundation
import PDFKit
import Cocoa
let base = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let phase = CommandLine.arguments[2]
let project = "proj_12345678-1234-4234-8234-123456789abc"
let other = "proj_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
let first = ResourceScope(routeId: "route_one", nodeId: "lesson_one")
let second = ResourceScope(routeId: "route_one", nodeId: "lesson_two")
let runtime = try RuntimeDirectory(url: base.appendingPathComponent("Runtime"))
final class Calls {
    let lock = NSLock()
    private var value = 0
    func add() { lock.lock();value += 1;lock.unlock() }
    var count: Int { lock.lock();defer { lock.unlock() };return value }
}
func check(_ condition: Bool) { precondition(condition) }
let calls = Calls()
func make() throws -> ResourceLibrary {
    try ResourceLibrary(runtime: runtime, project: { id in
        if ![project, other].contains(id) { throw ResourceError.unavailable }
    }, extract: { _ in
        calls.add()
        return ResourceExtraction(status: .ready, segments: [ResourceSegment(id: "s1",
            location: ResourceLocation(kind: "paragraph", start: 1), text: "A saved planning excerpt.")])
    })
}
let library = try make()
func ref(_ row: [String: Any]) -> ResourceSelection {
    ResourceSelection(id: row["id"] as! String, version: row["version"] as! String)
}
func testEditorMaterials(_ saved: ResourceSelection) throws {
    typealias Edit = [String: String]
    func edit(_ input: [Edit], projectID: String = project, links: [Edit] = [], commit: Bool = false,
              write: (() throws -> Void)? = nil) throws -> [Edit] {
        try library.editorMaterials(projectID, routeID: first.routeId, edits: input, links: links, commit: commit,
                                    attachment: { _ in throw ResourceError.invalid }, afterCommit: write)
    }
    func catalog() throws -> [[String: Any]] { try library.editorCatalog(project, routeID: first.routeId) }
    let rows = try catalog()
    let row = rows.first { ref($0) == saved }!
    check(Set(row.keys) == ["id", "version", "name", "status", "format", "segmentCount", "lessonIds"])
    check(Set(row["lessonIds"] as! [String]) == [first.nodeId, second.nodeId])
    check(try library.editorCatalog(project, routeID: "another").allSatisfy { ($0["lessonIds"] as! [String]).isEmpty })
    let add = ["action": "add", "kind": "lesson", "targetId": first.nodeId, "id": saved.id, "version": saved.version]
    check(try edit([add]).isEmpty) // A manually attached lesson file already covers the request.
    check((try? edit([add], projectID: other)) == nil)
    var excerpt = add
    excerpt["segmentId"] = "s2"
    check((try? edit([excerpt])) == nil)
    excerpt["segmentId"] = "s1"
    let segment = try edit([excerpt])[0]
    check(segment["name"] == "notes.txt" && segment["segmentId"] == "s1")
    var historical = segment
    historical["name"] = saved.id
    historical["origin"] = "ai"
    check(try edit([historical], commit: true)[0]["name"] == "notes.txt")
    var remove = add
    remove["action"] = "remove"
    let direct = try edit([remove])
    check(direct.count == 1 && direct[0]["direct"] == "yes")
    let pair = try edit([remove], links: [add])
    check(pair.count == 2 && pair[0]["direct"] == nil && pair[1]["direct"] == "yes")
    check(try library.list(project, scope: first).contains { ref($0) == saved })
    let link = ["action":"add", "kind":"lesson", "targetId":"lesson_new", "url":"https://example.org/docs"]
    for invalid in ["http://127.0.0.1/a", "file:///note.txt", "https://example.org:8080/path"] {
        var candidate = link
        candidate["url"] = invalid
        check((try? edit([candidate])) == nil)
    }
    var chapter = link
    chapter["kind"] = "chapter"
    chapter["targetId"] = "chapter_new"
    let proposed = try edit([link, link, chapter, remove])
    check(proposed.count == 3 && ref(proposed[0]) == ref(proposed[1]))
    check(try catalog().count == rows.count)
    // A failed route write must leave neither a new item nor a detached lesson.
    do {
        _ = try edit(proposed, commit: true) { throw ResourceError.storage }
        preconditionFailure("The route write failure was ignored")
    } catch ResourceError.storage {}
    check(try catalog().count == rows.count)
    check(try library.list(project, scope: first).contains { ref($0) == saved })
    let resolved = try edit(proposed, commit: true)
    check(resolved == proposed)
    let linked = try library.item(project, ref: ref(proposed[0]))
    check(linked.status == .attachment && !linked.planning && linked.lessons.isEmpty && linked.segments.isEmpty)
    check(try catalog().count == rows.count + 1)
    check(try !library.list(project, scope: first).contains { ref($0) == saved })
    check(try library.list(project, scope: second).contains { ref($0) == saved })
    check((try? edit(direct, commit: true)) == nil)
    var undo = direct[0]
    undo["action"] = "add"
    _ = try edit([undo], commit: true)
    check(try library.list(project, scope: first).contains { ref($0) == saved })
    var overflow = link
    overflow["targetId"] = first.nodeId
    do {
        _ = try edit([overflow], projectID: other)
        preconditionFailure("Editor ignored the existing 20 lesson links")
    } catch ResourceError.limit {}
    let local = base.appendingPathComponent("changing.txt")
    try Data("Before".utf8).write(to: local)
    let report = try library.addFiles(other, urls: [local], folder: false, scope: second)
    let version = ref((report["selected"] as! [[String: Any]])[0])
    var file = add
    file["id"] = version.id
    file["version"] = version.version
    do {
        _ = try edit([file], projectID: other)
        preconditionFailure("Editor ignored the existing 40 lesson files")
    } catch ResourceError.limit {}
    file["targetId"] = "lesson_new"
    let pending = try edit([file], projectID: other)
    try Data("After a revision".utf8).write(to: local)
    check((try? edit(pending, projectID: other, commit: true)) == nil)
    check(calls.count == 1)
}
if phase == "initial" {
    let urls = ["notes.txt", "unreadable.pdf", "audio.wav", "video.mov"].map { base.appendingPathComponent($0) }
    for url in urls { try Data("Original content, deliberately not decoded.".utf8).write(to: url) }
    let files = try library.addFiles(project, urls: urls, folder: false, scope: first)
    check(files["added"] as? Int == 4)
    let selectedFiles = files["selected"] as! [[String: Any]]
    check(selectedFiles.count == 4 && selectedFiles.allSatisfy { Set($0.keys) == ["id", "version"] })
    let links = try library.addLinks(project, text: "https://example.org/private\nhttps://example.org/offline\ninvalid", scope: first)
    check(links["added"] as? Int == 2 && links["invalidLines"] as? [Int] == [3])
    let rows = try library.list(project, scope: first)
    check(rows.count == 6 && calls.count == 0)
    for row in rows {
        let item = try library.item(project, ref: ref(row))
        check(item.status == .attachment && item.jobId == nil && item.reason == nil && item.segments.isEmpty && !item.planning)
        if !item.isLink { check(try ResourceExtractors.fileURL(item).path == item.origin) }
    }
    let repeated = try library.addFiles(project, urls: urls, folder: false, scope: first)
    check(repeated["duplicates"] as? Int == 4 && repeated["added"] as? Int == 0)
    check((repeated["selected"] as! [[String: Any]]).map(ref) == selectedFiles.map(ref))
    let saved = ref(rows[0])
    do {
        _ = try library.generationReferences(project, selections: [saved])
        preconditionFailure("Lesson attachment became a planning reference")
    } catch ResourceError.changed {}
    let reused = try library.addExisting(project, ref: saved, scope: second)
    let reusedAgain = try library.addExisting(project, ref: saved, scope: second)
    check(reused["added"] as? Int == 1 && reusedAgain["duplicates"] as? Int == 1 && calls.count == 0)
    try library.change(project, ref: saved, action: "detach", scope: first)
    check(try library.list(project, scope: first).count == 5)
    check(try library.list(project, scope: second).count == 1)
    check(FileManager.default.fileExists(atPath: urls[0].path))
    do {
        _ = try library.addExisting(other, ref: saved, scope: first)
        preconditionFailure("A foreign project reference was accepted")
    } catch ResourceError.unavailable {}

    let draft = try library.beginDraft(project)["id"] as! String
    _ = try library.addFiles(project, urls: [urls[0]], folder: false, scope: nil, draftID: draft)
    let deadline = Date().addingTimeInterval(5)
    while try library.item(project, ref: saved).status == .processing && Date() < deadline { Thread.sleep(forTimeInterval: 0.02) }
    let parsed = try library.item(project, ref: saved)
    check(parsed.status == .ready && !parsed.segments.isEmpty && calls.count == 1)
    _ = try library.finishDraft(project, id: draft, saveRefs: [saved])
    _ = try library.addExisting(project, ref: saved, scope: first)
    check(try library.generationReferences(project, selections: [saved]).count == 1)
    let retained = try library.item(project, ref: saved)
    check(calls.count == 1 && retained.segments.count == 1)

    // Import only formats the learning reader actually supports, irrespective
    // of the suffix for Unicode text and recognizable image data.
    let validation = ResourceScope(routeId: "route_one", nodeId: "validate_formats")
    let fixturesDir = base.appendingPathComponent("validation-fixtures")
    try FileManager.default.createDirectory(at: fixturesDir, withIntermediateDirectories: true)
    let chinese = "中文学习笔记，读取旧编码。\n"
    let gb = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
    let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=")!
    let mp4 = Data(base64Encoded: "AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMVbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAj90cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAG3bWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABYm1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAASJzdGJsAAAAvnN0c2QAAAAAAAAAAQAAAK5hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFUxhdmM2Mi4yOC4xMDIgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANGF2Y0MBZAAK/+EAF2dkAAqs2V7ARAAAAwAEAAADAAg8SJZYAQAGaOvjyyLA/fj4AAAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAABYoAAAAAAAAABhzdHRzAAAAAAAAAAEAAAABAABAAAAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAAUc3RzegAAAAAAAALFAAAAAQAAABRzdGNvAAAAAAAAAAEAAANFAAAAYnVkdGEAAABabWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAtaWxzdAAAACWpdG9vAAAAHWRhdGEAAAABAAAAAExhdmY2Mi4xMi4xMDIAAAAIZnJlZQAAAs1tZGF0AAACrQYF//+p3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NSByMzIyMiBiMzU2MDVhIC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyNSAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTEgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTEgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAQZYiEABX//vfJ78Cm69vfgQ==")!
    let samples: [(String, Data, String)] = [
        ("README", Data("中文 English README\n".utf8), "text/plain; charset=utf-8"),
        (".vimrc", Data("set number\n".utf8), "text/plain; charset=utf-8"),
        ("odd.unknown", Data("A line of useful text\n".utf8), "text/plain; charset=utf-8"),
        ("chapter.md", Data("# Markdown title\n".utf8), "text/markdown; charset=utf-8"),
        ("example.html", Data("<script>alert('inert source')</script>".utf8), "text/plain; charset=utf-8"),
        ("empty", Data(), "text/plain; charset=utf-8"),
        ("utf16.src", Data([0xff, 0xfe]) + chinese.data(using: .utf16LittleEndian)!, "text/plain; charset=utf-16le"),
        ("utf16-nobom.src", "UTF-16 code file\n".data(using: .utf16BigEndian)!, "text/plain; charset=utf-16be"),
        ("utf32.src", Data([0, 0, 0xfe, 0xff]) + chinese.data(using: .utf32BigEndian)!, "text/plain; charset=utf-32be"),
        ("gb.txt", chinese.data(using: gb)!, "text/plain; charset=gb18030"),
        ("western.txt", "café déjà vu\n".data(using: .windowsCP1252)!, "text/plain; charset=windows-1252"),
        ("image.without-suffix", png, "image/png"),
        ("vector.svg", Data("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"><rect width=\"10\" height=\"10\"/></svg>".utf8), "image/svg+xml"),
        ("learning.mp4", mp4, "video/mp4")
    ]
    for (name, bytes, _) in samples { try bytes.write(to: fixturesDir.appendingPathComponent(name)) }
    let pdf = PDFDocument()
    let image = NSImage(data: png)!
    if let page = PDFPage(image: image) { pdf.insert(page, at: 0) }
    let pdfURL = fixturesDir.appendingPathComponent("learning.pdf")
    check(pdf.write(to: pdfURL))
    // One second of 8kHz unsigned mono PCM, with little-endian RIFF headers.
    let wavURL = fixturesDir.appendingPathComponent("learning.wav")
    let pcm = Data(repeating: 128, count: 8000)
    func little(_ value: Int, _ width: Int) -> Data { Data((0..<width).map { UInt8((value >> (8 * $0)) & 0xff) }) }
    var wav = Data("RIFF".utf8) + little(pcm.count + 36, 4) + Data("WAVEfmt ".utf8) + little(16, 4)
    wav += little(1, 2) + little(1, 2) + little(8000, 4) + little(8000, 4) + little(1, 2) + little(8, 2)
    wav += Data("data".utf8) + little(pcm.count, 4) + pcm
    try wav.write(to: wavURL)
    let rejected = ["archive.docx", "disguised.txt", "payload.bin", "movie.avi"]
    let binaries: [Data] = [
        Data([0x50, 0x4b, 0x03, 0x04, 0, 0]),
        Data([0, 0xe1, 0xff, 0, 0x02, 0x1b, 0x20, 0x99]),
        Data([0x81, 0x81, 0x81, 0x81]),
        Data("RIFF".utf8) + Data([0x7f, 0, 0, 0]) + Data("AVI ".utf8) + Data([0, 0, 0, 0])
    ]
    for (name, bytes) in zip(rejected, binaries) { try bytes.write(to: fixturesDir.appendingPathComponent(name)) }
    let mixedURLs = samples.map { fixturesDir.appendingPathComponent($0.0) } + [pdfURL, wavURL] + rejected.map { fixturesDir.appendingPathComponent($0) }
    let mixed = try library.addFiles(project, urls: mixedURLs, folder: false, scope: validation)
    precondition(mixed["added"] as? Int == samples.count + 2, "mixed classification: \(mixed)")
    check(mixed["unsupportedFiles"] as? [String] == rejected)
    check(mixed["skipped"] as? Int == 0)
    let validated = try library.list(project, scope: validation)
    check(validated.count == samples.count + 2)
    for (name, _, mime) in samples {
        precondition(validated.first(where: { $0["name"] as? String == name })?["mimeType"] as? String == mime, "Incorrect MIME for \(name): \(validated.first(where: { $0["name"] as? String == name }) ?? [:])")
    }
    check(validated.first(where: { $0["name"] as? String == "learning.pdf" })?["mimeType"] as? String == "application/pdf")
    check(validated.first(where: { $0["name"] as? String == "learning.wav" })?["mimeType"] as? String == "audio/wav")
    let oneImage = try library.addFiles(project, urls: [fixturesDir.appendingPathComponent("image.without-suffix")], folder: false, scope: validation, fileKind: "singleImage")
    check(oneImage["duplicates"] as? Int == 1)
    let wrongKind = try library.addFiles(project, urls: [fixturesDir.appendingPathComponent("README")], folder: false, scope: validation, fileKind: "image")
    check(wrongKind["unsupportedFiles"] as? [String] == ["README"])
    check((wrongKind["selected"] as? [[String: Any]])?.isEmpty == true)
    do {
        _ = try library.addFiles(project, urls: [fixturesDir.appendingPathComponent("image.without-suffix"),fixturesDir.appendingPathComponent("vector.svg")], folder: false, scope: validation, fileKind: "singleImage")
        preconditionFailure("singleImage accepted multiple originals")
    } catch ResourceError.invalid {}
    // Planning can keep unsupported originals; only new lesson attachments
    // reject unsupported formats. Existing unrelated planning is unchanged.
    let oldPlanning = try library.addFiles(other, urls: [fixturesDir.appendingPathComponent("archive.docx")], folder: false, scope: nil)
    check(oldPlanning["added"] as? Int == 1)
    let oldRef = ref(try library.list(other, scope: nil).first(where: { $0["name"] as? String == "archive.docx" })!)
    let cannotAttach = try library.addExisting(other, ref: oldRef, scope: validation)
    check(cannotAttach["unsupportedFiles"] as? [String] == ["archive.docx"])
    check(try library.list(other, scope: validation).isEmpty)
    check(calls.count == 1)

    let many = try (1...41).map { index -> URL in
        let url = base.appendingPathComponent("file-\(index).txt")
        try Data("Attachment \(index)".utf8).write(to: url)
        return url
    }
    let cappedFiles = try library.addFiles(other, urls: many, folder: false, scope: first)
    let cappedLinks = try library.addLinks(other, text: (1...21).map { "https://example.org/\($0)" }.joined(separator: "\n"), scope: first)
    check(cappedFiles["added"] as? Int == 40 && cappedFiles["overLimit"] as? Int == 1)
    check((cappedFiles["selected"] as? [[String: Any]])?.count == 40)
    check(cappedLinks["added"] as? Int == 20 && cappedLinks["overLimit"] as? Int == 1)
    let overflow = try library.addExisting(other, ref: ref(try library.list(other, scope: first)[0]), scope: second)
    check(overflow["added"] as? Int == 1 && calls.count == 1)
    check(try library.list(other, scope: first).count == 60)
    try testEditorMaterials(saved)
} else {
    let secondRows = try library.list(project, scope: second)
    check(secondRows.count == 1)
    let saved = try library.item(project, ref: ref(secondRows[0]))
    check(saved.status == .ready && saved.planning && saved.segments.count == 1)
    let firstRows = try library.list(project, scope: first)
    check(firstRows.count == 6)
    check(firstRows.filter { $0["status"] as? String == "attachment" }.count == 5)
    check(try library.list(other, scope: first).allSatisfy { $0["status"] as? String == "attachment" })
    check(try library.parsePending(project) == 0)
    Thread.sleep(forTimeInterval: 0.1)
    check(calls.count == 0)
}
print("PASS " + phase)
`);
  const native = ['RuntimeDirectory', 'ResourceLibrary', 'ResourceExtractors', 'PublicResourceWeb', 'ResourceMedia', 'ResourceWhisper'];
  const compile = spawnSync('/usr/bin/swiftc', ['-module-cache-path', 'tmp/cache/swift',
    ...native.map(file => 'apps/macos/' + file + '.swift'), main, '-o', binary], {encoding: 'utf8', timeout: 90_000});
  assert.equal(compile.status, 0, compile.error?.message ?? compile.stderr);
  for (const phase of ['initial', 'reopen']) {
    const result = spawnSync(binary, [run, phase], {encoding: 'utf8', timeout: 10_000});
    assert.equal(result.status, 0, result.error?.message ?? result.stderr + result.stdout);
    assert.equal(result.stdout.trim(), 'PASS ' + phase);
  }
});

test('lesson resource dialog offers all three sources without parsing controls', async () => {
  await mkdir('tmp/checks/lesson-resources', {recursive: true});
  const run = await mkdtemp(resolve('tmp/checks/lesson-resources/ui-')), bundle = join(run, 'ui.mjs');
  await build({stdin: {contents: `export {default as Dialog} from './apps/local-ui/src/components/ResourceDialog.tsx';export {renderToStaticMarkup} from 'react-dom/server';export {createElement} from 'react';`, resolveDir: process.cwd(), loader: 'tsx'},
    bundle: true, platform: 'node', format: 'esm', packages: 'external', loader: {'.css': 'empty'},
    define: {'import.meta.env.BASE_URL': '"/vibe-improve/"'}, outfile: bundle});
  const {Dialog, renderToStaticMarkup, createElement} = await import(pathToFileURL(bundle).href);
  const item = {id: 'file', version: 'one', name: 'Personal notes.pdf', format: 'pdf', status: 'attachment', planning: false, removed: false, segmentCount: 0, lessonCount: 1};
  const list = {items: [item], enabled: true, loaded: true, refresh: async () => [item], limits: {lessonFiles: 40, lessonLinks: 20}};
  for (const language of ['zh-CN', 'en']) {
    const html = renderToStaticMarkup(createElement(Dialog, {projectId: 'test', scope: {routeId: 'route', nodeId: 'node'}, language,
      list, onChooseLibrary() {}, onClose() {}}));
    assert.match(html, /Personal notes.pdf/);
    for (const label of language === 'en' ? ['Add files', 'Add links', 'Add from project', 'Open original', 'Remove']
      : ['添加文件', '添加链接', '从项目资料库添加', '打开原件', '移除']) assert.ok(html.includes(label), label);
    assert.doesNotMatch(html, /解析结果|本机转写|待解析|Parse result|Transcribe locally|Pending/);
  }
});
