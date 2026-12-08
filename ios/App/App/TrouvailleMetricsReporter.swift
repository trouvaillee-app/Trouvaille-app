import Foundation
import MetricKit

@available(iOS 14.0, *)
final class TrouvailleMetricsReporter: NSObject, MXMetricManagerSubscriber {
  static let shared = TrouvailleMetricsReporter()

  private let lock = NSLock()
  private var started = false
  private let storageKey = "trouvaille_pending_diagnostics_v1"
  private let maxEntries = 5

  private override init() {
    super.init()
  }

  func start() {
    lock.lock()
    if started {
      lock.unlock()
      return
    }
    started = true
    lock.unlock()
    MXMetricManager.shared.add(self)
  }

  func didReceive(_ payloads: [MXDiagnosticPayload]) {
    let appVersion = (Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String) ?? "unknown"
    let osVersion = ProcessInfo.processInfo.operatingSystemVersionString
    let receivedAt = ISO8601DateFormatter().string(from: Date())

    var additions: [[String: Any]] = []
    for payload in payloads {
      let crashCount = payload.crashDiagnostics?.count ?? 0
      let hangCount = payload.hangDiagnostics?.count ?? 0
      let diskWriteCount = payload.diskWriteExceptionDiagnostics?.count ?? 0
      let cpuExceptionCount = payload.cpuExceptionDiagnostics?.count ?? 0
      if crashCount == 0 && hangCount == 0 && diskWriteCount == 0 && cpuExceptionCount == 0 {
        continue
      }
      additions.append([
        "crashCount": crashCount,
        "hangCount": hangCount,
        "diskWriteCount": diskWriteCount,
        "cpuExceptionCount": cpuExceptionCount,
        "appVersion": appVersion,
        "osVersion": osVersion,
        "receivedAt": receivedAt,
      ])
    }

    guard !additions.isEmpty else { return }

    lock.lock()
    defer { lock.unlock() }
    var existing = (UserDefaults.standard.array(forKey: storageKey) as? [[String: Any]]) ?? []
    existing.append(contentsOf: additions)
    if existing.count > maxEntries {
      existing = Array(existing.suffix(maxEntries))
    }
    UserDefaults.standard.set(existing, forKey: storageKey)
  }

  func drainPendingDiagnostics() -> [[String: Any]] {
    lock.lock()
    defer { lock.unlock() }
    let items = (UserDefaults.standard.array(forKey: storageKey) as? [[String: Any]]) ?? []
    UserDefaults.standard.removeObject(forKey: storageKey)
    return items
  }
}
