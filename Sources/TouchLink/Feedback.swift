import AppKit

@MainActor
final class HapticPlayer {
    private var last = -Double.infinity
    private var accentUntil = -Double.infinity
    private var accents = 0

    func mutual(now: Double) {
        accents = 2
        accentUntil = now + 0.45
    }

    func reset() {
        accents = 0
    }

    func tick(now: Double, local: Bool, pressure: Double?, muted: Bool) {
        guard !muted, local else { reset(); return }
        if now > accentUntil { reset() }
        let rate = accents > 0 ? 8 : 2 + 6 * (pressure ?? 0)
        guard accents > 0 || pressure != nil, now - last >= 1 / rate else { return }
        let pattern: NSHapticFeedbackManager.FeedbackPattern
        if accents > 0 {
            pattern = .levelChange
            accents -= 1
        } else {
            pattern = .generic
        }
        NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
        last = now
    }
}

@MainActor
final class PeerDot {
    private var panel: NSPanel?

    func show(_ sample: Sample?) {
        guard let sample, let screen = NSScreen.main else {
            panel?.orderOut(nil)
            return
        }
        if panel == nil {
            let rect = NSRect(x: 0, y: 0, width: 22, height: 22)
            let overlay = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel],
                                  backing: .buffered, defer: false)
            overlay.isOpaque = false
            overlay.backgroundColor = .clear
            overlay.hasShadow = false
            overlay.ignoresMouseEvents = true
            overlay.hidesOnDeactivate = false
            overlay.level = .floating
            overlay.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            let dot = NSView(frame: rect)
            dot.wantsLayer = true
            dot.layer?.cornerRadius = 11
            dot.layer?.backgroundColor = NSColor.systemMint.withAlphaComponent(0.56).cgColor
            dot.layer?.borderWidth = 1
            dot.layer?.borderColor = NSColor.white.withAlphaComponent(0.8).cgColor
            overlay.contentView = dot
            panel = overlay
        }
        let area = screen.visibleFrame
        panel?.setFrameOrigin(NSPoint(x: area.minX + (area.width - 22) * sample.x,
                                      y: area.minY + (area.height - 22) * sample.y))
        panel?.orderFrontRegardless()
    }
}
