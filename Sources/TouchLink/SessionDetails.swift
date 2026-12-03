import CoreLocation
import Foundation

@MainActor
final class SessionLocation: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private var completion: ((CLLocationCoordinate2D?) -> Void)?
    private var deadline: Task<Void, Never>?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyThreeKilometers
    }

    func request(_ completion: @escaping (CLLocationCoordinate2D?) -> Void) {
        cancel()
        self.completion = completion
        deadline = Task { @MainActor [weak self] in
            do { try await Task.sleep(nanoseconds: 30_000_000_000) } catch { return }
            self?.finish(nil)
        }
        updateAuthorization(requestPrompt: true)
    }

    private func updateAuthorization(requestPrompt: Bool) {
        guard completion != nil else { return }
        switch manager.authorizationStatus {
        case .notDetermined:
            if requestPrompt { manager.requestWhenInUseAuthorization() }
        case .authorizedAlways, .authorizedWhenInUse:
            manager.startUpdatingLocation()
        case .denied, .restricted:
            finish(nil)
        @unknown default:
            finish(nil)
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        Task { @MainActor in self.updateAuthorization(requestPrompt: false) }
    }

    func cancel() {
        completion = nil
        deadline?.cancel()
        deadline = nil
        manager.stopUpdatingLocation()
    }

    private func finish(_ coordinate: CLLocationCoordinate2D?) {
        let callback = completion
        cancel()
        callback?(coordinate)
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let fix = locations.last, fix.horizontalAccuracy >= 0 else { return }
        let coordinate = fix.coordinate
        Task { @MainActor in
            if self.completion != nil { self.finish(coordinate) }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard (error as? CLError)?.code != .locationUnknown else { return }
        Task { @MainActor in
            if self.completion != nil { self.finish(nil) }
        }
    }
}

struct TripleTap {
    private var contact: (started: Double, sample: Sample)?
    private var taps: [Double] = []
    private var lastHeart = -Double.infinity

    mutating func reset() {
        contact = nil
        taps.removeAll(keepingCapacity: true)
    }

    mutating func update(_ sample: Sample?, at now: Double) -> Bool {
        if let sample {
            if let active = contact {
                if sample.fingers != 1 ||
                    hypot(sample.x - active.sample.x, sample.y - active.sample.y) > 0.09 {
                    taps.removeAll(keepingCapacity: true)
                    contact = (-Double.infinity, active.sample)
                }
            } else if sample.fingers == 1 {
                contact = (now, sample)
            } else {
                contact = (-Double.infinity, sample)
            }
            return false
        }
        guard let active = contact else { return false }
        contact = nil
        guard now - active.started <= 0.22 else {
            taps.removeAll(keepingCapacity: true)
            return false
        }
        taps.removeAll { now - $0 > 0.65 }
        taps.append(now)
        guard taps.count == 3 else { return false }
        taps.removeAll(keepingCapacity: true)
        guard now - lastHeart >= 0.9 else { return false }
        lastHeart = now
        return true
    }
}
