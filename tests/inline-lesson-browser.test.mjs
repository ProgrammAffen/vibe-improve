import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('inline browsing clips to the notebook viewport without resizing the webpage', {
  skip: process.platform !== 'darwin', timeout: 60_000,
}, async () => {
  const scratch = resolve('tmp/checks/inline-lesson-browser');
  await mkdir(scratch, {recursive: true});
  const run = await mkdtemp(join(scratch, 'geometry-'));
  const main = join(run, 'main.swift');
  await writeFile(main, `import Cocoa
import QuartzCore
let host = CGRect(x: 0, y: 0, width: 600, height: 400)
let frame = ["x": 100, "y": 40, "width": 400, "height": 480]
let visible = ["x": 100, "y": 160, "width": 400, "height": 280]
let viewport = ["width": 1200, "height": 800]
func geometry(clip: [String:Int]) -> [String:Any] { ["frame": frame, "clip": clip, "viewport": viewport] }
let placement = InlineBrowserPlacement(geometry(clip: visible))!
let layout = placement.layout(in: host)!
precondition(layout.container == CGRect(x: 50, y: 180, width: 200, height: 140))
precondition(layout.page == CGRect(x: 0, y: -40, width: 200, height: 240))
precondition(layout.regions == [CGRect(x: 0, y: 0, width: 200, height: 140)] && layout.interactive)

var popup = geometry(clip: visible)
popup["occlusions"] = [
    ["x": 100, "y": 100, "width": 100, "height": 140],
    ["x": 150, "y": 200, "width": 150, "height": 100],
]
popup["interactive"] = true
let popupPlacement = InlineBrowserPlacement(popup)!
let popupLayout = popupPlacement.layout(in: host)!
precondition(popupLayout.container == layout.container && popupLayout.page == layout.page,
             "Opening a menu must not hide or resize the live page")
precondition(popupLayout.regions.reduce(0) { $0 + $1.width * $1.height } == 22_750,
             "Overlapping popup rectangles must subtract their union, not expose the overlap")
precondition(!popupLayout.regions.contains { $0.contains(CGPoint(x: 30, y: 110)) })
precondition(popupLayout.regions.contains { $0.contains(CGPoint(x: 180, y: 110)) })
let flipped = popupPlacement.layout(in: host, hostIsFlipped: true)!
precondition(flipped.container == CGRect(x: 50, y: 80, width: 200, height: 140))
precondition(flipped.regions == popupLayout.regions, "Cut-outs must use local unflipped native geometry")

// Exercise the actual visible-region and hit-test implementation on synthetic
// layer-backed native views. No website loads or user library data are used.
let root = NSView(frame: host)
let native = InlineBrowserClipView(frame: popupLayout.container)
native.wantsLayer = true
root.addSubview(native)
native.present(regions: popupLayout.regions, interactive: popupLayout.interactive)
let nativeMask = native.layer?.mask as? CAShapeLayer
precondition(nativeMask?.path?.contains(CGPoint(x: 180, y: 110)) == true)
precondition(nativeMask?.path?.contains(CGPoint(x: 30, y: 110)) == false)
precondition(native.hitTest(CGPoint(x: 80, y: 290)) == nil,
             "The notebook owns the popup's hit region")
precondition(native.acceptsHit(at: CGPoint(x: 180, y: 110)) == true)
native.present(regions: popupLayout.regions, interactive: false)
precondition(native.layer?.mask === nativeMask, "Click-away must not blank or recapture the live page")
precondition(native.hitTest(CGPoint(x: 230, y: 290)) == nil,
             "Clicking outside an open menu dismisses it instead of activating the webpage")
native.present(regions: layout.regions, interactive: true)
precondition(native.layer?.mask == nil && native.acceptsHit(at: CGPoint(x: 30, y: 110)),
             "Normal reading and pointer interaction resume on closing the menu")

popup["occlusions"] = [visible]
precondition(InlineBrowserPlacement(popup)?.layout(in: host) == nil,
             "A fully covered page has no visible native surface")
popup["occlusions"] = Array(repeating: visible, count: 17)
precondition(InlineBrowserPlacement(popup) == nil)
popup["occlusions"] = [["x": 100, "y": 100, "width": -1, "height": 100]]
precondition(InlineBrowserPlacement(popup) == nil)
popup["occlusions"] = []
popup["interactive"] = NSNumber(value: 1)
precondition(InlineBrowserPlacement(popup) == nil, "Reject an untyped interaction flag")

let outOfBounds = InlineBrowserPlacement(geometry(clip: ["x": 900, "y": 40, "width": 200, "height": 100]))!
precondition(outOfBounds.layout(in: host) == nil, "Do not draw a preview outside its webpage card")
let hidden = InlineBrowserPlacement(geometry(clip: ["x": 0, "y": 0, "width": 0, "height": 0]))!
precondition(hidden.layout(in: host) == nil, "Hidden cards must release the native hit area")
var invalid = geometry(clip: visible)
invalid["viewport"] = ["width": 0, "height": 800]
precondition(InlineBrowserPlacement(invalid) == nil)
invalid["viewport"] = ["width": true, "height": 800] as [String:Any]
precondition(InlineBrowserPlacement(invalid) == nil)

let legacy: [String:Any] = ["id": UUID().uuidString, "language": "en", "notes": [[String:Any]]()]
precondition(InlinePageAnnotations.Configuration(legacy)?.canQuote == false)
var quoting = legacy
quoting["canQuote"] = true
precondition(InlinePageAnnotations.Configuration(quoting)?.canQuote == true)
quoting["canQuote"] = NSNumber(value: 1)
precondition(InlinePageAnnotations.Configuration(quoting) == nil)
`);
  const executable = join(run, 'inline-lesson-browser');
  const sources = ['apps/macos/BrowserAddress.swift', 'apps/macos/InlineLessonBrowser.swift', 'apps/macos/InlinePageAnnotations.swift'];
  const compile = spawnSync('/usr/bin/swiftc', ['-module-cache-path', 'tmp/cache/swift', '-framework', 'Cocoa', '-framework', 'WebKit',
    ...sources, main, '-o', executable], {encoding: 'utf8'});
  assert.equal(compile.status, 0, compile.stderr);
  const result = spawnSync(executable, [], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
});
