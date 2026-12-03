import AppKit
import ApplicationServices
import MTBridge

@MainActor
final class TouchCapture {
    private var running = false
    private var revision: UInt64 = 0
    private var lastFrame = -Double.infinity
    private var sample: Sample?

    func start() -> String? {
        if running { return nil }
        if let error = TLStart() { return String(cString: error) }
        running = true
        lastFrame = -Double.infinity
        sample = nil
        return nil
    }

    func stop() {
        if running { TLStop() }
        running = false
        sample = nil
    }

    func read(now: Double) -> Sample? {
        guard running else { return nil }
        let frame = TLRead()
        if frame.revision != revision {
            revision = frame.revision
            lastFrame = now
            sample = frame.fingers > 0
                ? Sample(x: Double(frame.x), y: Double(frame.y),
                         pressure: Double(frame.pressure), fingers: Int(frame.fingers))
                : nil
        }
        return now - lastFrame <= 0.25 ? sample : nil
    }

    static func requestInputMonitoring() {
        if !CGPreflightListenEventAccess() { _ = CGRequestListenEventAccess() }
        openPrivacyPane("Privacy_ListenEvent")
    }

    static func requestAccessibility() {
        let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
        openPrivacyPane("Privacy_Accessibility")
    }

    private static func openPrivacyPane(_ pane: String) {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") {
            NSWorkspace.shared.open(url)
        }
    }
}
