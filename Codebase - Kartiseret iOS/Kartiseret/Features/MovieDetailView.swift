import SwiftUI

private struct PublicShareTaskIdentity: Hashable {
    let request: PublicRouteShareRequest?
    let retryCount: Int
}

private struct MovieTicketAlertLookup: Hashable {
    let accountID: String
    let movieID: String
    let reload: Int
}

struct MovieDetailView: View {
    @Environment(\.locale) private var locale
    let route: MovieRoute

    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.openURL) private var openURL
    @State private var showingFilters = false
    @State private var usingSharedShowtimeContext = true
    @State private var sharedSelection: (city: String, day: CinemaDay)?
    @State private var actionMessage: String?
    @State private var actionError: String?
    @State private var publicShareURL: URL?
    @State private var shareLinkFailed = false
    @State private var shareRetryCount = 0
    @State private var ticketAlertStatus: (lookup: MovieTicketAlertLookup, subscribed: Bool)?
    @State private var ticketAlertLookupFailed = false
    @State private var ticketAlertReload = 0
    @State private var hasTicketAvailability: Bool?
    @State private var releaseWatchSaved = false
    @State private var isSavingAction = false

    private var movie: Movie? {
        let source = route.movie ?? store.catalogs[route.mode]?.data.movies.first { $0.tmdbId == route.movieID }
        return source.flatMap(account.displayedMovie)
    }

    private var activeSharedShowtimeContext: SharedShowtimeLinkContext? {
        usingSharedShowtimeContext ? route.sharedShowtimeContext : nil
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
        guard let context = activeSharedShowtimeContext else { return account.preferences.showtimePreferences }
        var preferences = account.preferences.showtimePreferences
        preferences.screeningFilters = context.filterState
        preferences.excludedCinemaIds = context.excludedCinemaIDs
        return preferences
    }

    private var rows: [Showtime]? { store.showtimes[request] }

    private var shouldOfferTicketAlert: Bool {
        hasTicketAvailability == false && (rows?.isEmpty ?? true)
    }

    private var ticketAlertLookup: MovieTicketAlertLookup? {
        guard account.state == .signedIn, let identity = account.identity else { return nil }
        return MovieTicketAlertLookup(accountID: identity.id, movieID: route.movieID, reload: ticketAlertReload)
    }

    private var ticketAlertSubscribed: Bool? {
        guard let ticketAlertStatus, ticketAlertStatus.lookup == ticketAlertLookup else { return nil }
        return ticketAlertStatus.subscribed
    }

    private var publicShareRequest: PublicRouteShareRequest? {
        guard let code = movie?.movieCode,
              UniversalMovieLink.isSupportedRouteCode(code) else { return nil }
        let cinemaIDs = Array(Set(showtimePreferences.excludedCinemaIds.filter {
            CinemaIdentity.byID($0) != nil
        })).sorted()
        return PublicRouteShareRequest(
            movieCode: code,
            city: request.city,
            date: request.day.isoDate,
            filterMask: SharedShowtimeLinkContext.filterMask(from: showtimePreferences.screeningFilters),
            excludedCinemaIds: cinemaIDs
        )
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let movie {
                    header(movie)
                    if activeSharedShowtimeContext != nil {
                        sharedScreeningContext
                    } else if shareLinkFailed {
                        Button {
                            shareLinkFailed = false
                            shareRetryCount += 1
                        } label: {
                            Image(systemName: "arrow.clockwise")
                        }
                        .accessibilityLabel("Retry preparing showtime share link")
                    } else {
                        if route.sharedShowtimeContext != nil {
                            Button("Use shared showtime selection") {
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
                    showtimeContent(movie)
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
        .background(BrandStyle.background)
        .navigationTitle(movie.map { Text($0.title(in: locale)) } ?? Text("Movie"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                if let movie, movie.movieCode != nil {
                    if let publicShareURL {
                        ShareLink(item: publicShareURL, subject: Text(movie.title(in: locale))) {
                            Image(systemName: "square.and.arrow.up")
                        }
                        .accessibilityLabel("Share \(movie.title)")
                    } else {
                        ProgressView()
                            .controlSize(.small)
                            .accessibilityLabel("Preparing share link")
                    }
                }
                if activeSharedShowtimeContext == nil {
                    Button { showingFilters = true } label: { Image(systemName: "line.3.horizontal.decrease.circle") }
                        .accessibilityLabel("Showtime filters")
                }
            }
        }
        .sheet(isPresented: $showingFilters) {
            NavigationStack { ShowtimePreferencesView() }
        }
        .task(id: request) {
            if route.movie == nil { await store.loadCatalog(route.mode) }
            guard !Task.isCancelled else { return }
            await store.loadCities()
            guard !Task.isCancelled else { return }
            await store.loadShowtimes(request)
        }
        .task(id: PublicShareTaskIdentity(request: publicShareRequest, retryCount: shareRetryCount)) {
            let fallback = movie?.publicRouteCode.flatMap {
                URL(string: "https://seret.site/\($0)")
            }
            guard let publicShareRequest else {
                publicShareURL = fallback
                shareLinkFailed = false
                return
            }
            publicShareURL = nil
            shareLinkFailed = false
            do {
                let path = try await store.api.createPublicRouteShare(publicShareRequest)
                guard !Task.isCancelled,
                      let site = URL(string: "https://seret.site"),
                      let url = URL(string: path, relativeTo: site)?.absoluteURL else { return }
                publicShareURL = url
            } catch {
                guard !Task.isCancelled else { return }
                publicShareURL = nil
                shareLinkFailed = true
            }
        }
        .task(id: store.today) {
            await loadTicketAvailability()
        }
        .task(id: ticketAlertLookup) {
            await loadTicketAlert()
        }
        .refreshable {
            if !isSavingAction { ticketAlertReload += 1 }
            await loadTicketAvailability()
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

    private var sharedScreeningContext: some View {
        VStack(alignment: .leading, spacing: 7) {
            Label("Shared showtime link", systemImage: "link")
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

    private func header(_ movie: Movie) -> some View {
        VStack(alignment: .leading, spacing: 16) {
            ZStack(alignment: .bottomLeading) {
                backdrop(movie)
                LinearGradient(colors: [.clear, BrandStyle.background.opacity(0.95)], startPoint: .center, endPoint: .bottom)
                HStack(alignment: .bottom, spacing: 14) {
                    MovieArtwork(movie: movie, width: 104, height: 152)
                        .shadow(color: .black.opacity(0.35), radius: 12, y: 6)
                    VStack(alignment: .leading, spacing: 8) {
                        Text(route.mode == .nowPlaying ? "NOW PLAYING" : "COMING SOON")
                            .font(.caption.weight(.bold)).tracking(1.3).foregroundStyle(BrandStyle.accent)
                        Text(movie.title(in: locale)).font(.title2.weight(.bold)).foregroundStyle(.white)
                            .fixedSize(horizontal: false, vertical: true)
                            .lineLimit(3)
                            .minimumScaleFactor(0.8)
                            .accessibilityIdentifier("movie.details.title")
                        Text(metadata(for: movie).joined(separator: " · ")).font(.subheadline).foregroundStyle(BrandStyle.secondary)
                        if route.mode == .comingSoon, let releaseDate = movie.releaseDate {
                            Label(releaseDate, systemImage: "calendar").font(.caption.weight(.medium)).foregroundStyle(.white)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.bottom, 4)
                }
                .padding(14)
            }
            .frame(height: 248)
            .clipShape(RoundedRectangle(cornerRadius: 20))

            if !movie.genres.isEmpty {
                FlowChips(items: movie.genres)
            }
            MovieRatingsView(movie: movie, sources: account.preferences.ratingSources)
                .frame(maxWidth: .infinity, alignment: .leading)
            actions(for: movie)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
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

    @ViewBuilder
    private func actions(for movie: Movie) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 10) { actionButtons(for: movie) }
            VStack(alignment: .leading, spacing: 8) { actionButtons(for: movie) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .controlSize(.regular)
        if isSavingAction { ProgressView("Saving your alert…").font(.caption).tint(BrandStyle.accent) }
    }

    @ViewBuilder
    private func actionButtons(for movie: Movie) -> some View {
        if let trailerKey = movie.trailerKey, let url = URL(string: "https://www.youtube.com/watch?v=\(trailerKey)") {
            Button { openURL(url) } label: { Label("Trailer", systemImage: "play.fill") }
                .buttonStyle(.bordered).tint(BrandStyle.accent)
        }
        if ticketAlertLookup != nil {
            if ticketAlertSubscribed == true {
                Menu {
                    Button("Cancel ticket alert", role: .destructive) {
                        Task { await changeTicketAlert(for: movie, cancel: true) }
                    }
                } label: {
                    Label("Watching tickets", systemImage: "bell.badge.fill")
                }
                .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                .disabled(isSavingAction)
                .accessibilityIdentifier("movie.ticketAlert")
            } else if ticketAlertLookupFailed {
                Button { ticketAlertReload += 1 } label: {
                    Label("Retry loading ticket alert", systemImage: "arrow.clockwise")
                }
                .buttonStyle(.bordered).tint(BrandStyle.accent)
                .accessibilityIdentifier("movie.ticketAlert")
            } else if ticketAlertSubscribed == false, shouldOfferTicketAlert {
                Button { Task { await changeTicketAlert(for: movie, cancel: false) } } label: {
                    Label("Ticket alert", systemImage: "bell.badge")
                }
                .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                .disabled(isSavingAction)
                .accessibilityIdentifier("movie.ticketAlert")
            }
        } else if shouldOfferTicketAlert {
            NavigationLink { SignInView() } label: { Label("Sign in for alerts", systemImage: "bell.badge") }
                .buttonStyle(.borderedProminent).tint(BrandStyle.accent)
                .accessibilityIdentifier("movie.ticketAlert")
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

    private func loadTicketAvailability() async {
        let available = try? await store.api.hasTicketAvailability(movieID: route.movieID, at: store.currentInstant)
        guard !Task.isCancelled else { return }
        hasTicketAvailability = available
    }

    private func loadTicketAlert() async {
        ticketAlertLookupFailed = false
        guard let lookup = ticketAlertLookup else {
            ticketAlertStatus = nil
            return
        }
        do {
            let subscribed = try await account.hasTicketAlert(movieID: lookup.movieID)
            guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            ticketAlertStatus = (lookup, subscribed)
        } catch {
            guard !Task.isCancelled, ticketAlertLookup == lookup else { return }
            ticketAlertLookupFailed = true
        }
    }

    private func changeTicketAlert(for movie: Movie, cancel: Bool) async {
        guard let lookup = ticketAlertLookup, ticketAlertSubscribed == cancel, !isSavingAction else { return }
        isSavingAction = true
        defer { isSavingAction = false }
        do {
            if cancel {
                try await account.cancelTicketAlert(movieID: movie.tmdbId)
                guard ticketAlertLookup == lookup else { return }
                ticketAlertStatus = (lookup, false)
                actionMessage = "Ticket alert canceled."
                return
            }
            let data = try JSONEncoder().encode(TicketAlertCreate(tmdbId: movie.tmdbId))
            let result: TicketAlertChange = try await account.requestPrivate(path: "/api/v1/ticket-alerts", method: "POST", body: data, as: TicketAlertChange.self)
            guard ticketAlertLookup == lookup else { return }
            if result.kind == "available" {
                actionMessage = "Tickets are already available. Check the showtimes for \(movie.title)."
            } else {
                ticketAlertStatus = (lookup, true)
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
