import AppKit

@MainActor
final class HapticPlayer {
    private var last = -Double.infinity
    private var accentUntil = -Double.infinity
    private var accents = 0
    private var heartUntil = -Double.infinity
    private var heartPulses = 0
    private var beats: [Double] = []
    private var beatDue = -Double.infinity
    private var beatPattern = NSHapticFeedbackManager.FeedbackPattern.generic

    func pattern(_ delays: [Int], now: Double,
                 preset: NSHapticFeedbackManager.FeedbackPattern = .generic) {
        guard (1...8).contains(delays.count), delays.first == 0,
              delays.dropFirst().allSatisfy({ (125...1000).contains($0) }) else { return }
        beats = delays.map { Double($0) / 1000 }
        beatDue = now
        beatPattern = preset
    }

    func mutual(now: Double) {
        accents = 2
        accentUntil = now + 0.45
    }

    func heart(now: Double) {
        heartUntil = now + 1.6
        heartPulses = 3
    }

    func reset() {
        accents = 0
        heartPulses = 0
        beats.removeAll()
    }

    func tick(now: Double, local: Bool, pressure: Double?, muted: Bool) {
        guard !muted else { reset(); return }
        if now > heartUntil { heartPulses = 0 }
        if now > accentUntil { accents = 0 }
        if now > beatDue + 1.6 { beats.removeAll() }
        guard local else { return }
        if !beats.isEmpty && heartPulses == 0 {
            guard now >= beatDue, now - last >= 0.125 else { return }
            NSHapticFeedbackManager.defaultPerformer.perform(beatPattern, performanceTime: .now)
            beats.removeFirst()
            beatDue = now + (beats.first ?? 0)
            last = now
            return
        }
        if heartPulses > 0 {
            let gap = heartPulses == 1 ? 0.25 : 0.125
            guard now - last >= gap else { return }
            NSHapticFeedbackManager.defaultPerformer.perform(
                heartPulses == 2 ? .alignment : .levelChange, performanceTime: .now)
            heartPulses -= 1
            last = now
            return
        }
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
    private let label = NSTextField(labelWithString: "")
    private var heart = false
    private var mark = "❤️"
    private var lastPosition: Sample?

    func show(_ sample: Sample?, name: String) {
        if let sample { lastPosition = sample }
        render(at: heart ? lastPosition : sample, name: name)
    }

    func showHeart(_ visible: Bool, at sample: Sample?, name: String, mark: String = "❤️") {
        self.mark = mark
        heart = visible
        if visible, let sample { lastPosition = sample }
        render(at: sample ?? (visible ? lastPosition : nil), name: name)
    }

    private func render(at sample: Sample?, name: String) {
        guard sample != nil || heart, let screen = NSScreen.main else {
            panel?.orderOut(nil)
            return
        }
        let width: CGFloat = 180
        let height: CGFloat = 38
        if panel == nil {
            let rect = NSRect(x: 0, y: 0, width: width, height: height)
            let overlay = NSPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel],
                                  backing: .buffered, defer: false)
            overlay.isOpaque = false
            overlay.backgroundColor = .clear
            overlay.ignoresMouseEvents = true
            overlay.hidesOnDeactivate = false
            overlay.level = .floating
            overlay.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
            let background = NSVisualEffectView(frame: rect)
            background.material = .hudWindow
            background.blendingMode = .behindWindow
            background.state = .active
            background.wantsLayer = true
            background.layer?.cornerRadius = 12
            background.layer?.masksToBounds = true
            label.frame = NSRect(x: 8, y: 8, width: width - 16, height: 22)
            label.alignment = .center
            label.lineBreakMode = .byTruncatingTail
            label.font = .systemFont(ofSize: 15, weight: .semibold)
            background.addSubview(label)
            overlay.contentView = background
            panel = overlay
        }
        label.stringValue = (heart ? mark + "  " : "●  ") + name
        label.textColor = heart ? .systemPink : .systemMint
        let area = screen.visibleFrame
        panel?.setFrameOrigin(NSPoint(x: area.minX + max(0, area.width - width) * (sample?.x ?? 0.5),
                                      y: area.minY + max(0, area.height - height) * (sample?.y ?? 0.5)))
        panel?.orderFrontRegardless()
    }
}
