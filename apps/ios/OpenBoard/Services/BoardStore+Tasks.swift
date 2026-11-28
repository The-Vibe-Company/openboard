import Foundation

extension BoardStore {
    nonisolated static let activePageLimit = 500
    nonisolated static let maxActivePages = 10
    nonisolated static let historyPageLimit = 200

    func taskCounts(for channel: String?) -> TaskCounts? {
        guard let channel, !channel.isEmpty else { return boardTaskCounts }
        return channelTaskCounts[channel]
    }

    func taskFeed(for key: TaskQueryKey) -> TaskFeedState {
        taskFeeds[key] ?? TaskFeedState()
    }

    func fetchTaskSlice(
        api: OpenBoardAPI,
        channel: String?,
        filter: BoardTaskFilter
    ) async throws -> TaskFeedState {
        if filter == .done {
            return try await fetchDoneSlice(api: api, channel: channel)
        }
        guard let state = filter.apiState else {
            return TaskFeedState(tasks: [], nextCursor: nil, hasLoaded: true)
        }
        if filter.isActiveFilter {
            let items = try await Self.fetchAllPages(api: api, channel: channel, state: state)
            return TaskFeedState(tasks: items, nextCursor: nil, hasLoaded: true)
        }
        let page = try await api.listTasks(
            channel: channel, state: state, latest: true, limit: Self.historyPageLimit
        )
        let sorted = page.tasks.sorted { Self.doneOrder($0, $1) }
        let hasOlder = page.tasks.count == Self.historyPageLimit
        return TaskFeedState(tasks: sorted, nextCursor: hasOlder ? "" : nil, hasLoaded: true)
    }

    func loadTasksView(for key: TaskQueryKey) async {
        guard let api else { return }
        activeTaskQueryKey = key
        let generation = self.generation
        do {
            async let countsReq = api.countTasks(channel: key.channel)
            async let feedReq = fetchTaskSlice(api: api, channel: key.channel, filter: key.filter)
            let (countsResp, feed) = try await (countsReq, feedReq)
            guard isCurrent(generation) else { return }
            storeCounts(countsResp.counts, for: key.channel)
            taskFeeds[key] = feed
            if key.filter == .open && key.channel == nil {
                boardTasks = Self.replaceOpenTasks(in: boardTasks, with: feed.tasks)
            } else {
                boardTasks = Self.mergeTasks(boardTasks, incoming: feed.tasks)
            }
        } catch {
            if shouldPresent(error, generation: generation) { errorBanner = error.localizedDescription }
        }
    }

    func loadOlderTasks(for key: TaskQueryKey) async {
        guard let api, var feed = taskFeeds[key], let cursor = feed.nextCursor else { return }
        let generation = self.generation
        let state = key.filter == .done ? "completed" : (key.filter.apiState ?? "all")
        do {
            let page = try await api.listTasks(
                channel: key.channel,
                state: state,
                after: cursor.isEmpty ? nil : cursor,
                limit: Self.historyPageLimit
            )
            guard isCurrent(generation), taskFeeds[key]?.nextCursor == cursor else { return }
            let existingIDs = Set(feed.tasks.map(\.id))
            let added = page.tasks.filter { !existingIDs.contains($0.id) }
            feed.tasks.append(contentsOf: added)
            feed.tasks.sort { Self.doneOrder($0, $1) }
            let moreAvailable = page.tasks.count == Self.historyPageLimit && !added.isEmpty && page.cursor != cursor
            feed.nextCursor = moreAvailable ? page.cursor : nil
            taskFeeds[key] = feed
            boardTasks = Self.mergeTasks(boardTasks, incoming: page.tasks)
        } catch {
            if shouldPresent(error, generation: generation) { errorBanner = error.localizedDescription }
        }
    }

    func storeCounts(_ counts: TaskCounts, for channel: String?) {
        if let channel, !channel.isEmpty {
            channelTaskCounts[channel] = counts
        } else {
            boardTaskCounts = counts
        }
    }

    func applyTaskMutationToFeeds(_ taskMessage: BoardMessage) {
        let state = taskMessage.task?.state
        for (key, var feed) in taskFeeds {
            let channelMatches = key.channel == nil || key.channel == taskMessage.channel
            let stateMatches = state.map { key.filter.matches($0) } ?? false
            if channelMatches && stateMatches {
                if let idx = feed.tasks.firstIndex(where: { $0.id == taskMessage.id }) {
                    let existing = feed.tasks[idx]
                    feed.tasks[idx] = ThreadSummary(message: taskMessage, replies: existing.replies, last: existing.last)
                } else {
                    feed.tasks.append(ThreadSummary(message: taskMessage, replies: 0, last: nil))
                }
                if key.filter.isTerminalFirst {
                    feed.tasks.sort { Self.doneOrder($0, $1) }
                }
            } else {
                feed.tasks.removeAll { $0.id == taskMessage.id }
            }
            taskFeeds[key] = feed
        }
    }

    func removeDeletedTaskFromFeeds(id: String) {
        for (key, var feed) in taskFeeds {
            feed.tasks.removeAll { $0.id == id }
            taskFeeds[key] = feed
        }
    }

    private func fetchDoneSlice(api: OpenBoardAPI, channel: String?) async throws -> TaskFeedState {
        async let completedReq = api.listTasks(
            channel: channel, state: "completed", latest: true, limit: Self.historyPageLimit
        )
        async let failedReq = api.listTasks(
            channel: channel, state: "failed", latest: true, limit: Self.historyPageLimit
        )
        async let canceledReq = api.listTasks(
            channel: channel, state: "canceled", latest: true, limit: Self.historyPageLimit
        )
        let (completed, failed, canceled) = try await (completedReq, failedReq, canceledReq)
        var seen = Set<String>()
        var combined: [ThreadSummary] = []
        for item in completed.tasks + failed.tasks + canceled.tasks where seen.insert(item.id).inserted {
            combined.append(item)
        }
        combined.sort { Self.doneOrder($0, $1) }
        let hasOlder = completed.tasks.count == Self.historyPageLimit
        return TaskFeedState(tasks: combined, nextCursor: hasOlder ? "" : nil, hasLoaded: true)
    }

    nonisolated static func fetchAllPages(
        api: OpenBoardAPI,
        channel: String?,
        state: String
    ) async throws -> [ThreadSummary] {
        var collected: [ThreadSummary] = []
        var seen = Set<String>()
        var cursor: String?
        for _ in 0..<maxActivePages {
            let page = try await api.listTasks(
                channel: channel,
                state: state,
                after: cursor,
                limit: activePageLimit
            )
            for item in page.tasks where seen.insert(item.id).inserted {
                collected.append(item)
            }
            if page.tasks.count < activePageLimit || page.cursor == cursor {
                break
            }
            cursor = page.cursor
        }
        return collected
    }

    nonisolated static func replaceOpenTasks(
        in loaded: [ThreadSummary],
        with openTasks: [ThreadSummary],
        channel: String? = nil
    ) -> [ThreadSummary] {
        let incomingIDs = Set(openTasks.map(\.id))
        let kept = loaded.filter { item in
            if incomingIDs.contains(item.id) { return false }
            let inScope = channel == nil || item.message.channel == channel
            if inScope && (item.message.task?.state.isOpen ?? false) { return false }
            return true
        }
        return openTasks + kept
    }
}
