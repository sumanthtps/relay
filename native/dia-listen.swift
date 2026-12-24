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
