import Foundation

struct Wire: Codable {
    let type: String
    var code: String? = nil
    var peers: Int? = nil
    var x: Double? = nil
    var y: Double? = nil
    var pressure: Double? = nil
    var fingers: Int? = nil
    var ts: Int64? = nil
    var name: String? = nil
    var lat: Double? = nil
    var lon: Double? = nil
    var distanceKm: Int? = nil
    var key: String? = nil
    var gesture: String? = nil
    var delays: [Int]? = nil
    var error: String? = nil
}

struct Sample {
    let x: Double
    let y: Double
    let pressure: Double
    let fingers: Int

    init(x: Double, y: Double, pressure: Double, fingers: Int) {
        self.x = x
        self.y = y
        self.pressure = pressure
        self.fingers = fingers
    }

    init?(_ wire: Wire) {
        guard let x = wire.x, let y = wire.y, let pressure = wire.pressure,
              let fingers = wire.fingers, (1...32).contains(fingers),
              (0...1).contains(x), (0...1).contains(y),
              (0...1).contains(pressure) else { return nil }
        self.init(x: x, y: y, pressure: pressure, fingers: fingers)
    }

    var wire: Wire {
        Wire(type: "touch", x: x, y: y, pressure: pressure, fingers: fingers,
             ts: Int64(Date().timeIntervalSince1970 * 1000))
    }
}
