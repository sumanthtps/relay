import AppKit

// Prints the path of every file on the clipboard. Only reads it. A name picks another pasteboard, for tests.
let name = CommandLine.arguments.dropFirst().first
let board = name.map { NSPasteboard(name: NSPasteboard.Name($0)) } ?? NSPasteboard.general
let urls = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
let data = try JSONSerialization.data(withJSONObject: urls.map { $0.standardizedFileURL.path })
FileHandle.standardOutput.write(data)
