import AppKit
import ApplicationServices
import Carbon.HIToolbox

struct Failure: Error { let code: String; let message: String; init(_ code: String, _ message: String) { self.code = code; self.message = message } }

struct Request: Decodable {
    let id: Int
    let op: String
    var pid: Int32?
    var kind: String?
    var target: Int?
    var x, y, x2, y2: Double?
    var text: String?
    var replace: Bool?
    var real: Bool?
    var avoid: [String]?
}

let me = getppid()
let system = AXUIElementCreateSystemWide()
let outLock = NSLock()
var cancelled = false
// Read once here: macOS only allows this on the main thread.
let typedKeys = layout()
var elements: [Int: AXUIElement] = [:]
var frames: [Int: CGRect] = [:]
var windowFrame = CGRect.zero
var current: pid_t = 0
// Apps the user put off limits. She may not read, picture, bring forward, click or type in them.
var avoided: [String] = []
func refuse(_ pid: pid_t?) throws {
    guard !avoided.isEmpty, let pid, pid > 0, let app = NSRunningApplication(processIdentifier: pid) else { return }
    let id = (app.bundleIdentifier ?? "").lowercased()
    if avoided.contains(where: { id == $0 || id.hasPrefix($0 + ".") }) { throw Failure("blocked", app.localizedName ?? "That app") }
}
// The window on top at a point, for things that only take the pointer.
func refuse(at p: CGPoint) throws { if !avoided.isEmpty { try refuse(owner(at: p)) } }
var woken: [pid_t: Int] = [:]

func reply(_ id: Int, _ body: [String: Any]) {
    var all = body
    all["id"] = id
    guard let data = try? JSONSerialization.data(withJSONObject: all) else { return }
    outLock.lock(); defer { outLock.unlock() }
    FileHandle.standardOutput.write(data + Data("\n".utf8))
}

func copy(_ e: AXUIElement, _ name: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil
}
func element(_ v: CFTypeRef?) -> AXUIElement? {
    guard let v, CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }
    return (v as! AXUIElement)
}
func string(_ v: AnyObject?) -> String {
    if let s = v as? String { return s }
    if let n = v as? NSNumber { return n.stringValue }
    return ""
}
func rect(_ p: AnyObject?, _ s: AnyObject?) -> CGRect? {
    guard let p, let s, CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    var o = CGPoint.zero, z = CGSize.zero
    guard AXValueGetValue(p as! AXValue, .cgPoint, &o), AXValueGetValue(s as! AXValue, .cgSize, &z) else { return nil }
    return CGRect(origin: o, size: z)
}
func frame(of e: AXUIElement) -> CGRect? { rect(copy(e, kAXPositionAttribute), copy(e, kAXSizeAttribute)) }
func settable(_ e: AXUIElement, _ name: String) -> Bool {
    var ok: DarwinBoolean = false
    return AXUIElementIsAttributeSettable(e, name as CFString, &ok) == .success && ok.boolValue
}
func clean(_ s: String, _ max: Int) -> String {
    let flat = s.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
    return flat.count > max ? String(flat.prefix(max)) + "…" : flat
}

let names: [String: String] = [
    "AXButton": "button", "AXLink": "link", "AXCheckBox": "checkbox", "AXRadioButton": "radio", "AXPopUpButton": "menu button",
    "AXMenuButton": "menu button", "AXMenuItem": "menu item", "AXTextField": "text field", "AXTextArea": "text area",
    "AXSearchField": "search field", "AXComboBox": "combo box", "AXSlider": "slider", "AXIncrementor": "stepper",
    "AXDisclosureTriangle": "disclosure", "AXRow": "row", "AXCell": "cell", "AXTab": "tab", "AXColorWell": "colour", "AXDateField": "date field", "AXSwitch": "switch"
]
let editable: Set<String> = ["AXTextField", "AXTextArea", "AXSearchField", "AXComboBox", "AXDateField"]
let attributes = [kAXRoleAttribute, kAXSubroleAttribute, kAXPositionAttribute, kAXSizeAttribute, kAXTitleAttribute, kAXDescriptionAttribute,
                  kAXValueAttribute, kAXChildrenAttribute, kAXEnabledAttribute, kAXSelectedAttribute, kAXFocusedAttribute, kAXPlaceholderValueAttribute, kAXHelpAttribute]

struct Node { let e: AXUIElement; let v: [AnyObject?]; var role: String { string(v[0]) }; var box: CGRect? { rect(v[2], v[3]) }; var children: [AXUIElement] { v[7] as? [AXUIElement] ?? [] } }
func read(_ e: AXUIElement) -> Node? {
    var raw: CFArray?
    guard AXUIElementCopyMultipleAttributeValues(e, attributes as CFArray, AXCopyMultipleAttributeOptions(), &raw) == .success, let list = raw as? [AnyObject], list.count == attributes.count else { return nil }
    return Node(e: e, v: list.map { x in
        if CFGetTypeID(x) == AXValueGetTypeID(), AXValueGetType(x as! AXValue) == .axError { return nil }
        return x is NSNull ? nil : x
    })
}
func inner(_ e: AXUIElement, _ depth: Int, _ parts: inout [String]) {
    guard depth < 5, parts.count < 4, let kids = copy(e, kAXChildrenAttribute) as? [AXUIElement] else { return }
    for k in kids.prefix(12) where parts.count < 4 {
        let role = string(copy(k, kAXRoleAttribute))
        var text = role == kAXStaticTextRole || role == "AXTextField" ? string(copy(k, kAXValueAttribute)) : string(copy(k, kAXDescriptionAttribute))
        if text.isEmpty { text = string(copy(k, kAXTitleAttribute)) }
        if !text.isEmpty { parts.append(clean(text, 60)) } else { inner(k, depth + 1, &parts) }
    }
}
func label(_ n: Node) -> String {
    let fixed = ["AXCloseButton": "Close window", "AXMinimizeButton": "Minimise window", "AXFullScreenButton": "Full screen", "AXZoomButton": "Zoom window"]
    if let name = fixed[string(n.v[1])] { return name }
    for i in [4, 5, 11, 12] { let s = clean(string(n.v[i]), 90); if !s.isEmpty { return s } }
    if editable.contains(n.role) {
        if let t = element(copy(n.e, kAXTitleUIElementAttribute)) { return clean(string(copy(t, kAXValueAttribute)), 60) }
        return ""
    }
    var parts: [String] = []
    inner(n.e, 0, &parts)
    return clean(parts.joined(separator: " · "), 120)
}

// What an editor holds, so the answer to a question about a document is not cut off. Only very long ones are shortened.
func document(_ e: AXUIElement, _ whole: String) -> String {
    let limit = 16000
    let total = whole.count
    // Chromium itself stops at 10,000.
    if total == 10000 { return whole + "\n[The app gives only the first 10,000 characters. There may be more.]" }
    if total <= limit { return whole }
    if let r = copy(e, kAXVisibleCharacterRangeAttribute), CFGetTypeID(r) == AXValueGetTypeID() {
        var range = CFRange(), out: CFTypeRef?
        if AXValueGetValue(r as! AXValue, .cfRange, &range), range.length > 0, range.length < total {
            range.length = min(range.length, limit)
            if let v = AXValueCreate(.cfRange, &range), AXUIElementCopyParameterizedAttributeValue(e, kAXStringForRangeParameterizedAttribute as CFString, v, &out) == .success, let part = out as? String, !part.isEmpty {
                return part + "\n[This is the part on show, \(part.count) of \(total) characters. Scroll in it for the rest.]"
            }
        }
    }
    return whole.prefix(11000) + "\n[\(total - 15000) characters left out here.]\n" + whole.suffix(4000)
}

func windowOf(_ app: AXUIElement) -> AXUIElement? {
    if let w = element(copy(app, kAXFocusedWindowAttribute)) ?? element(copy(app, kAXMainWindowAttribute)) { return w }
    return (copy(app, kAXWindowsAttribute) as? [AXUIElement])?.first
}
func onScreen(_ pid: pid_t) -> (UInt32, CGRect)? {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list where w["kCGWindowOwnerPID"] as? Int32 == pid && w["kCGWindowLayer"] as? Int == 0 {
        guard let b = w["kCGWindowBounds"] as? [String: Double], let x = b["X"], let y = b["Y"], let width = b["Width"], let height = b["Height"], width > 60, height > 60, let n = w["kCGWindowNumber"] as? UInt32 else { continue }
        return (n, CGRect(x: x, y: y, width: width, height: height))
    }
    return nil
}

struct View { var near: [String] = []; var fresh = false; var controls: [[String: Any]] = []; var off = 0; var text: [String] = []; var chars = 0; var visited = 0 }
func walk(_ root: AXUIElement, clip: CGRect, into view: inout View, deadline: Date) {
    var stack: [(AXUIElement, Bool)] = [(root, false)]
    while let (e, inside) = stack.popLast() {
        if view.visited >= 4000 || Date() > deadline { return }
        view.visited += 1
        guard let n = read(e) else { continue }
        let role = n.role
        let box = n.box
        // Chromium flattens what is past the edge to no height or width.
        let flat = box.map { ($0.width > 2) != ($0.height > 2) && names[role] != nil } ?? false
        let away = flat || (box.map { $0.width > 1 && $0.height > 1 && !$0.intersects(clip) } ?? false)
        // Keep a few controls past the edge, so a button below the fold can still be found.
        if away, view.off >= 60 || role == "AXApplication" { continue }
        var covered = inside
        if let kind = names[role], let box, flat || (box.width > 2 && box.height > 2), view.controls.count < 260, !(role == "AXCell" && inside) {
            let shown = away ? box : box.intersection(clip)
            let name = label(n)
            let secure = string(n.v[1]) == kAXSecureTextFieldSubrole
            if flat || (shown.width > 2 && shown.height > 2), !name.isEmpty || !flat && editable.contains(role) || !flat && role == "AXButton" {
                let id = view.controls.count + 1
                elements[id] = e
                frames[id] = shown
                var c: [String: Any] = ["id": id, "role": secure ? "password field" : kind, "name": name, "x": shown.minX, "y": shown.minY, "w": shown.width, "h": shown.height]
                if away { c["off"] = true; view.off += 1 }
                if !secure, let raw = n.v[6] {
                    let value = role == "AXTextArea" ? document(e, string(raw)) : clean(string(raw), 160)
                    if !value.isEmpty, value != name { c["value"] = value }
                }
                if (n.v[8] as? Bool) == false { c["disabled"] = true }
                if (n.v[9] as? Bool) == true { c["selected"] = true }
                if (n.v[10] as? Bool) == true { c["focused"] = true }
                if !view.near.isEmpty { c["near"] = clean(view.near.suffix(2).joined(separator: " "), 80) }
                view.fresh = true
                view.controls.append(c)
                if role != "AXTextArea" { covered = true }
            }
        } else if role == kAXStaticTextRole || role == "AXHeading", !inside, !away, view.chars < 5000 {
            let t = clean(string(n.v[6]).isEmpty ? string(n.v[4]) : string(n.v[6]), 500)
            if !t.isEmpty, view.text.last != t { view.text.append(t); view.chars += t.count }
        }
        // The words just before a control tell it apart from others with the same name.
        if role == kAXStaticTextRole, !away {
            let t = clean(string(n.v[6]).isEmpty ? string(n.v[4]) : string(n.v[6]), 50)
            if t.count > 1, view.controls.last?["name"] as? String != t {
                if view.fresh { view.near = []; view.fresh = false }
                view.near.append(t)
            }
        }
        if role == "AXRow" || role == "AXCell" || role == "AXLink" || role == "AXButton" { covered = true }
        for k in n.children.reversed() { stack.append((k, covered)) }
    }
}

func look(_ r: Request) throws -> [String: Any] {
    guard AXIsProcessTrusted() else { throw Failure("access", "Allow Accessibility for Thunder in System Settings.") }
    var app = r.pid.flatMap { NSRunningApplication(processIdentifier: $0) }
    if app == nil { app = NSWorkspace.shared.frontmostApplication }
    if app?.processIdentifier == me {
        // Asked from Thunder itself: work in the window right behind it.
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        app = list.lazy.filter { $0["kCGWindowLayer"] as? Int == 0 }.compactMap { $0["kCGWindowOwnerPID"] as? Int32 }.filter { $0 != me }
            .compactMap { NSRunningApplication(processIdentifier: $0) }.first { $0.activationPolicy == .regular }
    }
    guard let app, app.processIdentifier != me else { throw Failure("front", "Click the app you want first.") }
    let pid = app.processIdentifier
    try refuse(pid)
    current = pid
    elements = [:]; frames = [:]
    let ax = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(ax, 0.8)
    var view = View()
    let seen = onScreen(pid)
    func once() {
        view = View(); elements = [:]; frames = [:]
        let deadline = Date().addingTimeInterval(1.6)
        let w = windowOf(ax)
        windowFrame = w.flatMap { frame(of: $0) } ?? seen?.1 ?? .zero
        for k in copy(ax, kAXChildrenAttribute) as? [AXUIElement] ?? [] where string(copy(k, kAXRoleAttribute)) == kAXMenuRole {
            walk(k, clip: frame(of: k) ?? .infinite, into: &view, deadline: deadline)
        }
        if let w { walk(w, clip: windowFrame, into: &view, deadline: deadline) }
    }
    once()
    if view.controls.count < 25, woken[pid, default: 0] < 3 {
        woken[pid, default: 0] += 1
        // Electron apps and browsers keep their controls hidden until an assistive app asks.
        var known: CFTypeRef?
        let manual = AXUIElementCopyAttributeValue(ax, "AXManualAccessibility" as CFString, &known) == .success
        let bundle = (app.bundleIdentifier ?? "").lowercased()
        let browser = ["mozilla", "firefox", "chrome", "chromium", "edgemac", "brave", "thebrowser", "opera", "vivaldi"].contains { bundle.contains($0) }
        if manual || browser {
            AXUIElementSetAttributeValue(ax, (manual ? "AXManualAccessibility" : "AXEnhancedUserInterface") as CFString, kCFBooleanTrue)
            let before = view.controls.count
            for tries in 0..<12 where !cancelled {
                Thread.sleep(forTimeInterval: 0.2)
                once()
                if view.controls.count > before + 4 { woken[pid] = 3; break }
                // A covered window does not build its list until it is in front. When an app was named, the user is busy in another one.
                if tries == 3, !app.isActive, r.pid == nil { app.activate(options: []) }
            }
        }
    }
    var count: [String: Int] = [:]
    func key(_ c: [String: Any]) -> String { "\(c["role"] ?? "")|\(c["name"] ?? "")" }
    for c in view.controls { count[key(c), default: 0] += 1 }
    for i in view.controls.indices where count[key(view.controls[i]), default: 0] < 2 { view.controls[i]["near"] = nil }
    var out: [String: Any] = ["ok": true, "app": app.localizedName ?? "App", "bundle": app.bundleIdentifier ?? "", "pid": pid, "active": app.isActive,
        "title": windowOf(ax).map { clean(string(copy($0, kAXTitleAttribute)), 120) } ?? "", "controls": view.controls, "text": view.text,
        "frame": ["x": windowFrame.minX, "y": windowFrame.minY, "w": windowFrame.width, "h": windowFrame.height]]
    if let seen { out["window"] = seen.0 }
    if let w = windowOf(ax), let d = element(copy(w, kAXDefaultButtonAttribute)) { out["default"] = clean(string(copy(d, kAXTitleAttribute)), 60) }
    return out
}

let keyCodes: [String: CGKeyCode] = [
    "a":0,"s":1,"d":2,"f":3,"h":4,"g":5,"z":6,"x":7,"c":8,"v":9,"b":11,"q":12,"w":13,"e":14,"r":15,"y":16,"t":17,
    "1":18,"2":19,"3":20,"4":21,"6":22,"5":23,"=":24,"9":25,"7":26,"-":27,"8":28,"0":29,"]":30,"o":31,"u":32,"[":33,
    "i":34,"p":35,"l":37,"j":38,"'":39,"k":40,";":41,"\\":42,",":43,"/":44,"n":45,"m":46,".":47,"`":50,
    "return":36,"enter":36,"tab":48,"space":49,"delete":51,"backspace":51,"escape":53,"esc":53,"forwarddelete":117,
    "home":115,"end":119,"pageup":116,"pagedown":121,"left":123,"right":124,"down":125,"up":126,
    "f1":122,"f2":120,"f3":99,"f4":118,"f5":96,"f6":97,"f7":98,"f8":100,"f9":101,"f10":109,"f11":103,"f12":111
]
func combo(_ text: String) throws -> (CGKeyCode, CGEventFlags) {
    var flags: CGEventFlags = [], key: CGKeyCode?
    for raw in text.lowercased().split(separator: "+").map({ $0.trimmingCharacters(in: .whitespaces) }) {
        switch raw {
        case "cmd", "command", "meta": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "alt", "option", "opt": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        default:
            guard let k = keyCodes[raw] else { throw Failure("key", "Unknown key: \(raw)") }
            key = k
        }
    }
    guard let key else { throw Failure("key", "No key in \(text)") }
    return (key, flags)
}

func pointer() -> CGPoint { CGEvent(source: nil)?.location ?? .zero }
var expected = CGPoint.zero
func check() throws {
    if cancelled { throw Failure("stopped", "Stopped.") }
    let p = pointer()
    if hypot(p.x - expected.x, p.y - expected.y) > 8 { throw Failure("taken", "You moved the mouse.") }
}
func pause(_ s: Double) throws { Thread.sleep(forTimeInterval: s); try check() }
func post(_ type: CGEventType, _ p: CGPoint, _ button: CGMouseButton = .left, clicks: Int64 = 1) {
    let e = CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: p, mouseButton: button)
    e?.setIntegerValueField(.mouseEventClickState, value: clicks)
    e?.post(tap: .cghidEventTap)
    expected = p
}
func press(_ text: String) throws {
    let (code, flags) = try combo(text)
    for down in [true, false] {
        let e = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: down)
        e?.flags = flags
        e?.post(tap: .cghidEventTap)
        Thread.sleep(forTimeInterval: 0.01)
    }
}
func front(_ pid: pid_t) throws {
    guard let app = NSRunningApplication(processIdentifier: pid) else { throw Failure("gone", "That app has closed.") }
    try refuse(pid)
    if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return }
    let ax = AXUIElementCreateApplication(pid)
    app.activate(options: [])
    AXUIElementSetAttributeValue(ax, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
    for _ in 0..<40 {
        if NSWorkspace.shared.frontmostApplication?.processIdentifier == pid { return }
        try pause(0.025)
    }
    throw Failure("front", "Could not bring \(app.localizedName ?? "the app") to the front.")
}
func owner(at p: CGPoint) -> pid_t? {
    var hit: AXUIElement?, pid: pid_t = 0
    guard AXUIElementCopyElementAtPosition(system, Float(p.x), Float(p.y), &hit) == .success, let hit, AXUIElementGetPid(hit, &pid) == .success else { return nil }
    return pid
}
func clickAt(_ p: CGPoint, _ kind: String) throws {
    for tries in 0..<12 {
        guard let o = owner(at: p), o != current, let a = NSRunningApplication(processIdentifier: o), a.activationPolicy == .regular else { break }
        // The window may still be on its way to the front.
        if tries == 11 { throw Failure("covered", "\(a.localizedName ?? "Another app") is covering that spot.") }
        try pause(0.04)
    }
    try refuse(at: p)
    let home = pointer()
    defer { CGWarpMouseCursorPosition(home); expected = home }
    post(.mouseMoved, p)
    Thread.sleep(forTimeInterval: 0.03)
    if kind == "right_click" {
        post(.rightMouseDown, p, .right); Thread.sleep(forTimeInterval: 0.03); post(.rightMouseUp, p, .right)
    } else {
        for n in 1...(kind == "double_click" ? 2 : 1) {
            post(.leftMouseDown, p, clicks: Int64(n)); Thread.sleep(forTimeInterval: 0.03); post(.leftMouseUp, p, clicks: Int64(n)); Thread.sleep(forTimeInterval: 0.04)
        }
    }
    Thread.sleep(forTimeInterval: 0.04)
}
func focused() -> AXUIElement? { element(copy(AXUIElementCreateApplication(current), kAXFocusedUIElementAttribute)) ?? element(copy(system, kAXFocusedUIElementAttribute)) }
func secure(_ e: AXUIElement?) -> Bool { e.map { string(copy($0, kAXSubroleAttribute)) == kAXSecureTextFieldSubrole } ?? false }
func describe(_ e: AXUIElement?) -> [String: Any] {
    guard let e, let n = read(e) else { return [:] }
    return ["role": names[n.role] ?? n.role, "name": label(n)]
}

// Which key makes each character on the keyboard layout in use. Some apps, such as Calculator, read keys and not text.
func layout() -> [Character: (CGKeyCode, Bool)] {
    guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(),
          let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return [:] }
    let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
    var map: [Character: (CGKeyCode, Bool)] = [:]
    data.withUnsafeBytes { bytes in
        guard let base = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return }
        for shift in [false, true] {
            for code in 0..<UInt16(51) where code != 36 && code != 48 {
                var dead: UInt32 = 0, length = 0, out = [UniChar](repeating: 0, count: 4)
                guard UCKeyTranslate(base, code, UInt16(kUCKeyActionDown), shift ? 2 : 0, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &length, &out) == noErr, length == 1,
                      let c = String(utf16CodeUnits: out, count: 1).first, map[c] == nil else { continue }
                map[c] = (code, shift)
            }
        }
    }
    return map
}
func write(_ text: String) throws {
    var chunk = ""
    // Short text goes key by key. Longer text goes in small groups, which is faster.
    let single = text.count <= 40
    func flush() throws {
        guard !chunk.isEmpty else { return }
        let units = Array(chunk.utf16)
        let key = single ? chunk.first.flatMap { typedKeys[$0] } : nil
        for down in [true, false] {
            let k = CGEvent(keyboardEventSource: nil, virtualKey: key?.0 ?? 0, keyDown: down)
            k?.flags = key?.1 == true ? .maskShift : []
            k?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
            k?.post(tap: .cghidEventTap)
        }
        chunk = ""
        try pause(0.012)
        try refuse(NSWorkspace.shared.frontmostApplication?.processIdentifier)
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == current else { throw Failure("taken", "Another app came to the front.") }
    }
    for ch in text { chunk.append(ch); if single || chunk.utf16.count >= 3 { try flush() } }
    try flush()
}

func menu(_ path: String) throws -> [String: Any] {
    let parts = path.split(separator: ">").map { $0.trimmingCharacters(in: .whitespaces) }
    guard parts.count > 1, var at = element(copy(AXUIElementCreateApplication(current), kAXMenuBarAttribute)) else { throw Failure("menu", "This app has no menu bar Dia can read.") }
    func same(_ a: String, _ b: String) -> Bool {
        let f: (String) -> String = { $0.lowercased().replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "").trimmingCharacters(in: .whitespaces) }
        return f(a) == f(b)
    }
    for (i, part) in parts.enumerated() {
        var pool = copy(at, kAXChildrenAttribute) as? [AXUIElement] ?? []
        if i > 0 { pool = pool.flatMap { string(copy($0, kAXRoleAttribute)) == kAXMenuRole ? copy($0, kAXChildrenAttribute) as? [AXUIElement] ?? [] : [$0] } }
        guard let next = pool.first(where: { same(string(copy($0, kAXTitleAttribute)), part) }) else {
            let list = pool.map { string(copy($0, kAXTitleAttribute)) }.filter { !$0.isEmpty }.prefix(40).joined(separator: ", ")
            throw Failure("menu", "No menu item called \(part). There is: \(list)")
        }
        at = next
    }
    if (copy(at, kAXEnabledAttribute) as? Bool) == false { throw Failure("disabled", "\(parts.last!) is greyed out.") }
    guard AXUIElementPerformAction(at, kAXPressAction as CFString) == .success else { throw Failure("menu", "\(parts.last!) did not respond.") }
    return ["ok": true, "how": "menu"]
}

// Choose from a pop-up menu in one go: open it, find the item, press it.
func pick(_ e: AXUIElement, _ wanted: String) throws -> [String: Any] {
    func same(_ s: String) -> Bool { clean(s, 200).lowercased() == clean(wanted, 200).lowercased() }
    if same(string(copy(e, kAXValueAttribute))) { return ["ok": true, "how": "already", "value": wanted] }
    let app = AXUIElementCreateApplication(current)
    var seen: [String] = []
    func item(_ root: AXUIElement, _ depth: Int) -> AXUIElement? {
        guard depth < 6 else { return nil }
        for k in copy(root, kAXChildrenAttribute) as? [AXUIElement] ?? [] {
            if ["AXMenuItem", "AXMenuItemRadio", "AXMenuItemCheckbox", "AXRadioButton", "AXStaticText", "AXOption"].contains(string(copy(k, kAXRoleAttribute))) {
                let title = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute].map { string(copy(k, $0)) }.first { !$0.isEmpty } ?? ""
                if same(title) { return k }
                if !title.isEmpty, seen.count < 40 { seen.append(clean(title, 60)) }
            }
            if let hit = item(k, depth + 1) { return hit }
        }
        return nil
    }
    for tries in 0..<14 {
        // It may be open already, and a press would close it.
        if tries == 1 {
            let result = AXUIElementPerformAction(e, kAXPressAction as CFString)
            guard result == .success || result == .cannotComplete else { throw Failure("menu", "That menu did not open.") }
        }
        if tries > 0 { try pause(0.06) }
        seen = []
        let menus = (copy(app, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { string(copy($0, kAXRoleAttribute)) == kAXMenuRole }
        for root in [e] + menus {
            guard let hit = item(root, 0) else { continue }
            if (copy(hit, kAXEnabledAttribute) as? Bool) == false { try front(current); try press("escape"); throw Failure("disabled", "\(wanted) is greyed out.") }
            let r = AXUIElementPerformAction(hit, kAXPressAction as CFString)
            guard r == .success || r == .cannotComplete else { throw Failure("menu", "\(wanted) did not respond.") }
            try pause(0.1)
            return ["ok": true, "how": "pick"]
        }
    }
    try front(current); try press("escape")
    throw Failure("menu", seen.isEmpty ? "That did not open a menu Dia can read. Click it and look." : "No item called \(wanted). There is: \(seen.joined(separator: ", "))")
}

func verb(_ r: Request) -> String { r.kind == "name" ? "click" : r.kind ?? "" }
func act(_ r: Request) throws -> [String: Any] {
    guard AXIsProcessTrusted() else { throw Failure("access", "Allow Accessibility for Thunder in System Settings.") }
    guard current != 0, let kind = r.kind else { throw Failure("look", "Look first.") }
    try refuse(current)
    expected = pointer()
    let e = r.target.flatMap { elements[$0] }
    if r.target != nil, e == nil { throw Failure("target", "That control is not on the list.") }
    var spot: CGPoint?
    let size = e.flatMap { frame(of: $0) }
    // Code editors keep a text box with no size. It can still take focus and typing.
    let unseen = ["type", "scroll", "name"].contains(kind) && e.map { read($0) != nil } ?? false && (size?.width ?? 0) <= 1
    if let e, let id = r.target, !unseen {
        guard var box = size, box.width > 0 else { throw Failure("moved", "That control has gone.") }
        if !box.intersects(windowFrame), windowFrame.width > 0, frames[id] != nil {
            AXUIElementPerformAction(e, "AXScrollToVisible" as CFString)
            Thread.sleep(forTimeInterval: 0.15)
            box = frame(of: e) ?? box
        }
        let seen = windowFrame.width <= 0 || box.intersects(windowFrame)
        // Menus open outside the window, so only page content past the edge is refused.
        if !seen, !["AXMenuItem"].contains(string(copy(e, kAXRoleAttribute))), verb(r) != "click" { throw Failure("off", "That control is off screen. Scroll to it first.") }
        let shown = windowFrame.width > 0 && box.intersects(windowFrame) ? box.intersection(windowFrame) : box
        spot = CGPoint(x: shown.midX, y: shown.midY)
    } else if let x = r.x, let y = r.y { spot = CGPoint(x: x, y: y) }
    if kind == "name" {
        guard let spot else { return ["ok": true, "target": describe(e), "focus": describe(focused())] }
        if r.target == nil { try refuse(at: spot) }
        var hit: AXUIElement?
        AXUIElementCopyElementAtPosition(system, Float(spot.x), Float(spot.y), &hit)
        return ["ok": true, "x": spot.x, "y": spot.y, "at": describe(hit), "target": describe(e), "focus": describe(focused())]
    }
    if kind == "menu" { try front(current); return try menu(r.text ?? "") }
    switch kind {
    case "pick":
        guard let e, let text = r.text, !text.isEmpty else { throw Failure("target", "Give the menu and the item to choose.") }
        return try pick(e, text)
    case "click":
        if let e, r.real != true, let n = read(e), !editable.contains(n.role) {
            var actions: CFArray?
            AXUIElementCopyActionNames(e, &actions)
            let list = actions as? [String] ?? []
            if (n.v[8] as? Bool) == false { throw Failure("disabled", "\(label(n)) is greyed out.") }
            if n.role == "AXRow", settable(e, kAXSelectedAttribute), AXUIElementSetAttributeValue(e, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success, (copy(e, kAXSelectedAttribute) as? Bool) == true { return ["ok": true, "how": "select"] }
            if list.contains(kAXPressAction), !["AXRow", "AXCell"].contains(n.role) {
                let result = AXUIElementPerformAction(e, kAXPressAction as CFString)
                // A press that opens a modal menu reports a timeout even though it worked.
                if result == .success || result == .cannotComplete { return ["ok": true, "how": "press"] }
            }
        }
        guard let spot else { throw Failure("target", "Nothing to click.") }
        if let e, windowFrame.width > 0, !windowFrame.contains(spot), string(copy(e, kAXRoleAttribute)) != "AXMenuItem" { throw Failure("off", "That control is off screen. Scroll to it first.") }
        try front(current); try clickAt(spot, kind)
        return ["ok": true, "how": "mouse"]
    case "double_click", "right_click":
        guard let spot else { throw Failure("target", "Nothing to click.") }
        try front(current); try clickAt(spot, kind)
        return ["ok": true, "how": "mouse"]
    case "drag":
        guard let spot, let x2 = r.x2, let y2 = r.y2 else { throw Failure("target", "A drag needs a start and an end.") }
        try front(current)
        // What she drops must not land in one of those apps either.
        try refuse(at: spot); try refuse(at: CGPoint(x: x2, y: y2))
        let home = pointer()
        defer { CGWarpMouseCursorPosition(home); expected = home }
        post(.mouseMoved, spot); Thread.sleep(forTimeInterval: 0.05)
        post(.leftMouseDown, spot); Thread.sleep(forTimeInterval: 0.12)
        for i in 1...24 where !cancelled {
            let t = Double(i) / 24
            post(.leftMouseDragged, CGPoint(x: spot.x + (x2 - spot.x) * t, y: spot.y + (y2 - spot.y) * t)); Thread.sleep(forTimeInterval: 0.014)
        }
        Thread.sleep(forTimeInterval: 0.08)
        post(.leftMouseUp, CGPoint(x: cancelled ? spot.x : x2, y: cancelled ? spot.y : y2))
        return ["ok": true, "how": "mouse"]
    case "scroll":
        try front(current)
        let p = spot ?? CGPoint(x: windowFrame.midX, y: windowFrame.midY)
        try refuse(at: p)
        let home = pointer()
        defer { CGWarpMouseCursorPosition(home); expected = home }
        post(.mouseMoved, p); Thread.sleep(forTimeInterval: 0.03)
        let parts = (r.text ?? "down").lowercased().split(separator: " ")
        let dir = parts.first.map(String.init) ?? "down"
        let amount = min(60, max(1, Int32(parts.dropFirst().first.flatMap { Int32($0) } ?? 10)))
        for _ in 0..<amount where !cancelled {
            CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 2, wheel1: dir == "up" ? 1 : dir == "down" ? -1 : 0, wheel2: dir == "left" ? 1 : dir == "right" ? -1 : 0, wheel3: 0)?.post(tap: .cghidEventTap)
            Thread.sleep(forTimeInterval: 0.006)
        }
        Thread.sleep(forTimeInterval: 0.12)
        return ["ok": true, "how": "mouse"]
    case "key":
        let v = (r.text ?? "").lowercased().replacingOccurrences(of: " ", with: "")
        let parts = Set(v.split(separator: "+").map(String.init).map { ["command": "cmd", "meta": "cmd", "control": "ctrl", "opt": "alt", "option": "alt", "escape": "esc"][$0] ?? $0 })
        if parts.isSuperset(of: ["cmd", "ctrl", "q"]) || parts.isSuperset(of: ["cmd", "shift", "q"]) || parts.isSuperset(of: ["cmd", "alt", "esc"]) { throw Failure("key", "Dia does not lock, log out or force quit.") }
        try front(current); try press(v)
        return ["ok": true, "how": "key"]
    case "type":
        let text = r.text ?? ""
        if let e {
            if secure(e) { throw Failure("password", "That is a password field.") }
            AXUIElementSetAttributeValue(e, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        }
        try front(current)
        if let e {
            Thread.sleep(forTimeInterval: 0.04)
            let f = focused()
            if f == nil || !CFEqual(f, e), let spot { try clickAt(spot, "click"); try pause(0.08) }
        } else if let spot { try clickAt(spot, "click"); try pause(0.08) }
        let f = focused()
        if secure(f) { throw Failure("password", "That is a password field.") }
        if r.replace == true { try press("cmd+a"); try pause(0.04) }
        if text.contains("\n") {
            // Return can send a message in chat apps, so new lines are inserted, never pressed.
            if let f, settable(f, kAXSelectedTextAttribute) {
                let before = string(copy(f, kAXValueAttribute))
                AXUIElementSetAttributeValue(f, kAXSelectedTextAttribute as CFString, text as CFString)
                Thread.sleep(forTimeInterval: 0.08)
                if string(copy(f, kAXValueAttribute)) != before { return ["ok": true, "how": "insert"] }
            }
            // Shift Return makes a new line where Return would send. A terminal would run the line instead.
            let bundle = (NSRunningApplication(processIdentifier: current)?.bundleIdentifier ?? "").lowercased()
            if ["terminal", "iterm", "warp", "kitty", "alacritty", "ghostty", "wezterm"].contains(where: { bundle.contains($0) }) {
                throw Failure("lines", "A terminal runs a line as soon as it ends, so type one line at a time.")
            }
            for (i, line) in text.components(separatedBy: "\n").enumerated() {
                if i > 0 { try press("shift+return"); try pause(0.02) }
                try write(line)
            }
            return ["ok": true, "how": "lines"]
        }
        try write(text)
        return ["ok": true, "how": "keys"].merging(typed(text)) { a, _ in a }
    default: throw Failure("kind", "Unknown action \(kind)")
    }
}

// Bring forward the app just behind Thunder.
func behind() throws -> [String: Any] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list where w[kCGWindowLayer as String] as? Int == 0 {
        guard let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != me, let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular else { continue }
        try front(pid)
        return ["ok": true, "app": app.localizedName ?? ""]
    }
    return ["ok": true]
}

// The front window that is not Thunder's. Needs no permission, and changes nothing.
func frontWindow() -> [String: Any] {
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list where w[kCGWindowLayer as String] as? Int == 0 && (w[kCGWindowAlpha as String] as? Double ?? 1) > 0 {
        guard let pid = w[kCGWindowOwnerPID as String] as? pid_t, pid != me, let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular,
              let id = w[kCGWindowNumber as String] as? Int, let raw = w[kCGWindowBounds as String] as? NSDictionary, let box = CGRect(dictionaryRepresentation: raw), box.width > 120, box.height > 80 else { continue }
        return ["ok": true, "app": app.localizedName ?? "", "window": id, "w": box.width, "h": box.height]
    }
    return ["ok": true, "app": "", "window": 0, "w": 0, "h": 0]
}

// What the field shows after typing, once the app has caught up. Nothing when the app does not say.
func typed(_ text: String) -> [String: Any] {
    func flat(_ s: String) -> String { String(s.lowercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }) }
    guard let f = focused(), !secure(f), let role = copy(f, kAXRoleAttribute) as? String, ["AXTextField", "AXSearchField", "AXComboBox", "AXTextArea"].contains(role) else { return [:] }
    let want = flat(String(text.prefix(400)))
    var now = ""
    for _ in 0..<8 {
        guard let v = copy(f, kAXValueAttribute) as? String else { return [:] }
        now = v
        if flat(now).contains(want) { return ["value": String(now.prefix(20000))] }
        Thread.sleep(forTimeInterval: 0.05)
    }
    // Code editors and terminals keep an empty or partial stand-in for the real text.
    if role == "AXTextArea" || now.isEmpty && (copy(f, kAXPlaceholderValueAttribute) as? String ?? "").isEmpty && role != "AXTextField" { return [:] }
    return ["value": now]
}

let work = DispatchQueue(label: "dia.hand")
let input = Thread {
    while let line = readLine() {
        guard let r = try? JSONDecoder().decode(Request.self, from: Data(line.utf8)) else { continue }
        if r.op == "pointer" { let p = pointer(); reply(r.id, ["ok": true, "x": p.x, "y": p.y]); continue }
        if r.op == "stop" { cancelled = true; work.async { cancelled = false; reply(r.id, ["ok": true]) }; continue }
        work.async {
            avoided = (r.avoid ?? []).map { $0.lowercased() }.filter { !$0.isEmpty }
            do { reply(r.id, r.op == "look" ? try look(r) : r.op == "front" ? frontWindow() : r.op == "behind" ? try behind() : try act(r)) }
            catch let f as Failure { reply(r.id, ["ok": false, "code": f.code, "error": f.message]) }
            catch { reply(r.id, ["ok": false, "code": "error", "error": error.localizedDescription]) }
        }
    }
    exit(0)
}
input.start()
RunLoop.main.run()
