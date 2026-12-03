import AppKit
import SwiftUI

@MainActor
final class TouchLinkModel: ObservableObject {
    @Published var relay = "ws://127.0.0.1:8080/ws"
    @Published var room = ""
    @Published var status = "Disconnected"
    @Published var captureError: String?
    @Published var muted = false
    @Published var sending = false {
        didSet {
            if !sending { endOutbound() }
            refreshCapture()
        }
    }
    @Published var loopback = false {
        didSet {
            network.disconnect()
            setPeers(0)
            status = loopback ? "Local test mode" : "Disconnected"
            refreshCapture()
        }
    }

    var indicator: ((Bool) -> Void)?
    private let capture = TouchCapture()
    private let network = NetworkClient()
    private let haptics = HapticPlayer()
    private let dot = PeerDot()
    private var peers = 0
    private var remote: Sample?
    private var remoteAt = -Double.infinity
    private var outbound = false
    private var nextSend = -Double.infinity
    private var timer: Timer?

    init() {
        network.onStatus = { [weak self] status in
            self?.setPeers(0)
            self?.status = status
        }
        network.onMessage = { [weak self] event in self?.receive(event) }
        let timer = Timer(timeInterval: 1 / 120, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.tick() }
        }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    func connect(create: Bool) {
        guard let url = URL(string: relay.trimmingCharacters(in: .whitespacesAndNewlines)),
              let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased(),
              url.user == nil, url.password == nil,
              scheme == "wss" || (scheme == "ws" && ["127.0.0.1", "localhost"].contains(host))
        else { status = "Use wss:// or localhost ws://"; return }
        let code = room.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard create || code.range(of: "^[A-HJ-NP-Z2-9]{6}$", options: .regularExpression) != nil
        else { status = "Enter a valid six-character code"; return }
        disconnect()
        network.connect(url: url, room: create ? nil : code)
    }

    func disconnect() {
        endOutbound()
        network.disconnect()
        setPeers(0)
        status = "Disconnected"
    }

    private func setPeers(_ count: Int) {
        peers = count
        if count < 2 {
            outbound = false
            clearPeer()
        }
        refreshCapture()
    }

    func refreshCapture() {
        if peers == 2 || (loopback && sending) {
            captureError = capture.start()
        } else {
            capture.stop()
            captureError = nil
        }
        indicator?(sending && peers == 2 && captureError == nil && !loopback)
    }

    private func receive(_ event: Wire) {
        let now = ProcessInfo.processInfo.systemUptime
        switch event.type {
        case "joined":
            room = event.code ?? room
            setPeers(event.peers ?? 0)
            status = peers == 2 ? "Peer connected" : "Waiting for peer"
        case "touch":
            guard let sample = Sample(event) else { return }
            remote = sample
            remoteAt = now
            dot.show(sample)
        case "mutual":
            if sending && !muted { haptics.mutual(now: now) }
        case "end":
            clearPeer()
        default:
            break
        }
    }

    private func clearPeer() {
        remote = nil
        dot.show(nil)
        haptics.reset()
    }

    private func endOutbound() {
        guard outbound else { return }
        outbound = false
        if loopback { receive(Wire(type: "end")) }
        else if peers == 2 { network.send(Wire(type: "end")) }
    }

    private func tick() {
        let now = ProcessInfo.processInfo.systemUptime
        let local = capture.read(now: now)
        if let local, sending && (loopback || peers == 2) {
            if now >= nextSend {
                nextSend = now + 1 / 60
                let start = !outbound
                outbound = true
                if loopback {
                    receive(local.wire)
                    if start { receive(Wire(type: "mutual")) }
                } else {
                    network.send(local.wire)
                }
            }
        } else {
            endOutbound()
        }
        if remote != nil && now - remoteAt > 0.45 { clearPeer() }
        haptics.tick(now: now, local: local != nil, pressure: remote?.pressure, muted: muted)
    }
}

struct MenuPanel: View {
    @ObservedObject var model: TouchLinkModel

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            Label("TouchLink", systemImage: "hand.tap").font(.headline)
            Text(model.status).foregroundStyle(.secondary).textSelection(.enabled)
            Group {
                TextField("Relay URL", text: $model.relay)
                    .accessibilityLabel("Relay URL")
                TextField("Room code", text: $model.room)
                    .accessibilityLabel("Room code")
                HStack {
                    Button("Create") { model.connect(create: true) }
                    Button("Join") { model.connect(create: false) }
                    Button("Disconnect") { model.disconnect() }
                }
            }
            .disabled(model.loopback)
            Divider()
            Toggle("Send touch", isOn: $model.sending)
            Toggle("Mute haptics", isOn: $model.muted)
            Toggle("Local test mode", isOn: $model.loopback)
            if let error = model.captureError {
                Text(error).foregroundStyle(.red)
                Button("Retry capture") { model.refreshCapture() }
            }
            Divider()
            Menu("Permissions") {
                Button("Input Monitoring") { TouchCapture.requestInputMonitoring() }
                Button("Accessibility") { TouchCapture.requestAccessibility() }
            }
            Button("Quit TouchLink") { NSApp.terminate(nil) }
        }
        .padding(16)
        .frame(width: 310)
    }
}

@main
struct TouchLinkApp {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.setActivationPolicy(.accessory)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private let model = TouchLinkModel()
    private let popover = NSPopover()
    private var item: NSStatusItem?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        self.item = item
        item.button?.target = self
        item.button?.action = #selector(toggle)
        popover.behavior = .transient
        popover.contentViewController = NSHostingController(rootView: MenuPanel(model: model))
        model.indicator = { [weak self] active in self?.setIndicator(active) }
        setIndicator(false)
    }

    func applicationWillTerminate(_ notification: Notification) {
        model.disconnect()
    }

    private func setIndicator(_ active: Bool) {
        item?.button?.image = NSImage(systemSymbolName: active ? "hand.tap.fill" : "hand.tap",
                                      accessibilityDescription: "TouchLink")
        item?.button?.title = active ? " LIVE" : ""
        item?.button?.toolTip = active ? "TouchLink · Sending enabled" : "TouchLink · Sending inactive"
    }

    @objc private func toggle() {
        guard let button = item?.button else { return }
        if popover.isShown { popover.performClose(nil) }
        else {
            popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
            NSApp.activate(ignoringOtherApps: true)
        }
    }
}
