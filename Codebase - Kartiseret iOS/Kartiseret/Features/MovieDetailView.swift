import SwiftUI
import WebKit

struct MovieShareSelection: Equatable {
    let request: PublicRouteShareRequest?
    let code: String
    let language: String
}

struct MovieShareItem: Identifiable {
    let id = UUID()
    let url: URL
}

@MainActor @Observable
final class MovieShareIntent {
    private var pending: Task<Void, Never>?
    private var cached: (MovieShareSelection, MovieShareItem)?
    var item: MovieShareItem?
    private(set) var failed = false
    var preparing: Bool { pending != nil }

    func reset() {
        pending?.cancel()
        pending = nil
        cached = nil
        item = nil
        failed = false
    }

    func start(_ selection: MovieShareSelection, create: @escaping @Sendable (PublicRouteShareRequest) async throws -> String) {
        guard pending == nil, item == nil else { return }
        if let cached, cached.0 == selection {
            item = cached.1
            return
        }
        failed = false
        pending = Task {
            defer { if !Task.isCancelled { pending = nil } }
            do {
                try Task.checkCancellation()
                let path: String
                if let request = selection.request {
                    path = try await create(request)
                } else {
                    path = "/" + selection.code
                }
                try Task.checkCancellation()
                let prefix = selection.language == "he" ? "/he" : ""
                guard path.hasPrefix("/"), let url = URL(string: "https://seret.site" + prefix + path)
                else { throw APIClientError.invalidURL }
                let result = MovieShareItem(url: url)
                cached = (selection, result)
                item = result
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

private struct MovieShareSheet: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIActivityViewController {
        UIActivityViewController(activityItems: [url], applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

private struct MovieTicketAlertLookup: Hashable {
    let accountID: String?
    let movieID: String
    let preferredCity: String
    let day: CinemaDay
    let revision: String?
    let reload: Int
}

struct MovieDetailView: View {
    @Environment(\.locale) private var locale
    @Environment(\.dynamicTypeSize) private var typeSize

    let route: MovieRoute

    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @State private var temporaryFilters: AccountPreferences.Showtime?
    @State private var showingFilters = false
    @State private var showingTrailer = false
    @State private var usingSharedShowtimeContext = true
    @State private var ticketShowtimeContext: SharedShowtimeLinkContext?
    @State private var sharedSelection: (city: String, day: CinemaDay)?
    @State private var actionMessage: String?
    @State private var actionError: String?
    @State private var share = MovieShareIntent()
    private var shareSelection: MovieShareSelection {
        MovieShareSelection(request: publicShareRequest, code: movie?.movieCode ?? "",
                            language: locale.language.languageCode?.identifier ?? "en")
    }
    @State private var ticketAlertStatus: (lookup: MovieTicketAlertLookup, status: TicketAlertMovieStatus)?
    @State private var ticketAlertLookupFailed = false
    @State private var ticketAlertReload = 0
    @State private var releaseWatchSaved = false
    @State private var isSavingAction = false

    private var movie: Movie? {
        let source = route.movie ?? store.catalogs[route.mode]?.data.movies.first { $0.tmdbId == route.movieID }
        return source.flatMap(account.displayedMovie)
    }

    private var activeSharedShowtimeContext: SharedShowtimeLinkContext? {
        usingSharedShowtimeContext ? (ticketShowtimeContext ?? route.sharedShowtimeContext) : nil
    }

    private var request: ShowtimeRequest {
        store.makeShowtimeRequest(
            mode: route.mode,
            movieID: route.movieID,
            city: activeSharedShowtimeContext.map { sharedSelection?.city ?? $0.city },
            day: activeSharedShowtimeContext.map { sharedSelection?.day ?? $0.day }
        )
    }

    private var showtimePreferences: AccountPreferences.Showtime {
        guard let context = activeSharedShowtimeContext else { return temporaryFilters ?? account.preferences.showtimePreferences }
        var preferences = temporaryFilters ?? account.preferences.showtimePreferences
        preferences.screeningFilters = context.filterState
        preferences.excludedCinemaIds = context.excludedCinemaIDs
        return preferences
    }

    private var rows: [Showtime]? { store.showtimes[request] }

    private var ticketAlertLookup: MovieTicketAlertLookup {
        let accountID = account.state == .signedIn ? account.identity?.id : nil
        return MovieTicketAlertLookup(accountID: accountID, movieID: route.movieID,
                                      preferredCity: accountID == nil ? store.selectedCity : account.preferences.location,
                                      day: store.today, revision: request.publicationRevision, reload: ticketAlertReload)
    }

    private var currentTicketAlertStatus: TicketAlertMovieStatus? {
        guard let ticketAlertStatus, ticketAlertStatus.lookup == ticketAlertLookup else { return nil }
        return ticketAlertStatus.status
    }

    private var publicShareRequest: PublicRouteShareRequest? {
        guard let movie, let code = movie.movieCode,
              UniversalMovieLink.isSupportedRouteCode(code) else { return nil }
        let cinemaIDs = Array(Set(showtimePreferences.excludedCinemaIds.filter {
            CinemaIdentity.byID($0) != nil
        })).sorted()
        return PublicRouteShareRequest(
            movieCode: code,
            tmdbId: movie.tmdbId,
            city: request.city,
            date: request.day.isoDate,
            filterMask: SharedShowtimeLinkContext.filterMask(from: showtimePreferences.screeningFilters),
            excludedCinemaIds: cinemaIDs
        )
    }

    var body: some View {
        ScrollViewReader { proxy in
            movieScrollView { context in
                ticketShowtimeContext = context
                usingSharedShowtimeContext = true
                sharedSelection = nil
                withAnimation { proxy.scrollTo("movie.showtimes", anchor: .top) }
            }
            .onChange(of: showingTrailer) { _, visible in
                proxy.scrollTo(visible ? "movie.trailer" : "movie.header", anchor: .top)
            }
        }
        .onDisappear { showingTrailer = false }
        .background(BrandStyle.background)
        .navigationTitle(movie.map { Text($0.title(in: locale)) } ?? Text("Movie"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let movie, movie.movieCode != nil {
                    let hebrew = shareSelection.language == "he"
                    if share.preparing {
                        ProgressView().controlSize(.small)
                            .accessibilityLabel(hebrew ? "מכין קישור לשיתוף" : "Preparing share link")
                            .accessibilityIdentifier("movie.share.progress")
                    } else {
                        Button {
                            let api = store.api
                            share.start(shareSelection) { try await api.createPublicRouteShare($0) }
                        } label: {
                            Image(systemName: share.failed ? "arrow.clockwise" : "square.and.arrow.up")
                        }
                        .accessibilityLabel(share.failed
                            ? (hebrew ? "ניסיון נוסף להכנת קישור" : "Retry preparing showtime share link")
                            : (hebrew ? "שיתוף " : "Share ") + movie.title(in: locale))
                        .accessibilityIdentifier(share.failed ? "movie.share.retry" : "movie.share")
                    }
                }
                if activeSharedShowtimeContext == nil {
                    Button { showingFilters = true } label: { Image(systemName: "line.3.horizontal.decrease.circle") }
                        .accessibilityLabel("Showtime filters")
                }
            }
        }
        .sheet(isPresented: $showingFilters) {
            NavigationStack { ShowtimePreferencesView(override: $temporaryFilters) }
        }
        .task(id: request) {
            if route.movie == nil { await store.loadCatalog(route.mode) }
            guard !Task.isCancelled else { return }
            await store.loadCities()
            guard !Task.isCancelled else { return }
            await store.loadShowtimes(request)
        }
        .onChange(of: shareSelection) { _, _ in share.reset() }
        .onDisappear { share.reset() }
        .sheet(item: $share.item) { item in MovieShareSheet(url: item.url) }
        .task(id: ticketAlertLookup) {
            await loadTicketAlert()
        }
        .refreshable {
            if !isSavingAction { ticketAlertReload += 1 }
            await store.loadCatalog(route.mode, forceRefresh: true)
            await store.loadShowtimes(request, forceRefresh: true)
        }
        .alert("Kartiseret", isPresented: Binding(
            get: { actionMessage != nil || actionError != nil },
            set: { if !$0 { actionMessage = nil; actionError = nil } }
        )) {
            Button("OK", role: .cancel) { actionMessage = nil; actionError = nil }
        } message: {
            Text(actionError ?? actionMessage ?? "")
        }
    }

    private func movieScrollView(onViewShowtimes: @escaping (SharedShowtimeLinkContext) -> Void) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let movie {
                    let trailer = movie.trailerKey.flatMap(YouTubeTrailer.init)
                    header(movie, trailer: trailer, onViewShowtimes: onViewShowtimes)
                        .id("movie.header")
                    if showingTrailer, let trailer {
                        trailerSection(trailer)
                            .id("movie.trailer")
                    }
                    if activeSharedShowtimeContext != nil {
                        sharedScreeningContext
                    } else {
                        if route.sharedShowtimeContext != nil {
                            Button("Use shared showtime selection") {
                                ticketShowtimeContext = nil
                                sharedSelection = nil
                                usingSharedShowtimeContext = true
                            }
                            .font(.footnote.weight(.semibold))
                            .buttonStyle(.bordered)
                            .tint(BrandStyle.accent)
                            .accessibilityIdentifier("movie.restoreSharedShowtimeContext")
                        }
                        SelectionControls()
                    }
                    showtimeContent(movie).id("movie.showtimes")
                } else if store.catalogLoading.contains(route.mode) {
                    LoadingState(message: "Loading movie…")
                } else if let error = store.catalogErrors[route.mode] {
                    ErrorState(message: error) { Task { await store.loadCatalog(route.mode, forceRefresh: true) } }
                } else {
                    EmptyState(title: "Movie unavailable", message: "This title may have been removed from your personalized movie views.")
                }
            }
            .padding(16)
            .padding(.bottom, 24)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private var sharedScreeningContext: some View {
        VStack(alignment: .leading, spacing: 7) {
            Label(ticketShowtimeContext == nil ? LocalizedStringKey("Shared showtime link") : LocalizedStringKey("Ticket alert showtimes"),
                  systemImage: ticketShowtimeContext == nil ? "link" : "ticket")
                .font(.caption.weight(.semibold))
                .foregroundStyle(BrandStyle.accent)
            Text("\(store.cityName(request.city, in: locale)) · \(request.day.displayName(in: locale))")
                .font(.subheadline.weight(.medium))
                .foregroundStyle(.white)
            Button("Use my saved city, date and filters") {
                usingSharedShowtimeContext = false
            }
            .font(.footnote.weight(.semibold))
            .buttonStyle(.bordered)
            .tint(BrandStyle.accent)
            .accessibilityIdentifier("movie.useSavedShowtimePreferences")
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 14))
    }

    private func header(_ movie: Movie, trailer: YouTubeTrailer?, onViewShowtimes: @escaping (SharedShowtimeLinkContext) -> Void) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            if typeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 14) {
                    headerCopy(movie)
                    MovieArtwork(movie: movie, width: 104, height: 152)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(14)
                .background(BrandStyle.raised, in: RoundedRectangle(cornerRadius: 20))
            } else {
                ZStack(alignment: .bottomLeading) {
                    backdrop(movie)
                    LinearGradient(colors: [.clear, BrandStyle.background.opacity(0.95)], startPoint: .center, endPoint: .bottom)
                    HStack(alignment: .bottom, spacing: 14) {
                        MovieArtwork(movie: movie, width: 104, height: 152)
                            .shadow(color: .black.opacity(0.35), radius: 12, y: 6)
                        headerCopy(movie)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(.bottom, 4)
                    }
                    .padding(14)
                }
                .frame(height: 248)
                .clipShape(RoundedRectangle(cornerRadius: 20))
            }

            if !movie.genres.isEmpty {
                FlowChips(items: movie.genres)
            }
            MovieRatingsView(movie: movie, sources: account.preferences.ratingSources)
                .frame(maxWidth: .infinity, alignment: .leading)
            actions(for: movie, hasTrailer: trailer != nil, onViewShowtimes: onViewShowtimes)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func headerCopy(_ movie: Movie) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(route.mode == .nowPlaying ? "NOW PLAYING" : "COMING SOON")
                .font(.caption.weight(.bold)).tracking(1.3).foregroundStyle(BrandStyle.accent)
            Text(movie.title(in: locale)).font(.title2.weight(.bold)).foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
                .lineLimit(typeSize.isAccessibilitySize ? nil : 3)
                .minimumScaleFactor(typeSize.isAccessibilitySize ? 1 : 0.8)
                .accessibilityIdentifier("movie.details.title")
            Text(metadata(for: movie).joined(separator: " · ")).font(.subheadline).foregroundStyle(BrandStyle.secondary)
            if route.mode == .comingSoon, let releaseDate = movie.releaseDate {
                Label(releaseDate, systemImage: "calendar").font(.caption.weight(.medium)).foregroundStyle(.white)
            }
        }
    }

    @ViewBuilder
    private func backdrop(_ movie: Movie) -> some View {
        GeometryReader { geometry in
            if let url = AppConfiguration.imageURL(movie.backdropSrc) {
                AsyncImage(url: url) { phase in
                    if let image = phase.image { image.resizable().scaledToFill() }
                    else { BrandStyle.raised }
                }
                .frame(width: geometry.size.width, height: 248)
                .clipped()
            } else {
                LinearGradient(colors: [BrandStyle.raised, BrandStyle.background], startPoint: .topLeading, endPoint: .bottomTrailing)
                    .frame(width: geometry.size.width, height: 248)
                    .overlay(alignment: .topTrailing) {
                        Image(systemName: "film.stack")
                            .font(.system(size: 50, weight: .light))
                            .foregroundStyle(.white.opacity(0.14))
                            .padding(24)
                    }
            }
        }
        .frame(height: 248)
    }

    private func trailerSection(_ trailer: YouTubeTrailer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("Trailer").font(.title3.bold()).accessibilityAddTraits(.isHeader)
                Spacer()
                Button("Close trailer", systemImage: "xmark") { showingTrailer = false }
                    .labelStyle(.iconOnly)
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityIdentifier("movie.trailer.close")
            }
            InlineYouTubePlayer(trailer: trailer)
                .id(trailer)
                .frame(minHeight: 200)
                .aspectRatio(16.0 / 9, contentMode: .fit)
                .frame(minHeight: 200)
                .background(.black)
            Link(destination: trailer.watchURL) {
                Label("Open in YouTube", systemImage: "arrow.up.right.square")
                    .font(.footnote.weight(.semibold))
            }
            .accessibilityIdentifier("movie.trailer.youtube")
        }
    }

    @ViewBuilder
    private func actions(for movie: Movie, hasTrailer: Bool, onViewShowtimes: @escaping (SharedShowtimeLinkContext) -> Void) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { actionButtons(for: movie, hasTrailer: hasTrailer, onViewShowtimes: onViewShowtimes) }
            VStack(alignment: .leading, spacing: 8) { actionButtons(for: movie, hasTrailer: hasTrailer, onViewShowtimes: onViewShowtimes) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .controlSize(.regular)
        if isSavingAction { ProgressView("Saving your alert…").font(.caption).tint(BrandStyle.accent) }
    }

    @ViewBuilder
    private func actionButtons(for movie: Movie, hasTrailer: Bool, onViewShowtimes: @escaping (SharedShowtimeLinkContext) -> Void) -> some View {
        if hasTrailer {
            Button { showingTrailer = true } label: { Label("Trailer", systemImage: "play.fill") }
                .buttonStyle(.bordered).tint(BrandStyle.accent)
                .accessibilityIdentifier("movie.trailer.open")
        }
        if ticketAlertLookupFailed {
            Button { ticketAlertReload += 1 } label: {
                Label("Retry loading ticket alert", systemImage: "arrow.clockwise")
            }
            .buttonStyle(.bordered).tint(BrandStyle.accent)
            .accessibilityIdentifier("movie.ticketAlert")
        } else if let status = currentTicketAlertStatus {
            if status == .watching || status == .sent {
                Menu {
                    Button("Cancel ticket alert", role: .destructive) {
                        Task { await changeTicketAlert(for: movie, cancel: true) }
                    }
                } label: {
                    Label(status == .sent ? LocalizedStringKey("Alert sent") : LocalizedStringKey("Watching tickets"), systemImage: "bell.badge.fill")
                }
                .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                .disabled(isSavingAction)
                .accessibilityIdentifier("movie.ticketAlert")
            } else if case .available(let context?) = status {
                Button { onViewShowtimes(context) } label: {
                    Label("View showtimes", systemImage: "ticket")
                }
                .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                .accessibilityIdentifier("movie.alertShowtimes")
            } else if status == .eligible {
                if ticketAlertLookup.accountID != nil {
                    Button { Task { await changeTicketAlert(for: movie, cancel: false) } } label: {
                        Label("Ticket alert", systemImage: "bell.badge")
                    }
                    .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                    .disabled(isSavingAction)
                    .accessibilityIdentifier("movie.ticketAlert")
                } else {
                    NavigationLink { SignInView() } label: { Label("Sign in for alerts", systemImage: "bell.badge") }
                        .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                        .accessibilityIdentifier("movie.ticketAlert")
                }
            }
        }
        if account.state == .signedIn, route.mode == .comingSoon {
            Button { Task { await saveReleaseWatch(for: movie) } } label: {
                Label(releaseWatchSaved ? "Watching date" : "Watch release", systemImage: "calendar.badge.clock")
            }
            .buttonStyle(.bordered).tint(BrandStyle.accent)
            .disabled(isSavingAction || releaseWatchSaved)
        }
    }

    @ViewBuilder
    private func showtimeContent(_ movie: Movie) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Showtimes").font(.title3.weight(.bold)).foregroundStyle(.white)
                Spacer()
                if activeSharedShowtimeContext == nil {
                    Button { showingFilters = true } label: { Label("Filters", systemImage: "line.3.horizontal.decrease") }
                        .font(.caption.weight(.semibold)).buttonStyle(.bordered).tint(BrandStyle.accent)
                }
            }
            if let error = store.showtimeErrors[request], rows == nil {
                ErrorState(message: error) { Task { await store.loadShowtimes(request, forceRefresh: true) } }
            } else if store.showtimeLoading.contains(request), rows == nil {
                LoadingState(message: "Loading showtimes…")
            } else if let rows {
                let groups = ShowtimeLogic.group(rows, movies: [movie], city: request.city, day: request.day, at: store.currentInstant, preferences: showtimePreferences)
                if let group = groups.first { ShowtimeSections(cinemas: group.cinemas, city: request.city, movie: movie) }
                else {
                    EmptyState(title: "No showtimes found", message: "Try another day or adjust your saved screening filters.")
                    ShowtimeAlternatives(request: request, movies: [movie], preferences: showtimePreferences) { city, day in
                        if activeSharedShowtimeContext != nil {
                            sharedSelection = (city, day)
                        } else {
                            store.selectCity(city)
                            store.selectDay(day)
                        }
                    }
                }
            } else {
                LoadingState(message: "Loading showtimes…")
            }
        }
    }

    private func metadata(for movie: Movie) -> [String] {
        var items = [String(movie.year)]
        if movie.runtime > 0 { items.append("\(movie.runtime) min") }
        return items
    }

    private func loadTicketAlert() async {
        ticketAlertLookupFailed = false
        let lookup = ticketAlertLookup
        do {
            let subscription: TicketAlertSubscription?
            let defaults: TicketAlertPreferences
            if lookup.accountID != nil {
                async let saved = account.ticketAlert(movieID: lookup.movieID)
                async let preferences = account.alertPreferences()
                (subscription, defaults) = try await (saved, preferences.preferences)
            } else {
                subscription = nil
                defaults = TicketAlertPreferences()
            }
            guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            let input = TicketStatusRequest(
                movieID: lookup.movieID, day: lookup.day, revision: lookup.revision,
                defaults: defaults, preferredCity: lookup.preferredCity, instant: store.currentInstant
            )
            let status = try await input.status(subscription: subscription, api: store.api)
            guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            ticketAlertStatus = (lookup, status)
        } catch {
            guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            if (error as? APIClientError)?.code == "publication_changed" {
                // A new revision changes the task key. Never retry on the old snapshot.
                await store.loadCatalog(route.mode, forceRefresh: true)
                guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            }
            ticketAlertLookupFailed = true
        }
    }

    private func changeTicketAlert(for movie: Movie, cancel: Bool) async {
        let lookup = ticketAlertLookup
        guard lookup.accountID != nil, !isSavingAction, let status = currentTicketAlertStatus,
              cancel ? (status == .watching || status == .sent) : status == .eligible else { return }
        isSavingAction = true
        defer { isSavingAction = false }
        do {
            if cancel {
                try await account.cancelTicketAlert(movieID: movie.tmdbId)
                guard ticketAlertLookup == lookup else { return }
                ticketAlertReload += 1
                actionMessage = "Ticket alert canceled."
                return
            }
            let data = try JSONEncoder().encode(TicketAlertCreate(tmdbId: movie.tmdbId))
            let result: TicketAlertChange = try await account.requestPrivate(path: "/api/v1/ticket-alerts", method: "POST", body: data, as: TicketAlertChange.self)
            guard ticketAlertLookup == lookup else { return }
            if result.kind == "available" {
                ticketAlertReload += 1
                actionMessage = "Tickets are already available. Check the showtimes for \(movie.title)."
            } else {
                ticketAlertReload += 1
                actionMessage = "We’ll let you know when \(movie.title) has ticketable screenings."
            }
        } catch {
            if ticketAlertLookup == lookup { actionError = error.localizedDescription }
        }
    }

    private func saveReleaseWatch(for movie: Movie) async {
        isSavingAction = true
        defer { isSavingAction = false }
        do {
            let path = movie.imageSrc.flatMap { $0.hasPrefix("/") ? $0 : nil }
            let body = try JSONEncoder().encode(ComingSoonWatchCreate(tmdbId: movie.tmdbId, title: movie.title, releaseYear: movie.year > 0 ? movie.year : nil, posterPath: path))
            let result: ComingSoonWatchChange = try await account.requestPrivate(path: "/api/v1/coming-soon-watches", method: "POST", body: body, as: ComingSoonWatchChange.self)
            if result.kind == "known" {
                actionMessage = "A release date is already available for \(movie.title)."
            } else {
                releaseWatchSaved = true
                actionMessage = "We’ll let you know when \(movie.title) receives a release date."
            }
        } catch { actionError = error.localizedDescription }
    }
}

struct YouTubeTrailer: Hashable {
    let watchURL: URL
    let embedURL: URL

    init?(_ value: String) {
        let input = value.trimmingCharacters(in: .whitespacesAndNewlines)
        let videoID = Self.videoID(from: input)
        guard let videoID,
              videoID.range(of: #"^[A-Za-z0-9_-]{11}$"#, options: .regularExpression) != nil,
              let watchURL = URL(string: "https://www.youtube.com/watch?v=\(videoID)"),
              let embedURL = URL(string: "https://www.youtube-nocookie.com/embed/\(videoID)?playsinline=1") else { return nil }
        self.watchURL = watchURL
        self.embedURL = embedURL
    }

    private static func videoID(from input: String) -> String? {
        guard let url = URLComponents(string: input), let host = url.host?.lowercased() else { return input }
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil else { return nil }
        let path = url.path.split(separator: "/")
        if host == "youtu.be", path.count == 1 { return String(path[0]) }
        if ["youtube.com", "www.youtube.com", "m.youtube.com"].contains(host), path == ["watch"] {
            return url.queryItems?.first(where: { $0.name == "v" })?.value
        }
        if ["youtube.com", "www.youtube.com", "m.youtube.com", "www.youtube-nocookie.com"].contains(host),
           path.count == 2, ["embed", "shorts"].contains(path[0]) {
            return String(path[1])
        }
        return nil
    }
}

private struct InlineYouTubePlayer: UIViewRepresentable {
    let trailer: YouTubeTrailer

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.websiteDataStore = .nonPersistent()

        let player = WKWebView(frame: .zero, configuration: configuration)
        player.isOpaque = false
        player.backgroundColor = .black
        player.scrollView.isScrollEnabled = false
        player.accessibilityIdentifier = "movie.trailer.player"
        let appID = Bundle.main.bundleIdentifier ?? "com.jj.kartiseret"
        // The HTTPS base URL supplies YouTube with the app's Referer.
        player.loadHTMLString("""
            <!doctype html>
            <html><head><meta name="viewport" content="width=device-width,initial-scale=1">
            <style>html,body{margin:0;height:100%;background:#000}iframe{display:block;width:100%;height:100%;border:0}</style>
            </head><body><iframe title="YouTube" src="\(trailer.embedURL.absoluteString)"
            referrerpolicy="strict-origin-when-cross-origin" allow="encrypted-media; picture-in-picture; fullscreen"
            allowfullscreen></iframe></body></html>
            """, baseURL: URL(string: "https://\(appID)"))
        return player
    }

    func updateUIView(_ player: WKWebView, context: Context) {}

    static func dismantleUIView(_ player: WKWebView, coordinator: ()) {
        player.stopLoading()
        player.loadHTMLString("", baseURL: nil)
    }
}

private struct FlowChips: View {
    let items: [String]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 7) {
                ForEach(items, id: \.self) { item in
                    Text(item).font(.caption).foregroundStyle(BrandStyle.secondary)
                        .padding(.horizontal, 10).padding(.vertical, 6)
                        .background(BrandStyle.surface, in: Capsule())
                }
            }
        }
        .scrollIndicators(.hidden)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct TicketAlertCreate: Encodable { let tmdbId: String }
private struct TicketAlertChange: Decodable { let kind: String }
private struct ComingSoonWatchCreate: Encodable {
    let tmdbId: String
    let title: String
    let releaseYear: Int?
    let posterPath: String?
}
private struct ComingSoonWatchChange: Decodable { let kind: String }
