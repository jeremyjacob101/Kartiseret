import SwiftUI
import GoogleSignIn

private enum AppTab: Hashable {
    case discover
    case showtimes
    case cinematheques
    case you
}

struct AppRootView: View {
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var accountStore
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var systemTextSize
    @Environment(\.colorSchemeContrast) private var systemContrast
    @Environment(\.legibilityWeight) private var systemLegibility
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @AppStorage("kartiseret.guest.language") private var guestLanguage: String?
    @AppStorage(DeviceAccessibility.largerText) private var largerText = false
    @AppStorage(DeviceAccessibility.reduceMotion) private var reduceMotion = false
    @AppStorage(DeviceAccessibility.highContrast) private var highContrast = false
    @State private var guestLinkLanguage: String?
    @State private var selectedTab: AppTab = .discover
    @State private var discoverPath = NavigationPath()
    @State private var showtimesPath = NavigationPath()
    @State private var accountPath = NavigationPath()
    @State private var cinemathequesPath = NavigationPath()
    @State private var movieLinkTask: Task<Void, Never>?
    @State private var deletionToken: String?
    @State private var secureEmailRoute: SecureAccountEmailRoute?
    @State private var linkError: String?
    @State private var failedLinkURL: URL?
    @State private var isReadyForUniversalLinks = false
    @State private var pendingUniversalLinkURL: URL?

    private var language: String {
        accountStore.identity == nil ? (guestLanguage ?? guestLinkLanguage ?? "en") : (accountStore.preferences.language ?? "en")
    }

    private var usesHighContrast: Bool { highContrast || systemContrast == .increased }
    private var usesReducedMotion: Bool { reduceMotion || systemReduceMotion }

    var body: some View {
        ZStack {
            (usesHighContrast ? Color.black : BrandStyle.background).ignoresSafeArea()

            TabView(selection: $selectedTab) {
                NavigationStack(path: $discoverPath) {
                    DiscoverView(isActive: selectedTab == .discover)
                        .navigationDestination(for: GiveawayRoute.self) { GiveawayPage(route: $0) }
                        .navigationDestination(for: MovieRoute.self) { MovieDetailView(route: $0) }
                        .navigationDestination(for: CinemaRoute.self) { CinemaPageView(cinemaID: $0.cinemaID) }
                        .navigationDestination(for: CatalogMode.self) { mode in
                            CatalogView(mode: mode, isActive: true)
                                .navigationDestination(for: MovieRoute.self) { MovieDetailView(route: $0) }
                        }
                }
                .tabItem { Label("Discover", systemImage: "sparkles.tv") }
                .tag(AppTab.discover)
                .accessibilityIdentifier("tab.discover")

                NavigationStack(path: $showtimesPath) {
                    ShowtimesView(isActive: selectedTab == .showtimes)
                        .navigationDestination(for: MovieRoute.self) { MovieDetailView(route: $0) }
                        .navigationDestination(for: CinemaRoute.self) { CinemaPageView(cinemaID: $0.cinemaID) }
                }
                .tabItem { Label("Showtimes", systemImage: "ticket") }
                .tag(AppTab.showtimes)
                .accessibilityIdentifier("tab.showtimes")

                NavigationStack(path: $cinemathequesPath) {
                    CinemathequesView(isActive: selectedTab == .cinematheques)
                        .navigationDestination(for: MovieRoute.self) { MovieDetailView(route: $0) }
                        .navigationDestination(for: CinemaRoute.self) { CinemaPageView(cinemaID: $0.cinemaID) }
                }
                .tabItem { Label("Cinematheques", systemImage: "building.columns") }
                .tag(AppTab.cinematheques)
                .accessibilityIdentifier("tab.cinematheques")

                NavigationStack(path: $accountPath) {
                    YouView()
                        .navigationDestination(for: TicketPassRoute.self) { route in
                            TicketPassDestination(route: route)
                        }
                }
                .tabItem { Label("You", systemImage: "person.crop.circle") }
                .tag(AppTab.you)
                .accessibilityIdentifier("tab.you")
            }
        .tint(usesHighContrast ? .white : Color(hexString: accountStore.preferences.siteColor) ?? BrandStyle.accent)
        }
        .sheet(isPresented: Binding(get: { deletionToken != nil }, set: { if !$0 { deletionToken = nil } })) {
            if let deletionToken {
                NavigationStack { ConfirmAccountDeletionView(token: deletionToken) }
            }
        }
        .sheet(item: $secureEmailRoute) { route in
            NavigationStack { SecureAccountEmailView(route: route) }
        }
        .environment(\.locale, Locale(identifier: language))
        .environment(\.layoutDirection, language == "he" ? .rightToLeft : .leftToRight)
        .environment(\.legibilityWeight, usesHighContrast ? .bold : systemLegibility)
        .environment(\.kartiseretHighContrast, usesHighContrast)
        .environment(\.kartiseretReduceMotion, usesReducedMotion)
        .dynamicTypeSize(largerText ? max(systemTextSize, .xxxLarge) : systemTextSize)
        .transaction { transaction in
            if usesReducedMotion { transaction.animation = nil; transaction.disablesAnimations = true }
        }
        .preferredColorScheme(.dark)
        .onOpenURL(perform: handleIncomingURL)
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
            if let url = activity.webpageURL { handleIncomingURL(url) }
        }
        .onReceive(NotificationCenter.default.publisher(for: .kartiseretAPNSToken)) { notification in
            guard let token = notification.userInfo?["token"] as? String,
                  let environment = notification.userInfo?["environment"] as? String else { return }
            let previousToken = notification.userInfo?["previousToken"] as? String
            Task {
                await accountStore.registerPushDevice(deviceToken: token, environment: environment, previousToken: previousToken)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: .kartiseretPushURL)) { notification in
            guard let value = notification.userInfo?["url"] as? String,
                  let url = URL(string: value) else { return }
            PushNotificationRegistration.pendingURL = nil
            handleIncomingURL(url)
        }
        .onReceive(NotificationCenter.default.publisher(for: .kartiseretTicketReminderTapped)) { notification in
            guard notification.object as? String != nil else { return }
            openPendingTicketReminderIfReady()
        }
        .task {
            if !store.fixtureMode {
                await accountStore.loadSignInProviders()
                await accountStore.restore(fallbackLocation: store.selectedCity)
            } else {
                accountStore.useGuestMode()
            }
            await store.loadCities()
            isReadyForUniversalLinks = true
            if let pendingURL = pendingUniversalLinkURL {
                pendingUniversalLinkURL = nil
                handleIncomingURL(pendingURL)
            }
            if let pendingPushURL = PushNotificationRegistration.pendingURL {
                handleIncomingURL(pendingPushURL)
            }
            if store.fixtureMode,
               let value = ProcessInfo.processInfo.environment["FIXTURE_INCOMING_URL"],
               let url = URL(string: value) {
                handleIncomingURL(url)
            }
            openPendingTicketReminderIfReady()
        }
        .onChange(of: accountStore.identity) { _, identity in
            guard identity != nil else { return }
            if accountStore.state == .signedIn {
                store.selectCity(accountStore.preferences.location)
            }
            openPendingTicketReminderIfReady()
        }
        .onChange(of: accountStore.preferences.location) { _, location in
            guard accountStore.state == .signedIn else { return }
            store.selectCity(location)
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active {
                store.reconcileDay()
                Task { await accountStore.refreshLanguage() }
                Task { await accountStore.syncPushDeviceRegistration() }
                Task { await TicketReminderManager.refreshFromServer(account: accountStore) }
            }
        }
        .onChange(of: accountStore.state) { _, state in
            switch state {
            case .signedIn:
                Task { await TicketReminderManager.refreshFromServer(account: accountStore) }
            case .guest:
                Task { await TicketReminderManager.cancelAll() }
            case .unavailable:
                if accountStore.identity == nil {
                    Task { await TicketReminderManager.cancelAll() }
                }
            case .restoring:
                break
            }
        }
        .alert("Couldn’t open this link", isPresented: Binding(
            get: { linkError != nil },
            set: { if !$0 { linkError = nil; failedLinkURL = nil } }
        )) {
            Button("Try again") {
                if let failedLinkURL {
                    movieLinkTask?.cancel()
                    movieLinkTask = Task { @MainActor in
                        if case .city = UniversalLinkDestination.parse(failedLinkURL), !store.citiesLoaded {
                            await store.loadCities(forceRefresh: true)
                        }
                        guard !Task.isCancelled else { return }
                        handleIncomingURL(failedLinkURL)
                    }
                }
            }
            Button("Open Website") {
                if let failedLinkURL { openWebsiteFallback(failedLinkURL) }
                linkError = nil
                failedLinkURL = nil
            }
            Button("OK", role: .cancel) { linkError = nil; failedLinkURL = nil }
        } message: {
            Text(linkError ?? "")
        }
    }

    private func openPendingTicketReminderIfReady() {
        let accountCanReadTickets: Bool
        switch accountStore.state {
        case .signedIn, .unavailable:
            accountCanReadTickets = accountStore.identity != nil
        case .restoring, .guest:
            accountCanReadTickets = false
        }
        guard isReadyForUniversalLinks,
              accountCanReadTickets,
              let ticketID = TicketReminderManager.takePendingTappedTicketID() else { return }
        selectedTab = .you
        accountPath = NavigationPath()
        accountPath.append(TicketPassRoute(ticketID: ticketID))
    }

    private func handleIncomingURL(_ url: URL) {
        if GIDSignIn.sharedInstance.handle(url) { return }
        guard url.host?.lowercased() == "seret.site",
              url.scheme?.lowercased() == "https",
              url.fragment != "no_universal_links" else { return }
        guard let destination = UniversalLinkDestination.parse(url) else {
            openWebsiteFallback(url)
            return
        }
        guard isReadyForUniversalLinks else {
            pendingUniversalLinkURL = url
            return
        }

        movieLinkTask?.cancel()
        linkError = nil
        failedLinkURL = nil
        handleResolvedDestination(destination, sourceURL: url)
    }

    private func handleResolvedDestination(
        _ destination: UniversalLinkDestination,
        sourceURL: URL
    ) {
        switch destination {
        case .secureEmail, .confirmAccountDeletion, .giveaway, .publicRouteCode:
            break
        default:
            if accountStore.state == .guest, guestLanguage == nil {
                guestLinkLanguage = sourceURL.path.split(separator: "/").first == "he" ? "he" : "en"
            }
        }
        switch destination {
        case .secureEmail(let route):
            secureEmailRoute = route
        case .confirmAccountDeletion(let token):
            selectedTab = .you
            accountPath = NavigationPath()
            deletionToken = token
        case .discover:
            selectedTab = .discover
            discoverPath = NavigationPath()
        case .giveaway(let route):
            selectedTab = .discover
            discoverPath = NavigationPath()
            discoverPath.append(route)
        case .catalog(let mode):
            selectedTab = .discover
            discoverPath = NavigationPath()
            discoverPath.append(mode)
        case .showtimes:
            selectedTab = .showtimes
            showtimesPath = NavigationPath()
        case .city(let slug):
            guard let city = store.cityForShowtimesLink(slug: slug) else {
                failedLinkURL = sourceURL
                linkError = "Kartiseret couldn’t find the city for this link. Try again or open the website."
                return
            }
            store.selectCity(city.name)
            selectedTab = .showtimes
            showtimesPath = NavigationPath()
        case .cinematheques:
            selectedTab = .cinematheques
            cinemathequesPath = NavigationPath()
        case .account:
            selectedTab = .you
            accountPath = NavigationPath()
        case .tickets:
            selectedTab = .you
            accountPath = NavigationPath()
            accountPath.append(TicketPassRoute(ticketID: nil))
        case .cinema(let id):
            selectedTab = .cinematheques
            cinemathequesPath = NavigationPath()
            cinemathequesPath.append(CinemaRoute(cinemaID: id))
        case .publicRouteCode(let code):
            movieLinkTask = Task { @MainActor in
                do {
                    let path = try await store.api.resolvePublicRouteRenderPath(code: code)
                    guard !Task.isCancelled,
                          let site = URL(string: "https://seret.site"),
                          let resolvedURL = URL(string: path, relativeTo: site)?.absoluteURL else { return }
                    guard let resolved = UniversalLinkDestination.parseResolvedPath(resolvedURL) else {
                        openWebsiteFallback(sourceURL)
                        return
                    }
                    handleResolvedDestination(resolved, sourceURL: sourceURL)
                } catch is CancellationError {
                    return
                } catch {
                    guard !Task.isCancelled else { return }
                    failedLinkURL = sourceURL
                    linkError = "Kartiseret couldn’t open this page. Check your connection and try again, or open the website."
                }
            }
        case .movie(let link):
            selectedTab = .discover
            discoverPath = NavigationPath()
            movieLinkTask = Task { @MainActor in
                let fallbackCity = accountStore.state == .signedIn
                    ? accountStore.preferences.location
                    : store.selectedCity
                let resolution = await store.resolveMovieLink(link, fallbackCity: fallbackCity)
                guard !Task.isCancelled else { return }
                switch resolution {
                case .route(let route):
                    discoverPath.append(route)
                case .unavailable:
                    failedLinkURL = sourceURL
                    linkError = "This film isn’t in the current catalog. You can try again or open the website."
                case .networkFailure:
                    failedLinkURL = sourceURL
                    linkError = "Kartiseret couldn’t load the film catalog. Check your connection and try again, or open the website."
                    }
            }
        }
    }

    private func openWebsiteFallback(_ url: URL) {
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        components.fragment = "no_universal_links"
        if let fallbackURL = components.url { openURL(fallbackURL) }
    }
}

private struct TicketPassDestination: View {
    @Environment(AccountStore.self) private var account
    let route: TicketPassRoute

    var body: some View {
        if let identity = account.identity {
            TicketPassesView(initialTicketID: route.ticketID)
                .id(identity.id)
        } else {
            SignInView(dismissOnSuccess: false)
        }
    }
}

enum BrandStyle {
    static let background = Color(hex: 0x212121)
    static let surface = Color(hex: 0x303030)
    static let raised = Color(hex: 0x393939)
    static var accent: Color {
        Color(hexString: UserDefaults.standard.string(forKey: "kartiseret.account.siteColor") ?? "#a66ae3") ?? Color(hex: 0xA66AE3)
    }
    static let secondary = Color.white.opacity(0.68)
}

extension Color {
    init(hex: UInt) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: 1
        )
    }
}
