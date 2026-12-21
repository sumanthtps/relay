import AppKit
import AVFoundation
import ScreenCaptureKit
import Speech

struct Failure: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}
func emit(_ line: String) {
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
}

@available(macOS 26.0, *)
final class Channel: @unchecked Sendable {
    let module: SpeechTranscriber
    let analyzer: SpeechAnalyzer
    let format: AVAudioFormat
    let input = AsyncStream<AnalyzerInput>.makeStream(bufferingPolicy: .bufferingNewest(256))
    var output: Task<Void, Error>?
    var converter: AVAudioConverter?

    init(_ name: String, install: Bool = true) async throws {
        let locale = await SpeechTranscriber.supportedLocale(equivalentTo: .current)
                ?? Locale(identifier:"en-US")
        let speech = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [], attributeOptions: [])
        if let request = try await AssetInventory.assetInstallationRequest(supporting: [speech]) {
            guard install else {throw Failure("Install the system speech language before running the offline clip test.")}
            try await request.downloadAndInstall()
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [speech]) else {
            throw Failure("Speech format unavailable")
        }
        self.format = format
        module = speech
        analyzer = SpeechAnalyzer(modules: [speech])
        output = Task {
            for try await result in speech.results {
                if result.isFinal { emit(name + ": " + String(result.text.characters)) }
            }
        }
        try await analyzer.start(inputSequence: input.stream)
    }
    func receive(_ buffer: AVAudioPCMBuffer) {
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: format)
        }
        let size = Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate
        guard let converter, let converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(size.rounded(.up))+32) else { return }
        var used = false
        var error: NSError?
        _ = converter.convert(to: converted, error: &error) { _, status in
            if used { status.pointee = .noDataNow; return nil }
            used = true
            status.pointee = .haveData
            return buffer
        }
        if converted.frameLength > 0 { input.continuation.yield(AnalyzerInput(buffer: converted)) }
    }
    func finish() async throws {
        input.continuation.finish()
        try await analyzer.finalizeAndFinishThroughEndOfInput()
        try await output?.value
    }
}

@available(macOS 26.0, *)
final class CallAudio: NSObject, SCStreamOutput, SCStreamDelegate {
    let channel: Channel
    let stop: AsyncStream<Void>.Continuation
    init(_ channel: Channel, _ stop: AsyncStream<Void>.Continuation) {
        self.channel = channel
        self.stop = stop
    }
    func stream(_ stream: SCStream, didStopWithError error: any Error) { stop.finish() }
    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .audio, sample.isValid, let desc = sample.formatDescription else {return}
              let format = AVAudioFormat(cmAudioFormatDescription: desc)
              guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(sample.numSamples)) else {return}
        buffer.frameLength = buffer.frameCapacity
        if CMSampleBufferCopyPCMDataIntoAudioBufferList(sample, at: 0, frameCount: Int32(sample.numSamples), into: buffer.mutableAudioBufferList) == noErr {
            channel.receive(buffer)
        }
    }
}

@available(macOS 26.0, *)
func listen(_ pid: Int32) async throws {
    guard await AVCaptureDevice.requestAccess(for: .audio) else { throw Failure("Allow microphone access in System Settings.") }
    let mic = try await Channel("You")
    let stop = AsyncStream<Void>.makeStream()
    var stream: SCStream?
    var output: CallAudio?
    if pid > 0 {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        guard let app = content.applications.first(where: {$0.processID == pid}), let display = content.displays.first else {throw Failure("Meeting app unavailable")}
        let filter = SCContentFilter(display: display, including: [app], exceptingWindows: [])
        let config = SCStreamConfiguration()
        config.capturesAudio = true
        config.channelCount = 1
        let audio = CallAudio(try await Channel("Others"),stop.continuation)
        output = audio
        let capture = SCStream(filter: filter, configuration: config, delegate: audio)
        try capture.addStreamOutput(audio, type: .audio, sampleHandlerQueue: DispatchQueue(label: "dia.call"))
        try await capture.startCapture()
        stream = capture
        Task {
            while NSRunningApplication(processIdentifier: pid)?.isTerminated == false {
                try? await Task.sleep(for: .seconds(2))
            }
            stop.continuation.finish()
        }
    }
    let engine = AVAudioEngine()
    let node = engine.inputNode
    guard node.outputFormat(forBus: 0).channelCount > 0 else {throw Failure("No microphone found")}
    node.installTap(onBus: 0, bufferSize: 4096, format: nil) { buffer, _ in mic.receive(buffer) }
    try engine.start()
    emit("READY")
    DispatchQueue.global().async { _ = readLine(); stop.continuation.finish() }
    for await _ in stop.stream {}
    engine.stop()
    node.removeTap(onBus: 0)
    try? await stream?.stopCapture()
    try await mic.finish()
    try await output?.channel.finish()
}

struct Action: Decodable {
    let window: UInt32
    let display: UInt32?
    let kind: String
    let x, y: Double
    let x2, y2: Double?
    let value: String
    let locateKind: String?
    let expectedX, expectedY: Double?
    let ownerPID: Int32?
}
let keyCodes: [String:CGKeyCode] = [
    "a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,
    "1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,
    "i":34,"p":35,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,"`":50,
    "return":36,"enter":36,"tab":48,"space":49,"delete":51,"backspace":51,"escape":53,"esc":53,"forwarddelete":117,
    "home":115,"end":119,"pageup":116,"pagedown":121,"left":123,"right":124,"down":125,"up":126,
    "f1":122,"f2":120,"f3":99,"f4":118,"f5":96,"f6":97,"f7":98,"f8":100,"f9":101,"f10":109,"f11":103,"f12":111
]
func combo(_ text: String) throws -> (CGKeyCode, CGEventFlags) {
    var flags: CGEventFlags = []
    var key: CGKeyCode?
    for raw in text.lowercased().split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces) }) {
        switch raw {
        case "cmd","command","meta": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt","option","opt": flags.insert(.maskAlternate)
        case "ctrl","control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        default:
            guard let k = keyCodes[raw] else { throw Failure("Unknown key: \(raw)") }
            key = k
        }
    }
    guard let key else { throw Failure("No key in \(text)") }
    return (key, flags)
}
func post(_ e: CGEvent?, _ pid: pid_t?) {
    if let pid { e?.postToPid(pid) } else { e?.post(tap: .cghidEventTap) }
}
func mouse(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 1, pid: pid_t?) {
    let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button)
    e?.setIntegerValueField(.mouseEventClickState, value: clicks)
    post(e, pid)
}
func snap(_ p: CGPoint, within frame: CGRect, pid: pid_t?) -> CGPoint {
    var hit: AXUIElement?
    guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(p.x), Float(p.y), &hit) == .success, var el = hit else { return p }
    if let pid { var owner: pid_t = 0; if AXUIElementGetPid(el, &owner) != .success || owner != pid { return p } }
    let clickable: Set<String> = ["AXButton","AXLink","AXCheckBox","AXRadioButton","AXPopUpButton","AXMenuItem","AXMenuBarItem","AXTextField","AXTextArea","AXComboBox","AXTab","AXCell","AXImage","AXStaticText","AXDisclosureTriangle","AXSlider","AXSearchField"]
    var matched = false
    for _ in 0..<3 {
        var role: CFTypeRef?
        AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &role)
        if let r = role as? String, clickable.contains(r) { matched = true; break }
        var parent: CFTypeRef?
        guard AXUIElementCopyAttributeValue(el, kAXParentAttribute as CFString, &parent) == .success, let par = parent else { break }
        guard CFGetTypeID(par) == AXUIElementGetTypeID() else { break }
        el = par as! AXUIElement
    }
    guard matched else { return p }
    var posRef: CFTypeRef?, sizeRef: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, kAXPositionAttribute as CFString, &posRef) == .success,
          AXUIElementCopyAttributeValue(el, kAXSizeAttribute as CFString, &sizeRef) == .success else { return p }
    var pos = CGPoint.zero, size = CGSize.zero
    guard let pr = posRef, let sr = sizeRef, CFGetTypeID(pr) == AXValueGetTypeID(), CFGetTypeID(sr) == AXValueGetTypeID() else { return p }
    AXValueGetValue(pr as! AXValue, .cgPoint, &pos)
    AXValueGetValue(sr as! AXValue, .cgSize, &size)
    let box = CGRect(origin: pos, size: size)
    guard box.contains(p), size.width > 2, size.height > 2, size.width < frame.width * 0.5, size.height < frame.height * 0.3 else { return p }
    let center = CGPoint(x: box.midX, y: box.midY)
    return frame.contains(center) && hypot(center.x-p.x,center.y-p.y) < 24 ? center : p
}
func visibleWindows() -> [[String: Any]] {
    (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
}
func windowAt(_ p: CGPoint) -> [String: Any]? {
    visibleWindows().first { w in
        guard w["kCGWindowLayer"] as? Int == 0,
              let bounds = w["kCGWindowBounds"] as? [String: Double],
              let x = bounds["X"], let y = bounds["Y"], let width = bounds["Width"], let height = bounds["Height"] else { return false }
        return CGRect(x:x,y:y,width:width,height:height).contains(p)
    }
}
func activate(_ app: NSRunningApplication) throws {
    if !app.isActive {
        app.activate(options: [])
        for _ in 0..<25 {
            if app.isActive { break }
            Thread.sleep(forTimeInterval: 0.03)
        }
        guard app.isActive else { throw Failure("Bring the target app to the front and retry.") }
    }
}
func control() throws {
    let a = try JSONDecoder().decode(Action.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard (0..<1).contains(a.x), (0..<1).contains(a.y) else { throw Failure("Position outside the shared area.") }
    var frame: CGRect
    var pid: pid_t? = nil
    var app: NSRunningApplication? = nil
    if let display = a.display {
        frame = CGDisplayBounds(display)
        guard frame.width > 0 else { throw Failure("That display is no longer connected.") }
    } else {
        guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as? [[String:Any]],
              let window = list.first(where: { $0["kCGWindowNumber"] as? UInt32 == a.window }),
              let owner = window["kCGWindowOwnerPID"] as? Int32, let running = NSRunningApplication(processIdentifier: owner),
              let b = window["kCGWindowBounds"] as? [String:Double], let x=b["X"],let y=b["Y"],let w=b["Width"],let h=b["Height"] else {throw Failure("Select a visible window again.")}
        if a.kind == "owner" { emit(String(owner)); return }
        if let expected = a.ownerPID, expected != owner { throw Failure("Window owner changed. Share it again.") }
        frame = CGRect(x: x, y: y, width: w, height: h)
        pid = owner
        app = running
    }
    let at = { (fx: Double, fy: Double) in CGPoint(x: frame.minX + frame.width * fx, y: frame.minY + frame.height * fy) }
    var point = at(a.x, a.y)
    if a.kind == "point" || a.kind == "locate" {
        let useSnap = a.kind == "point" || (a.locateKind.map { ["click", "double_click", "right_click"].contains($0) } ?? true)
        if useSnap && AXIsProcessTrusted() { point = snap(point, within: frame, pid: pid) }
        emit("[\(point.x),\(point.y)]")
        return
    }
    guard AXIsProcessTrusted() else { throw Failure("Allow Accessibility for Thunder in System Settings.") }
    let clicking = ["click", "double_click", "right_click"].contains(a.kind)
    if let app {
        try activate(app)
        // Activating a process can raise a different document belonging to that process.
        if clicking || a.kind == "drag" || a.kind == "scroll" {
            guard windowAt(point)?["kCGWindowNumber"] as? UInt32 == a.window else {
                throw Failure("The selected window is covered. Bring it forward and retry.")
            }
        } else if ["key","type"].contains(a.kind) {
            let frontWindow = visibleWindows().first { $0["kCGWindowOwnerPID"] as? Int32 == pid && $0["kCGWindowLayer"] as? Int == 0 }
            guard frontWindow?["kCGWindowNumber"] as? UInt32 == a.window else { throw Failure("Focus the shared window first.") }
        }
    } else if clicking, let w = windowAt(point), let owner = w["kCGWindowOwnerPID"] as? Int32,
              owner != getppid(), let running = NSRunningApplication(processIdentifier:owner), running.activationPolicy == .regular {
        // The first click on an inactive app can be consumed solely to activate it.
        var hit: AXUIElement?
        var hitPID: pid_t = 0
        if AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success,
           let hit, AXUIElementGetPid(hit, &hitPID) == .success, hitPID == owner {
            try activate(running)
            guard windowAt(point)?["kCGWindowNumber"] as? UInt32 == w["kCGWindowNumber"] as? UInt32 else {
                throw Failure("The window moved. Retry with a fresh view.")
            }
        }
    }
    if clicking { point = snap(point, within: frame, pid: pid) }
    if let x = a.expectedX, let y = a.expectedY, hypot(point.x - x, point.y - y) > 6 {
        throw Failure("The target moved after review. Ask Dia for a fresh suggestion.")
    }
    let target: pid_t? = a.display == nil ? pid : nil
    let me = getppid()
    let front = NSWorkspace.shared.frontmostApplication?.processIdentifier
    if ["key", "type"].contains(a.kind), a.display != nil, front == me {
        throw Failure("Thunder is in front. Click the app you want first.")
    }
    if a.kind == "key" {
        let v = a.value.lowercased().replacingOccurrences(of: " ", with: "")
        let blocked = ["ctrl+cmd+q","cmd+ctrl+q","cmd+shift+q","cmd+option+esc","cmd+alt+esc","cmd+option+escape","cmd+alt+escape","ctrl+cmd+power"]
        if blocked.contains(v) { throw Failure("Dia does not lock, log out or force quit.") }
        if ["cmd+q","cmd+w","cmd+h","cmd+m"].contains(v), front == me { throw Failure("That shortcut would close Thunder.") }
    }
    switch a.kind {
    case "move":
        mouse(.mouseMoved, point, pid: nil)
    case "click", "double_click", "right_click":
        mouse(.mouseMoved, point, pid: nil)
        Thread.sleep(forTimeInterval: 0.05)
        if a.kind == "right_click" {
            mouse(.rightMouseDown, point, .right, pid: target); Thread.sleep(forTimeInterval: 0.035); mouse(.rightMouseUp, point, .right, pid: target)
        } else {
            for n in 1...(a.kind == "double_click" ? 2 : 1) {
                mouse(.leftMouseDown, point, clicks: Int64(n), pid: target); Thread.sleep(forTimeInterval: 0.035); mouse(.leftMouseUp, point, clicks: Int64(n), pid: target)
                Thread.sleep(forTimeInterval: 0.06)
            }
        }
    case "drag":
        guard let x2 = a.x2, let y2 = a.y2, (0..<1).contains(x2), (0..<1).contains(y2) else { throw Failure("Drag needs an end point.") }
        let end = at(x2, y2)
        mouse(.mouseMoved, point, pid: nil)
        mouse(.leftMouseDown, point, pid: nil)
        for i in 1...20 {
            let t = Double(i) / 20
            mouse(.leftMouseDragged, CGPoint(x: point.x + (end.x - point.x) * t, y: point.y + (end.y - point.y) * t), pid: nil)
            Thread.sleep(forTimeInterval: 0.015)
        }
        mouse(.leftMouseUp, end, pid: nil)
    case "scroll":
        mouse(.mouseMoved, point, pid: nil)
        let parts = a.value.lowercased().split(separator: " ")
        let dir = parts.first.map(String.init) ?? "down"
        let amount = Int32(parts.dropFirst().first.flatMap { Int32($0) } ?? 6)
        let dy: Int32 = dir == "up" ? amount : dir == "down" ? -amount : 0
        let dx: Int32 = dir == "left" ? amount : dir == "right" ? -amount : 0
        post(CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dy, wheel2: dx, wheel3: 0), target)
    case "key":
        let (code, flags) = try combo(a.value)
        for down in [true, false] {
            let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
            e?.flags = flags
            post(e, target)
        }
    case "type":
        do {
            var focused: CFTypeRef?
            if AXUIElementCopyAttributeValue(AXUIElementCreateSystemWide(), kAXFocusedUIElementAttribute as CFString, &focused) == .success, let f = focused, CFGetTypeID(f) == AXUIElementGetTypeID() {
                var sub: CFTypeRef?
                AXUIElementCopyAttributeValue(f as! AXUIElement, kAXSubroleAttribute as CFString, &sub)
                if (sub as? String) == "AXSecureTextField" { throw Failure("SECURE_FIELD") }
            }
        }
        guard let front else { throw Failure("Focus the input first.") }
        let initial = NSEvent.mouseLocation
        for ch in a.value {
            let cursor = NSEvent.mouseLocation
            guard hypot(cursor.x-initial.x,cursor.y-initial.y) < 6 else {throw Failure("Typing stopped when the pointer moved.")}
            guard NSWorkspace.shared.frontmostApplication?.processIdentifier == front else { throw Failure("Typing stopped because focus changed.") }
            let units = Array(String(ch).utf16)
            for down in [true,false] {
                let e = CGEvent(keyboardEventSource:nil,virtualKey:0,keyDown:down)
                e?.flags = []
                e?.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)
                post(e, target)
            }
            Thread.sleep(forTimeInterval: 0.006)
        }
    default:
        throw Failure("Unknown action")
    }
}
@main struct DiaListen {
    static func main() async {
        do {
            let mode = CommandLine.arguments.dropFirst().first
            if #available(macOS 26.0,*), mode == "clip", CommandLine.arguments.count == 3 {
                let file = try AVAudioFile(forReading: URL(fileURLWithPath: CommandLine.arguments[2]))
                let channel = try await Channel("Clip", install: false)
                while file.framePosition < file.length {
                    guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else {throw Failure("Invalid clip")}
                    try file.read(into: buffer)
                    if buffer.frameLength == 0 {break}
                    channel.receive(buffer)
                }
                try await channel.finish()
                return
            }
            if mode == "control" {try control();return}
            if mode == "apps" {
                let apps = NSWorkspace.shared.runningApplications.filter {$0.activationPolicy == .regular}.map {["name":$0.localizedName ?? "App","pid":String($0.processIdentifier)]}
                FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject:apps))
                return
            }
            guard #available(macOS 26.0,*),let mode,let pid=Int32(mode),pid>=0 else {throw Failure("Speech requires macOS 26 or later.")}
            try await listen(pid)
        } catch {
            FileHandle.standardError.write(Data(error.localizedDescription.utf8))
            exit(1)
        }
    }
}
