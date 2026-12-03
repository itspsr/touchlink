import AppKit
import CoreLocation
import SwiftUI

@MainActor
final class TouchLinkModel: ObservableObject {
    @Published var relay = "ws://127.0.0.1:8080/ws"
    @Published var room = ""
    @Published var privateInvite = ""
    @Published var status = "Disconnected"
    @Published var displayName = "" { didSet { sendProfile() } }
    @Published var peerName = "No peer connected"
    @Published var distance = "Distance requires both people to share"
    @Published var locationStatus = ""
    @Published var sharesLocation = false { didSet { updateLocation() } }
    @Published var firstTouchPending = false
    @Published var firstTouchStatus = ""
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
    private let location = SessionLocation()
    private var coordinate: CLLocationCoordinate2D?
    private var tripleTap = TripleTap()
    private var heartUntil = -Double.infinity
    private var profileSent = false

    private var ownName: String {
        let clipped = displayName.trimmingCharacters(in: .whitespacesAndNewlines).prefix(24)
        return clipped.isEmpty ? "Guest" : String(clipped)
    }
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
        if !create && !privateInvite.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let link = URLComponents(string: privateInvite),
                  let fragment = link.percentEncodedFragment,
                  let query = URLComponents(string: "https://example.com/?" + fragment)?.queryItems,
                  let key = query.first(where: { $0.name == "invite" })?.value,
                  key.range(of: "^[A-Za-z0-9_-]{24}$", options: .regularExpression) != nil,
                  let address = query.first(where: { $0.name == "relay" })?.value,
                  let url = URL(string: address), url.scheme == "wss", url.host != nil,
                  url.user == nil, url.password == nil, url.query == nil, url.fragment == nil else {
                status = "Invalid private invite"
                return
            }
            disconnect()
            network.connect(url: url, room: nil, invite: key, name: ownName)
            return
        }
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

    private func updateLocation() {
        coordinate = nil
        location.cancel()
        sendProfile()
        guard sharesLocation else { locationStatus = ""; return }
        locationStatus = "Waiting for location permission…"
        location.request { [weak self] fix in
            guard let self, self.sharesLocation else { return }
            self.coordinate = fix
            self.locationStatus = fix == nil ? "Location unavailable. Check System Settings." : "Approximate location ready"
            self.sendProfile()
        }
    }

    private func sendProfile() {
        guard peers > 0, !loopback else { return }
        let lat = coordinate.map { ($0.latitude * 10).rounded() / 10 }
        let lon = coordinate.map { ($0.longitude * 10).rounded() / 10 }
        network.send(Wire(type: "profile", name: ownName, lat: lat, lon: lon))
        profileSent = true
    }

    private func setPeers(_ count: Int) {
        peers = count
        if count == 0 { profileSent = false }
        if count < 2 {
            firstTouchPending = false
            firstTouchStatus = ""
            outbound = false
            peerName = "No peer connected"
            distance = "Distance requires both people to share"
            tripleTap.reset()
            heartUntil = -.infinity
            dot.showHeart(false, at: nil, name: peerName)
            clearPeer()
            haptics.reset()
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

    func sendHeart() {
        guard peers == 2 else { firstTouchStatus = "Connect to a peer first"; return }
        network.send(Wire(type: "heart"))
    }

    func sendTest() {
        guard peers == 2 else { firstTouchStatus = "Connect to a peer first"; return }
        network.send(Wire(type: "test-touch"))
        firstTouchStatus = "Waiting for your peer to confirm"
    }

    func confirmTest(_ felt: Bool) {
        firstTouchPending = false
        network.send(Wire(type: felt ? "test-confirmed" : "test-missed"))
    }

    private func receive(_ event: Wire) {
        let now = ProcessInfo.processInfo.systemUptime
        switch event.type {
        case "waiting-approval":
            status = "Waiting for host approval"
        case "joined":
            room = event.code ?? room
            setPeers(event.peers ?? 0)
            status = peers == 2 ? "Peer connected" : "Waiting for peer"
            if peers == 2 && peerName == "No peer connected" { peerName = "Guest" }
            if !profileSent { sendProfile() }
        case "peer":
            guard peers == 2 else { return }
            peerName = event.name ?? "Guest"
            if let km = event.distanceKm {
                distance = km == 10 ? "Within about 10 km" : "About \(km.formatted()) km apart"
            } else {
                distance = "Distance requires both people to share"
            }
        case "test-touch":
            firstTouchPending = true
            firstTouchStatus = "Rest a finger on your trackpad"
            haptics.pattern([0, 180], now: now, preset: .alignment)
        case "test-confirmed":
            firstTouchStatus = "Your peer felt the test tap"
        case "test-missed":
            firstTouchStatus = "Your peer missed the test tap"
        case "heart":
            showHeart(at: now, from: loopback ? ownName : peerName, play: true)
        case "rhythm":
            if peers == 2, let delays = event.delays {
                haptics.pattern(delays, now: now)
                showHeart(at: now, from: peerName, play: false, mark: "♪")
            }
        case "reaction":
            guard peers == 2 else { return }
            switch event.gesture {
            case "wave": haptics.pattern([0, 170], now: now, preset: .alignment)
            case "sparkle": haptics.pattern([0, 125, 125], now: now, preset: .levelChange)
            case "high-five": haptics.pattern([0], now: now, preset: .levelChange)
            case "check-in": haptics.pattern([0], now: now)
            default: return
            }
            let icons = ["wave": "👋", "sparkle": "✨", "high-five": "🙌"]
            showHeart(at: now, from: peerName, play: false, mark: icons[event.gesture ?? ""] ?? "●")
        case "touch":
            guard let sample = Sample(event) else { return }
            remote = sample
            remoteAt = now
            dot.show(sample, name: loopback ? ownName : peerName)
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
        dot.show(nil, name: loopback ? ownName : peerName)
    }

    private func endOutbound() {
        guard outbound else { return }
        outbound = false
        if loopback { receive(Wire(type: "end")) }
        else if peers == 2 { network.send(Wire(type: "end")) }
    }

    private func showHeart(at now: Double, from name: String, play: Bool, mark: String = "❤️") {
        heartUntil = now + 1.2
        dot.showHeart(true, at: remote, name: name, mark: mark)
        if play { haptics.heart(now: now) }
    }

    private func tick() {
        let now = ProcessInfo.processInfo.systemUptime
        let local = capture.read(now: now)
        if heartUntil.isFinite && now > heartUntil {
            heartUntil = -.infinity
            dot.showHeart(false, at: remote, name: loopback ? ownName : peerName)
        }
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
        if sending && (loopback || peers == 2) {
            if tripleTap.update(local, at: now) {
                showHeart(at: now, from: ownName, play: loopback)
                if !loopback { network.send(Wire(type: "heart")) }
            }
        } else { tripleTap.reset() }
        if remote != nil && now - remoteAt > 0.45 { clearPeer() }
        haptics.tick(now: now, local: local != nil, pressure: remote?.pressure, muted: muted)
    }
}

struct MenuPanel: View {
    @ObservedObject var model: TouchLinkModel

    var body: some View {
        VStack(alignment: .leading, spacing: 11) {
            HStack {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable().interpolation(.high).frame(width: 40, height: 40)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 1) {
                    Text("TouchLink").font(.title3.bold())
                    Text(model.status).font(.caption).foregroundStyle(.secondary)
                }
            }
            VStack(alignment: .leading, spacing: 5) {
                Label(model.peerName, systemImage: "circle.fill")
                    .font(.headline).foregroundStyle(.mint)
                Text(model.distance).font(.caption).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(11)
            .background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
            TextField("Display name", text: $model.displayName)
                .accessibilityLabel("Display name")
            Group {
                TextField("Relay URL", text: $model.relay)
                    .accessibilityLabel("Relay URL")
                TextField("Room code", text: $model.room)
                    .accessibilityLabel("Room code")
                TextField("Or paste a private invite", text: $model.privateInvite)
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
            Toggle("Share approximate location", isOn: $model.sharesLocation)
            if !model.locationStatus.isEmpty {
                Text(model.locationStatus).font(.caption).foregroundStyle(.secondary)
            }
            HStack {
                Button("Send ❤️") { model.sendHeart() }
                Button("Send test tap") { model.sendTest() }
            }
            if !model.firstTouchStatus.isEmpty {
                Text(model.firstTouchStatus).font(.caption).foregroundStyle(.secondary)
            }
            if model.firstTouchPending {
                HStack {
                    Button("I felt it") { model.confirmTest(true) }
                    Button("Try again") { model.confirmTest(false) }
                }
            }
            Text("Triple-tap to send a heart").font(.caption).foregroundStyle(.secondary)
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
        .frame(width: 340)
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
