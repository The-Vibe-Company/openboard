import Foundation

struct TaskCounts: Codable, Equatable, Sendable {
    let open: Int
    let waiting: Int
    let ready: Int
    let claimed: Int
    let blocked: Int
    let completed: Int
    let failed: Int
    let canceled: Int
    let all: Int

    var done: Int {
        completed + failed + canceled
    }

    func count(for filter: BoardTaskFilter) -> Int {
        switch filter {
        case .open: open
        case .ready: ready
        case .claimed: claimed
        case .blocked: blocked
        case .waiting: waiting
        case .done: done
        case .all: all
        }
    }
}

struct TaskCountsResponse: Codable, Equatable, Sendable {
    let counts: TaskCounts
}

struct TaskQueryKey: Hashable, Sendable {
    let channel: String?
    let filter: BoardTaskFilter

    init(channel: String?, filter: BoardTaskFilter) {
        self.channel = channel?.isEmpty == true ? nil : channel
        self.filter = filter
    }
}

struct TaskFeedState: Equatable, Sendable {
    var tasks: [ThreadSummary] = []
    var nextCursor: String?
    var hasLoaded = false
}

enum BoardTaskFilter: String, CaseIterable, Identifiable, Sendable {
    case open = "Open"
    case ready = "Ready"
    case claimed = "Claimed"
    case blocked = "Blocked"
    case waiting = "Waiting"
    case done = "Done"
    case all = "All"

    var id: String { rawValue }

    var isTerminalFirst: Bool {
        self == .done
    }

    var isActiveFilter: Bool {
        switch self {
        case .open, .ready, .claimed, .blocked, .waiting: true
        case .done, .all: false
        }
    }

    var apiState: String? {
        switch self {
        case .open: "open"
        case .ready: "ready"
        case .claimed: "claimed"
        case .blocked: "blocked"
        case .waiting: "waiting"
        case .done: nil
        case .all: "all"
        }
    }

    func matches(_ state: TaskStateKind) -> Bool {
        switch self {
        case .open: state.isOpen
        case .ready: state == .ready
        case .claimed: state == .claimed
        case .blocked: state == .blocked
        case .waiting: state == .waiting
        case .done: state.isTerminal
        case .all: true
        }
    }
}
