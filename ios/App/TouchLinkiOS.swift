import SwiftUI
import UIKit

@MainActor
final class PhoneRoom: ObservableObject {
    @Published var relay = ""
    @Published var room = ""
    @Published var privateLink = ""
    @Published var name = ""
    @Published var status = "Enter a secure relay and room code"
    @Published var peers = 0
    @Published var receivedTest = false
    @Published var mark = ""
    @Published var peerPoint: CGPoint?
    private var socket: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var displayTask: Task<Void, Never>?
    private var pointTask: Task<Void, Never>?
    private var lastTouch = Date.distantPast

    func disconnect() {
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        receiveTask?.cancel()
        peers = 0
        receivedTest = false
        displayTask?.cancel()
        pointTask?.cancel()
        mark = ""
        peerPoint = nil
        status = "Disconnected"
    }

    func start(create: Bool) {
        var endpoint = relay
        var capability: String?
        if !create, !privateLink.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let link = URLComponents(string: privateLink),
                  let fragment = link.percentEncodedFragment,
                  let info = URLComponents(string: "https://example.com/?" + fragment) else {
                status = "Invalid private invite"; return
            }
            let values = info.queryItems ?? []
            guard let key = values.first(where: { $0.name == "invite" })?.value,
                  key.range(of: "^[A-Za-z0-9_-]{24}$", options: .regularExpression) != nil,
                  let address = values.first(where: { $0.name == "relay" })?.value else {
                status = "Invalid private invite"; return
            }
            endpoint = address
            capability = key
        }
        guard var components = URLComponents(string: endpoint.trimmingCharacters(in: .whitespacesAndNewlines)),
              components.scheme == "wss", components.host != nil,
              components.user == nil, components.password == nil,
              components.query == nil, components.fragment == nil else {
            status = "Use a secure wss:// relay"; return
        }
        if components.path.isEmpty || components.path == "/" { components.path = "/ws" }
        guard let url = components.url else { status = "Invalid relay URL"; return }
        let code = room.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        guard create || capability != nil || code.range(of: "^[A-HJ-NP-Z2-9]{6}$", options: .regularExpression) != nil else {
            status = "Enter a six-character code"; return
        }
        disconnect()
        let connection = URLSession.shared.webSocketTask(with: url)
        connection.maximumMessageSize = 2048
        socket = connection
        connection.resume()
        status = "Connecting…"
        if let capability {
            send(["type": "invite-join", "key": capability, "name": String(name.prefix(24))])
        } else {
            send(create ? ["type": "create"] : ["type": "join", "code": code])
        }
        receiveTask = Task { [weak self] in
            do {
                while !Task.isCancelled {
                    let message = try await connection.receive()
                    guard let self, self.socket === connection else { return }
                    guard case let .string(text) = message,
                          let packet = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] else { continue }
                    self.receive(packet)
                }
            } catch {
                guard let self, self.socket === connection else { return }
                self.disconnect()
                self.status = "Connection closed. Join again to reconnect."
            }
        }
    }

    func event(_ type: String) {
        guard peers == 2 else { status = "Connect to a peer first"; return }
        send(["type": type])
    }

    func touch(_ point: CGPoint) {
        let now = Date()
        guard peers == 2, now.timeIntervalSince(lastTouch) >= 1.0 / 30 else { return }
        lastTouch = now
        send(["type":"touch","x":Double(point.x),"y":Double(1-point.y),"pressure":0.45,
              "fingers":1,"ts":Int64(now.timeIntervalSince1970 * 1000)])
    }

    func confirm(_ felt: Bool) {
        event(felt ? "test-confirmed" : "test-missed")
        receivedTest = false
    }

    private func send(_ packet: [String: Any]) {
        guard let socket, let data = try? JSONSerialization.data(withJSONObject: packet),
              let json = String(data: data, encoding: .utf8) else { return }
        socket.send(.string(json)) { _ in }
    }

    private func receive(_ packet: [String: Any]) {
        switch packet["type"] as? String {
        case "joined":
            room = packet["code"] as? String ?? room
            peers = packet["peers"] as? Int ?? 0
            status = peers == 2 ? "Peer connected" : "Waiting for your peer"
            send(["type": "profile", "name": String(name.prefix(24))])
        case "waiting-approval": status = "Waiting for host approval"
        case "error":
            disconnect()
            status = packet["error"] as? String ?? "Room unavailable"
        case "peer":
            status = "Connected to " + (packet["name"] as? String ?? "Guest")
        case "touch":
            if let x = packet["x"] as? Double, let y = packet["y"] as? Double,
               (0...1).contains(x), (0...1).contains(y) {
                if peerPoint == nil, UIApplication.shared.applicationState == .active {
                    UIImpactFeedbackGenerator(style: .soft).impactOccurred()
                }
                peerPoint = CGPoint(x: x, y: 1-y)
                pointTask?.cancel()
                pointTask = Task { [weak self] in
                    do { try await Task.sleep(for: .milliseconds(450)) } catch { return }
                    self?.peerPoint = nil
                }
            }
        case "end": peerPoint = nil
        case "heart": flash("❤️", style: .medium)
        case "reaction":
            let marks = ["wave":"👋","sparkle":"✨","high-five":"🙌","check-in":"●"]
            if let key = packet["gesture"] as? String, let icon = marks[key] { flash(icon, style: .soft) }
        case "rhythm": flash("♪", style: .soft)
        case "test-touch":
            receivedTest = true
            flash("◉", style: .medium)
        case "test-confirmed": status = "Your peer confirmed the test"
        case "test-missed": status = "Your peer missed the test"
        default: break
        }
    }

    private func flash(_ emoji: String, style: UIImpactFeedbackGenerator.FeedbackStyle) {
        guard UIApplication.shared.applicationState == .active else { return }
        UIImpactFeedbackGenerator(style: style).impactOccurred()
        displayTask?.cancel()
        mark = emoji
        displayTask = Task { [weak self] in
            do { try await Task.sleep(for: .milliseconds(900)) } catch { return }
            self?.mark = ""
        }
    }
}

@main
struct TouchLinkPhone: App {
    @StateObject private var room = PhoneRoom()
    @State private var offersHeart = false

    var body: some Scene {
        WindowGroup {
            NavigationStack {
                Form {
                    Section("Room") {
                        TextField("Display name", text: $room.name)
                        TextField("Secure WSS relay URL", text: $room.relay)
                            .textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        TextField("Six-character room code", text: $room.room).textInputAutocapitalization(.characters)
                        TextField("Or paste a private invite", text: $room.privateLink).textInputAutocapitalization(.never)
                        HStack {
                            Button("Create room") { room.start(create: true) }
                            Button("Join room") { room.start(create: false) }
                            Button("Disconnect") { room.disconnect() }
                        }.buttonStyle(.borderless)
                        Text(room.status).font(.caption)
                    }
                    Section("Send touch") {
                        GeometryReader { proxy in
                            ZStack {
                                RoundedRectangle(cornerRadius: 14).fill(.indigo.opacity(0.22))
                                if let point = room.peerPoint {
                                    Circle().fill(.mint).frame(width: 18, height: 18)
                                        .position(x: point.x * proxy.size.width, y: point.y * proxy.size.height)
                                }
                                Text(room.mark).font(.system(size: 47))
                            }
                            .gesture(DragGesture(minimumDistance: 0).onChanged { value in
                                let x = max(0, min(1, value.location.x / max(1, proxy.size.width)))
                                let y = max(0, min(1, value.location.y / max(1, proxy.size.height)))
                                room.touch(CGPoint(x: x, y: y))
                            }.onEnded { _ in room.event("end") })
                        }.frame(height: 150)
                        Button("Send ❤️") { room.event("heart") }
                        Button("Send test tap") { room.event("test-touch") }
                        if room.receivedTest {
                            Text("Did you feel the tap?")
                            Button("Yes, I felt it") { room.confirm(true) }
                            Button("Try again") { room.confirm(false) }
                        }
                    }
                }.navigationTitle("TouchLink")
            }
            .onOpenURL { url in if url.host == "heart" { offersHeart = true } }
            .alert("Send a heart?", isPresented: $offersHeart) {
                Button("Send") { room.event("heart") }
                Button("Cancel", role: .cancel) {}
            } message: { Text("Join a room before sending.") }
        }
    }
}
