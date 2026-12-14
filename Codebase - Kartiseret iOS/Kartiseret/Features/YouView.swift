import AuthenticationServices
import CryptoKit
import GoogleSignIn
import GoogleSignInSwift
import SwiftUI

struct YouView: View {
    @Environment(AccountStore.self) private var account
    @Environment(AppStore.self) private var app

    var body: some View {
        List {
            if account.state == .restoring {
                Section { ProgressView("Restoring your account…") }
            } else if let identity = account.identity, account.state != .guest {
                Section("Account") {
                    Label(identity.email ?? "Kartiseret account", systemImage: "person.crop.circle.fill")
                    settingsLink("My Tickets", systemImage: "ticket") {
                        TicketPassesView()
                            .id(identity.id)
                    }
                    if account.state == .signedIn {
                        settingsLink("Preferences", systemImage: "slider.horizontal.3") {
                            PreferencesView()
                        }
                    } else {
                        Text("Offline access to tickets saved on this iPhone")
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
                if case .unavailable(let message) = account.state {
                    Section {
                        Text(message).foregroundStyle(.orange)
                        Button("Try again") { Task { await account.restore(fallbackLocation: app.selectedCity) } }
                    }
                }
                Section("Support") {
                    settingsLink("Help and privacy", systemImage: "questionmark.circle") { HelpView() }
                        .accessibilityIdentifier("account.help")
                }
                Section {
                    Button("Sign Out", role: .destructive) {
                        Task {
                            let accountID = account.identity?.id
                            await account.signOut()
                            if account.state == .guest {
                                if let accountID {
                                    await WalletTicketOfflineCache.shared.clear(accountID: accountID)
                                }
                                GIDSignIn.sharedInstance.signOut()
                            }
                        }
                    }
                    .disabled(account.isSigningOut)
                    if let error = account.signOutError {
                        Text(error).font(.footnote).foregroundStyle(.secondary)
                    }
                }
            } else {
                Section {
                    Text("Find what’s playing, save your settings, and keep track of films you’re waiting for.")
                        .foregroundStyle(.secondary)
                    NavigationLink {
                        SignInView()
                    } label: {
                        Label("Sign in or create account", systemImage: "person.crop.circle.badge.checkmark")
                    }
                    .accessibilityIdentifier("account.signIn")
                    if account.appleSignInAvailable { SignInWithAppleControl() }
                    if account.googleSignInAvailable { GoogleSignInControl() }
                } header: {
                    Text("Your Kartiseret")
                } footer: {
                    Text("Browsing showtimes and opening ticket links are available without an account.")
                }
                if let error = account.signOutError {
                    Section { Text(error).font(.footnote).foregroundStyle(.secondary) }
                }
                if case .unavailable(let message) = account.state {
                    Section {
                        Text(message).foregroundStyle(.orange)
                        Button("Try again") { Task { await account.restore(fallbackLocation: app.selectedCity) } }
                    }
                }
                Section("On this device") {
                    settingsLink("Settings", systemImage: "gearshape") { GuestSettingsView() }
                    settingsLink("Help and privacy", systemImage: "questionmark.circle") { HelpView() }
                        .accessibilityIdentifier("account.help")
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(BrandStyle.background)
        .navigationTitle("You")
        .navigationBarTitleDisplayMode(.large)
        .tint(Color(hexString: account.preferences.siteColor) ?? BrandStyle.accent)
    }

    private func settingsLink<Destination: View>(
        _ title: String,
        systemImage: String,
        @ViewBuilder destination: () -> Destination
    ) -> some View {
        NavigationLink(destination: destination()) {
            Label(title, systemImage: systemImage)
        }
    }
}

enum DeviceAccessibility {
    static let largerText = "kartiseret.accessibility.largerText"
    static let reduceMotion = "kartiseret.accessibility.reduceMotion"
    static let highContrast = "kartiseret.accessibility.highContrast"
}

private struct KartiseretHighContrastKey: EnvironmentKey {
    static let defaultValue = false
}

private struct KartiseretReduceMotionKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var kartiseretHighContrast: Bool {
        get { self[KartiseretHighContrastKey.self] }
        set { self[KartiseretHighContrastKey.self] = newValue }
    }

    var kartiseretReduceMotion: Bool {
        get { self[KartiseretReduceMotionKey.self] }
        set { self[KartiseretReduceMotionKey.self] = newValue }
    }
}

struct DeviceAccessibilityControls: View {
    @AppStorage(DeviceAccessibility.largerText) private var largerText = false
    @AppStorage(DeviceAccessibility.reduceMotion) private var reduceMotion = false
    @AppStorage(DeviceAccessibility.highContrast) private var highContrast = false

    var body: some View {
        Toggle("Larger text", isOn: $largerText)
            .accessibilityIdentifier("accessibility.largerText")
        Toggle("Reduce motion", isOn: $reduceMotion)
            .accessibilityIdentifier("accessibility.reduceMotion")
        Toggle("High contrast", isOn: $highContrast)
            .accessibilityIdentifier("accessibility.highContrast")
    }
}

struct GuestSettingsView: View {
    @AppStorage("kartiseret.guest.language") private var guestLanguage: String?
    @Environment(\.kartiseretHighContrast) private var highContrast

    var body: some View {
        Form {
            Picker("Language", selection: $guestLanguage) {
                Text("Automatic").tag(nil as String?)
                Text("English").tag("en" as String?)
                Text("Hebrew").tag("he" as String?)
            }
            .accessibilityIdentifier("guestSettings.language")
            Section("Accessibility") { DeviceAccessibilityControls() }
        }
        .scrollContentBackground(.hidden)
        .background(highContrast ? Color.black : BrandStyle.background)
        .navigationTitle("Settings")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct SignInView: View {
    var dismissOnSuccess = true
    @Environment(AccountStore.self) private var account
    @Environment(AppStore.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var creatingAccount = false
    @State private var name = ""
    @State private var email = ""
    @State private var password = ""
    @State private var error: String?
    @State private var pending = false

    var body: some View {
        Form {
            Section {
                if creatingAccount {
                    credentialField("Name") {
                        TextField("Name", text: $name, prompt: Text(verbatim: ""))
                            .textContentType(.name)
                            .textInputAutocapitalization(.words)
                            .accessibilityLabel("Name")
                    }
                }
                credentialField("Email") {
                    TextField("Email", text: $email, prompt: Text(verbatim: ""))
                        .textContentType(.emailAddress)
                        .keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel("Email")
                        .accessibilityIdentifier("auth.email")
                }
                credentialField("Password") {
                    SecureField("Password", text: $password, prompt: Text(verbatim: ""))
                        .textContentType(creatingAccount ? .newPassword : .password)
                        .accessibilityLabel("Password")
                        .accessibilityIdentifier("auth.password")
                }
                if creatingAccount {
                    Text("Password must be at least 8 characters.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                } else {
                    NavigationLink("Forgot password?") { PasswordEmailRequestView(initialEmail: email) }
                }
                if let message = account.feedback {
                    Text(message).font(.callout).foregroundStyle(.secondary)
                }
                if let error {
                    Text(error).font(.callout).foregroundStyle(.red)
                }
                Button {
                    Task { await submit() }
                } label: {
                    if pending { ProgressView() }
                    else { Text(creatingAccount ? "Create account" : "Sign in") }
                }
                .disabled(pending || email.isEmpty || password.isEmpty || (creatingAccount && name.isEmpty))
                .frame(maxWidth: .infinity)
                .accessibilityIdentifier("auth.submit")
            } header: {
                Text(creatingAccount ? "Create your account" : "Sign in")
            } footer: {
                Text("Your password is sent only to Kartiseret’s secure sign-in service.")
            }

            Section {
                if account.appleSignInAvailable { SignInWithAppleControl() }
                if account.googleSignInAvailable { GoogleSignInControl() }
                Button(creatingAccount ? "Already have an account? Sign in" : "New to Kartiseret? Create an account") {
                    creatingAccount.toggle()
                    error = nil
                }
                .frame(maxWidth: .infinity)
            }
        }
        .scrollContentBackground(.hidden)
        .background(BrandStyle.background)
        .navigationTitle(creatingAccount ? "Create Account" : "Sign In")
        .navigationBarTitleDisplayMode(.inline)
        .tint(BrandStyle.accent)
        .onChange(of: account.state) { _, state in
            if state == .signedIn, dismissOnSuccess { dismiss() }
        }
    }

    private func credentialField<Content: View>(
        _ title: LocalizedStringKey, @ViewBuilder input: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(.white)
                .accessibilityHidden(true)
            input()
                .foregroundStyle(.white)
                .padding(.horizontal, 10)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 8))
        }
    }

    @MainActor private func submit() async {
        pending = true
        error = nil
        defer { pending = false }
        do {
            if creatingAccount {
                _ = try await account.signUp(name: name, email: email, password: password, fallbackLocation: app.selectedCity)
            } else {
                try await account.signIn(email: email, password: password, fallbackLocation: app.selectedCity)
                if dismissOnSuccess { dismiss() }
            }
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct GoogleSignInControl: View {
    var onCredential: ((NativeProviderCredential) async throws -> Void)? = nil
    @Environment(AccountStore.self) private var account
    @Environment(AppStore.self) private var app
    @State private var pending = false
    @State private var error: String?

    var body: some View {
        VStack(spacing: 8) {
            GoogleSignInButton(action: beginSignIn)
                .frame(height: 48)
                .disabled(pending)
                .accessibilityIdentifier("auth.google")
            if pending { ProgressView("Signing in with Google…") }
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
        }
    }

    @MainActor private func beginSignIn() {
        guard let clientID = AppConfiguration.googleIOSClientID,
              let serverClientID = AppConfiguration.googleServerClientID,
              let presenter = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .flatMap(\.windows)
                .first(where: \.isKeyWindow)?.rootViewController else {
            error = "Google sign-in is not configured for this app build."
            return
        }

        error = nil
        pending = true
        GIDSignIn.sharedInstance.configuration = GIDConfiguration(
            clientID: clientID,
            serverClientID: serverClientID
        )
        GIDSignIn.sharedInstance.signIn(withPresenting: presenter) { result, signInError in
            let errorMessage = signInError?.localizedDescription
            let identityToken = result?.user.idToken?.tokenString
            let accessToken = result?.user.accessToken.tokenString
            Task { @MainActor in
                defer { pending = false }
                if let errorMessage {
                    error = errorMessage
                    return
                }
                guard let identityToken, let accessToken else {
                    error = "Google did not return a sign-in token. Try again."
                    return
                }
                do {
                    if let onCredential {
                        try await onCredential(NativeProviderCredential(
                            provider: "google", identityToken: identityToken, accessToken: accessToken
                        ))
                        return
                    }
                    try await account.signInWithGoogle(
                        identityToken: identityToken,
                        accessToken: accessToken,
                        fallbackLocation: app.selectedCity
                    )
                } catch {
                    self.error = error.localizedDescription
                }
            }
        }
    }
}

private struct SignInWithAppleControl: View {
    var onCredential: ((NativeProviderCredential) async throws -> Void)? = nil
    @Environment(AccountStore.self) private var account
    @Environment(AppStore.self) private var app
    @State private var rawNonce: String?
    @State private var error: String?

    var body: some View {
        VStack(spacing: 8) {
            SignInWithAppleButton(.signIn) { request in
                let nonce = UUID().uuidString.replacingOccurrences(of: "-", with: "") + UUID().uuidString
                rawNonce = nonce
                request.nonce = SHA256.hash(data: Data(nonce.utf8)).map { String(format: "%02x", $0) }.joined()
                request.requestedScopes = [.email, .fullName]
            } onCompletion: { result in
                guard case .success(let authorization) = result,
                      let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
                      let tokenData = credential.identityToken,
                      let identityToken = String(data: tokenData, encoding: .utf8),
                      let nonce = rawNonce else {
                    if case .failure(let failure) = result { error = failure.localizedDescription }
                    return
                }
                guard let codeData = credential.authorizationCode,
                      let authorizationCode = String(data: codeData, encoding: .utf8),
                      !authorizationCode.isEmpty else {
                    error = "Apple sign-in could not be completed. Please try again."
                    return
                }
                Task {
                    do {
                        if let onCredential {
                            try await onCredential(NativeProviderCredential(
                                provider: "apple", identityToken: identityToken,
                                nonce: nonce, appleAuthorizationCode: authorizationCode
                            ))
                            return
                        }
                        try await account.signInWithApple(
                            identityToken: identityToken,
                            nonce: nonce,
                            authorizationCode: authorizationCode,
                            fallbackLocation: app.selectedCity
                        )
                    } catch {
                        self.error = error.localizedDescription
                    }
                }
            }
            .signInWithAppleButtonStyle(.black)
            .frame(height: 48)
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .accessibilityIdentifier("auth.apple")
            if let error { Text(error).font(.caption).foregroundStyle(.red) }
        }
    }
}

struct ShowtimePreferencesView: View {
    @Environment(AccountStore.self) private var account
    @Environment(AppStore.self) private var app
    @Environment(\.dismiss) private var dismiss

    @Binding var override: AccountPreferences.Showtime?
    var showCinemas = true
    private var effective: AccountPreferences.Showtime { override ?? account.preferences.showtimePreferences }

    private let groups: [(String, [String])] = [
        ("Show type", ShowtimeLogic.filterOptions["showType"] ?? []),
        ("Screen format", ShowtimeLogic.filterOptions["screenFormat"] ?? []),
        ("Technology", ShowtimeLogic.filterOptions["screeningTech"] ?? []),
        ("Language", ShowtimeLogic.filterOptions["dubLanguage"] ?? []),
    ]

    private var cinemas: [CinemaIdentity] {
        CinemaIdentity.all.filter { CinemaIdentity.normalized($0.city) == CinemaIdentity.normalized(app.selectedCity) }
            .sorted { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
    }

    var body: some View {
        Form {
            Section {
                if showCinemas && !cinemas.isEmpty {
                    DisclosureGroup("\(app.selectedCity) cinemas") {
                        ForEach(cinemas) { cinema in
                            Toggle(cinema.displayName, isOn: cinemaSelection(cinema.id))
                        }
                    }
                }
                ForEach(groups, id: \.0) { title, options in
                    DisclosureGroup {
                        ForEach(options, id: \.self) { option in
                            Toggle(title == "Technology" ? ShowtimeLogic.formatScreeningTechLabel(option) : option, isOn: selection(for: title, option: option))
                        }
                    } label: {
                        let count = options.filter { selection(for: title, option: $0).wrappedValue }.count
                        LabeledContent(title, value: "\(count) / \(options.count)")
                    }
                }
            }
            Section {
                Button("Restore my defaults") { override = nil }
                    .disabled(override == nil)
                Button("Show everything") {
                    var value = effective
                    value.screeningFilters.unchecked = .init()
                    value.excludedCinemaIds = []
                    override = value
                }
            }
        }
        .scrollContentBackground(.hidden)
        .background(BrandStyle.background)
        .navigationTitle("Showtime filters")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") { dismiss() }
            }
        }
    }

    private func selection(for title: String, option: String) -> Binding<Bool> {
        Binding(
            get: { !unchecked(in: effective, group: title).contains(option) },
            set: { selected in
                var value = effective
                var values = unchecked(in: value, group: title)
                if selected { values.removeAll { $0 == option } }
                else if !values.contains(option) { values.append(option) }
                setUnchecked(values.sorted(), in: &value, group: title)
                override = value
            }
        )
    }

    private func unchecked(in value: AccountPreferences.Showtime, group: String) -> [String] {
        switch group {
        case "Show type": value.screeningFilters.unchecked.showType
        case "Screen format": value.screeningFilters.unchecked.screenFormat
        case "Technology": value.screeningFilters.unchecked.screeningTech
        default: value.screeningFilters.unchecked.dubLanguage
        }
    }

    private func setUnchecked(_ values: [String], in value: inout AccountPreferences.Showtime, group: String) {
        switch group {
        case "Show type": value.screeningFilters.unchecked.showType = values
        case "Screen format": value.screeningFilters.unchecked.screenFormat = values
        case "Technology": value.screeningFilters.unchecked.screeningTech = values
        default: value.screeningFilters.unchecked.dubLanguage = values
        }
    }

    private func cinemaSelection(_ cinemaID: String) -> Binding<Bool> {
        Binding(
            get: { !effective.excludedCinemaIds.contains(cinemaID) },
            set: { included in
                var value = effective
                if included { value.excludedCinemaIds.removeAll { $0 == cinemaID } }
                else if !value.excludedCinemaIds.contains(cinemaID) { value.excludedCinemaIds.append(cinemaID) }
                value.excludedCinemaIds.sort()
                override = value
            }
        )
    }
}

extension Color {
    init?(hexString: String) {
        let value = hexString.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard value.count == 6, let number = UInt(value, radix: 16) else { return nil }
        self.init(.sRGB, red: Double((number >> 16) & 0xff) / 255, green: Double((number >> 8) & 0xff) / 255, blue: Double(number & 0xff) / 255, opacity: 1)
    }
}

struct DeleteAccountView: View {
    @Environment(AccountStore.self) private var account
    @State private var confirmation = ""
    @State private var pending = false
    @State private var sent = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            PreferenceSurface {
                VStack(alignment: .leading, spacing: 10) {
                    HStack(spacing: 10) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(.red)
                        Text("Delete account")
                            .font(.headline)
                            .foregroundStyle(.red)
                    }

                    Text("Permanently delete your account and account-linked data stored by Kartiseret. This cannot be undone. Backup copies may remain until those backups expire.")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)

                    if let email = account.identity?.email {
                        Label(email, systemImage: "person.crop.circle")
                            .font(.subheadline)
                            .foregroundStyle(.white.opacity(0.82))
                            .textSelection(.enabled)
                    }
                }
            }

            if sent {
                PreferenceSurface {
                    VStack(alignment: .leading, spacing: 8) {
                        Label("Check your email", systemImage: "envelope.badge")
                            .font(.headline)
                            .foregroundStyle(.green)
                        Text("Open the confirmation link in your email. Sign in to the same account if prompted, then review and confirm deletion.")
                            .font(.subheadline)
                            .foregroundStyle(.secondary)
                    }
                }
            } else {
                PreferenceSurface {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Type DELETE to continue")
                            .font(.subheadline.weight(.semibold))
                        TextField("DELETE", text: $confirmation)
                            .textInputAutocapitalization(.characters)
                            .autocorrectionDisabled()
                            .padding(.horizontal, 12)
                            .padding(.vertical, 11)
                            .background(.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
                            .accessibilityIdentifier("account.delete.confirmation")

                        Button(role: .destructive) {
                            Task { await requestDeletion() }
                        } label: {
                            if pending { ProgressView("Sending email…") }
                            else { Label("Email me a confirmation link", systemImage: "envelope") }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(.red)
                        .disabled(pending || confirmation != "DELETE" || account.state != .signedIn)
                        .accessibilityIdentifier("account.delete.submit")
                    }
                }
            }

            if let error {
                Label(error, systemImage: "exclamationmark.circle.fill")
                    .font(.footnote)
                    .foregroundStyle(.red)
            }
        }
    }

    @MainActor private func requestDeletion() async {
        pending = true
        error = nil
        defer { pending = false }
        do {
            try await account.requestAccountDeletion()
            sent = true
            confirmation = ""
        } catch {
            self.error = error.localizedDescription
        }
    }
}

struct ConfirmAccountDeletionView: View {
    let token: String
    @Environment(AccountStore.self) private var account
    @Environment(\.dismiss) private var dismiss
    @State private var pending = false
    @State private var deleted = false
    @State private var needsManualAppleRevocation = false
    @State private var error: String?

    var body: some View {
        Form {
            if deleted {
                Section {
                    Label("Account deleted", systemImage: "checkmark.circle")
                    Text("Your account and account-linked data have been deleted.")
                    if needsManualAppleRevocation {
                        Text("To remove Kartiseret’s Apple access, open Settings → [your name] → Sign in with Apple, select Kartiseret, then tap Delete.")
                    }
                    Button("Done") { dismiss() }
                }
            } else {
                Section {
                    Text("This permanently deletes your Kartiseret account and account-linked data. This cannot be undone. Opening this link has not deleted anything.")
                    if account.state == .signedIn {
                        Text(account.identity?.email ?? "Kartiseret account")
                        Button("Confirm and delete account", role: .destructive) {
                            Task { await confirm() }
                        }
                        .disabled(pending)
                        .accessibilityIdentifier("account.delete.finalConfirmation")
                    } else {
                        Text("Sign in to the account that requested deletion, then return to this screen to confirm.")
                        NavigationLink("Sign in") { SignInView() }
                    }
                    if pending { ProgressView("Deleting account…") }
                    if let error { Text(error).foregroundStyle(.red) }
                }
            }
        }
        .navigationTitle("Confirm deletion")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() }.disabled(pending) } }
        .interactiveDismissDisabled(pending)
    }

    @MainActor private func confirm() async {
        pending = true
        error = nil
        defer { pending = false }
        do {
            let accountID = account.identity?.id
            needsManualAppleRevocation = try await account.confirmAccountDeletion(confirmationToken: token)
            if let accountID {
                await WalletTicketOfflineCache.shared.clear(accountID: accountID)
            }
            GIDSignIn.sharedInstance.signOut()
            deleted = true
        } catch let failure as APIClientError where failure.code == "APPLE_REVOCATION_FAILED" {
            error = "Apple access could not be removed right now. Request a new confirmation email and try again."
        } catch {
            self.error = "Deletion could not be completed. Check that you’re signed in to the account that requested it. If the link expired, request a new one."
        }
    }
}

struct AccountSecurityView: View {
    @Environment(AccountStore.self) private var account
    @State private var methods: [LinkedSignInMethod]?
    @State private var removing: LinkedSignInMethod?
    @State private var pending = false
    @State private var error: String?

    var body: some View {
        Form {
            Section("Sign-in methods") {
                if let methods {
                    ForEach(methods) { method in
                        if method.providerId == "credential" {
                            Label("Email and password", systemImage: "lock")
                        } else {
                            HStack {
                                Text(method.providerId == "apple" ? "Apple" :
                                     method.providerId == "google" ? "Google" : method.providerId)
                                Spacer()
                                Button("Disconnect", role: .destructive) { removing = method }
                                    .disabled(methods.count < 2 || pending)
                            }
                        }
                    }
                    if account.appleSignInAvailable && !methods.contains(where: { $0.providerId == "apple" }) {
                        SignInWithAppleControl(onCredential: connect)
                    }
                    if account.googleSignInAvailable && !methods.contains(where: { $0.providerId == "google" }) {
                        GoogleSignInControl(onCredential: connect)
                    }
                    if methods.count == 1 {
                        Text("Connect another sign-in method before disconnecting this one.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                } else if error == nil {
                    ProgressView("Loading sign-in methods…")
                }
            }
            if let methods {
                Section("Password") {
                    if methods.contains(where: { $0.providerId == "credential" }) {
                        NavigationLink("Change password") { AccountPasswordEditor(mode: .change) }
                    } else if let email = account.identity?.email, !email.isEmpty {
                        NavigationLink("Add a password") {
                            PasswordEmailRequestView(initialEmail: email, isSetup: true)
                        }
                    } else {
                        Text("Add a verified email address before setting up a password.")
                    }
                }
            }
            if let error {
                Text(error).foregroundStyle(.red)
                Button("Try again") { Task { await load() } }
            }
        }
        .navigationTitle("Account Security")
        .task { await load() }
        .refreshable { await load() }
        .confirmationDialog("Disconnect this sign-in method?", isPresented: Binding(
            get: { removing != nil },
            set: { if !$0 { removing = nil } }
        ), titleVisibility: .visible, presenting: removing) { method in
            Button("Disconnect", role: .destructive) {
                Task { await disconnect(method) }
            }
        }
    }

    private func load() async {
        do {
            methods = try await account.linkedSignInMethods()
            error = nil
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    private func connect(_ credential: NativeProviderCredential) async throws {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        try await account.linkSignInMethod(credential)
        await load()
    }

    private func disconnect(_ method: LinkedSignInMethod) async {
        guard !pending else { return }
        pending = true
        defer { pending = false }
        do {
            try await account.unlinkSignInMethod(id: method.id)
            await load()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private struct PasswordEmailRequestView: View {
    @Environment(AccountStore.self) private var account
    @State private var email: String
    @State private var pending = false
    @State private var hasSent = false
    @State private var error: String?
    let isSetup: Bool

    init(initialEmail: String, isSetup: Bool = false) {
        _email = State(initialValue: initialEmail)
        self.isSetup = isSetup
    }

    var body: some View {
        Form {
            if hasSent {
                Text("If this account can receive email, a secure link is on its way.")
            } else {
                TextField("Email address", text: $email)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(isSetup || pending)
                Button(isSetup ? "Email a setup link" : "Email a reset link") {
                    Task { await send() }
                }
                .disabled(pending || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if let error { Text(error).foregroundStyle(.red) }
        }
        .navigationTitle(isSetup ? "Add a password" : "Reset password")
    }

    private func send() async {
        guard !pending else { return }
        pending = true
        error = nil
        defer { pending = false }
        do {
            try await account.requestPasswordReset(email: email)
            hasSent = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

enum SecureAccountEmailRoute: Equatable, Identifiable, Sendable {
    case verify(token: String)
    case reset(token: String)

    var id: String {
        switch self {
        case .verify: "verify"
        case .reset: "reset"
        }
    }
}

struct SecureAccountEmailView: View {
    let route: SecureAccountEmailRoute

    var body: some View {
        switch route {
        case .verify(let token): ConfirmEmailView(token: token)
        case .reset(let token): AccountPasswordEditor(mode: .reset(token))
        }
    }
}

private struct ConfirmEmailView: View {
    @Environment(AccountStore.self) private var account
    @Environment(\.dismiss) private var dismiss
    @State private var verified: Bool?
    let token: String

    var body: some View {
        Form {
            if let verified {
                Text(verified ? "Your email is verified." : "This verification link is invalid or expired.")
                Button("Done") { dismiss() }
            } else {
                ProgressView("Verifying email…")
            }
        }
        .navigationTitle("Verify email")
        .task(id: token) {
            do {
                try await account.verifyEmail(confirmationToken: token)
                if !Task.isCancelled { verified = true }
            } catch {
                if !Task.isCancelled { verified = false }
            }
        }
    }
}

private struct AccountPasswordEditor: View {
    enum Mode {
        case change
        case reset(String)
    }

    @Environment(AccountStore.self) private var account
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var password = ""
    @State private var confirmation = ""
    @State private var pending = false
    @State private var saved = false
    @State private var error: String?
    let mode: Mode

    private var isChanging: Bool {
        if case .change = mode { return true }
        return false
    }

    var body: some View {
        Form {
            if saved {
                Text("Password updated.")
                Button("Done") { dismiss() }
            } else {
                if isChanging {
                    SecureField("Current password", text: $current).textContentType(.password)
                }
                SecureField("New password", text: $password).textContentType(.newPassword)
                SecureField("Confirm new password", text: $confirmation).textContentType(.newPassword)
                Button("Update password") { Task { await save() } }
                    .disabled(pending || password.isEmpty || confirmation.isEmpty || (isChanging && current.isEmpty))
                if let error { Text(error).foregroundStyle(.red) }
            }
        }
        .navigationTitle(isChanging ? "Change password" : "Create a new password")
    }

    private func save() async {
        guard !pending else { return }
        guard (8...128).contains(password.utf16.count) else {
            error = "Use 8 to 128 characters for your password."
            return
        }
        guard password == confirmation else {
            error = "Passwords do not match."
            return
        }
        pending = true
        error = nil
        defer { pending = false }
        do {
            switch mode {
            case .change:
                try await account.changePassword(current: current, new: password)
            case .reset(let token):
                try await account.resetPassword(new: password, confirmationToken: token)
            }
            current = ""
            password = ""
            confirmation = ""
            saved = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}
