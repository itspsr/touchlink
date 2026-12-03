import Foundation

@MainActor
final class NetworkClient {
    var onMessage: ((Wire) -> Void)?
    var onStatus: ((String) -> Void)?
    private let session = URLSession(configuration: .ephemeral)
    private var runner: Task<Void, Never>?
    private var socket: URLSessionWebSocketTask?
    private var pendingTouches = 0
    private var generation = UUID()

    func connect(url: URL, room: String?, invite: String? = nil, name: String? = nil) {
        disconnect()
        let id = generation
        runner = Task { [weak self] in
            await self?.run(url: url, room: room, invite: invite, name: name, generation: id)
        }
    }

    func disconnect() {
        generation = UUID()
        runner?.cancel()
        runner = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        pendingTouches = 0
    }

    func send(_ wire: Wire) {
        guard let socket, wire.type != "touch" || pendingTouches < 2 else { return }
        guard let data = try? JSONEncoder().encode(wire),
              let json = String(data: data, encoding: .utf8) else { return }
        let isTouch = wire.type == "touch"
        if isTouch { pendingTouches += 1 }
        socket.send(.string(json)) { [weak self, weak socket] error in
            Task { @MainActor in
                guard let self, let socket, self.socket === socket else { return }
                if isTouch { self.pendingTouches -= 1 }
                if error != nil { socket.cancel(with: .goingAway, reason: nil) }
            }
        }
    }

    private func run(url: URL, room: String?, invite: String?, name: String?, generation id: UUID) async {
        var code = room
        var delay = 1
        while generation == id && !Task.isCancelled {
            onStatus?(delay == 1 ? "Connecting…" : "Reconnecting…")
            let connection = session.webSocketTask(with: url)
            socket = connection
            pendingTouches = 0
            connection.maximumMessageSize = 1024
            connection.resume()
            if let invite { send(Wire(type: "invite-join", name: name, key: invite)) }
            else { send(Wire(type: code == nil ? "create" : "join", code: code)) }
            let watchdog = Task { @MainActor in
                // A ping in flight gets one interval to return.
                while !Task.isCancelled {
                    do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
                    let ping = Task { @MainActor in
                        do { try await Task.sleep(nanoseconds: 8_000_000_000) } catch { return }
                        connection.cancel(with: .goingAway, reason: nil)
                    }
                    connection.sendPing { error in
                        ping.cancel()
                        if error != nil { connection.cancel(with: .goingAway, reason: nil) }
                    }
                }
            }
            do {
                while generation == id && !Task.isCancelled {
                    let message = try await connection.receive()
                    guard generation == id, !Task.isCancelled else { break }
                    guard case let .string(json) = message,
                          let wire = try? JSONDecoder().decode(Wire.self, from: Data(json.utf8))
                    else { continue }
                    if wire.type == "error" {
                        watchdog.cancel()
                        disconnect()
                        onStatus?(wire.error ?? "Room rejected")
                        return
                    }
                    if wire.type == "joined" {
                        code = wire.code
                        delay = 1
                    }
                    onMessage?(wire)
                }
            } catch {
                // Retry transport failures using the last acknowledged room.
            }
            watchdog.cancel()
            connection.cancel(with: .goingAway, reason: nil)
            guard generation == id, !Task.isCancelled else { return }
            socket = nil
            pendingTouches = 0
            if invite != nil {
                onStatus?("Private room closed. Request a new invite.")
                return
            }
            onStatus?("Reconnecting…")
            do { try await Task.sleep(nanoseconds: UInt64(delay) * 1_000_000_000) }
            catch { return }
            delay = min(delay * 2, 16)
        }
    }
}
