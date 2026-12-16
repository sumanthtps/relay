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
    let kind: String
    let x, y: Double
    let value: String
}
func control() throws {
    let a = try JSONDecoder().decode(Action.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly,.excludeDesktopElements], kCGNullWindowID) as? [[String:Any]],
          let window = list.first(where: { $0["kCGWindowNumber"] as? UInt32 == a.window }),
          let pid = window["kCGWindowOwnerPID"] as? Int32, let app = NSRunningApplication(processIdentifier: pid),
          let b = window["kCGWindowBounds"] as? [String:Double], let x=b["X"],let y=b["Y"],let w=b["Width"],let h=b["Height"],
          (0..<1).contains(a.x), (0..<1).contains(a.y) else {throw Failure("Select a visible window again.")}
    let point = CGPoint(x: x+w*a.x,y: y+h*a.y)
    if a.kind == "point" {
        emit("[\(point.x),\(point.y)]")
        return
    }
    guard AXIsProcessTrusted() else { throw Failure("Allow Accessibility for Thunder in System Settings.") }
    app.activate(options: [])
    Thread.sleep(forTimeInterval: 0.25)
    guard app.isActive, let front = CGWindowListCopyWindowInfo(.optionOnScreenOnly,kCGNullWindowID) as? [[String:Any]],
        front.first(where: { $0["kCGWindowOwnerPID"] as? Int32 == pid && $0["kCGWindowLayer"] as? Int == 0 })?["kCGWindowNumber"] as? UInt32 == a.window
    else {throw Failure("Focus the selected window and try again.")}
    if ["click","move","scroll"].contains(a.kind) {
        var hit: AXUIElement?
        var target: pid_t = 0
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success,
              let hit, AXUIElementGetPid(hit,&target) == .success, target == pid else {throw Failure("Target covered. Try again.")}
        CGEvent(mouseEventSource:nil,mouseType:.mouseMoved,mouseCursorPosition:point,mouseButton:.left)?.post(tap:.cghidEventTap)
        if a.kind == "click" {
            for type in [CGEventType.leftMouseDown,.leftMouseUp] {
                CGEvent(mouseEventSource:nil,mouseType:type,mouseCursorPosition:point,mouseButton:.left)?.postToPid(pid)
            }
        } else if a.kind == "scroll" {
            CGEvent(scrollWheelEvent2Source:nil,units:.line,wheelCount:1,wheel1:a.value=="up" ? 6 : -6,wheel2:0,wheel3:0)?.postToPid(pid)
        }
    } else {
        let keys: [String:CGKeyCode] = ["tab":48,"return":36,"escape":53,"left":123,"right":124,"down":125,"up":126]
        guard a.kind == "type" || (a.kind == "key" && keys[a.value] != nil) else {throw Failure("Invalid key")}
        let parts = a.kind == "type" ? a.value.map {String($0)} : [""]
        let initial = NSEvent.mouseLocation
        for part in parts {
            let cursor = NSEvent.mouseLocation
            guard hypot(cursor.x-initial.x,cursor.y-initial.y) < 6 else {throw Failure("Typing stopped when the pointer moved.")}
            guard app.isActive else {throw Failure("Focus changed")}
            for down in [true,false] {
                let event = CGEvent(keyboardEventSource:nil,virtualKey:a.kind=="type" ? 0 : keys[a.value]!,keyDown:down)
                let units=Array(part.utf16)
                if !units.isEmpty {event?.keyboardSetUnicodeString(stringLength:units.count,unicodeString:units)}
                event?.postToPid(pid)
            }
            Thread.sleep(forTimeInterval: 0.004)
        }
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
