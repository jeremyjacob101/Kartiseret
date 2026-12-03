import CoreLocation
import MapKit
import SwiftUI

private enum SelectionSheet: String, Identifiable {
    case city
    case day

    var id: String { rawValue }
}

struct SelectionControls: View {
    @Environment(\.locale) private var locale
    @Environment(AppStore.self) private var store
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var sheet: SelectionSheet?

    var body: some View {
        let needsRoom = typeSize >= .xxxLarge
        let layout = needsRoom
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 10))
            : AnyLayout(HStackLayout(spacing: 10))

        layout {
            Button { sheet = .city } label: {
                Label(store.cityName(store.selectedCity, in: locale), systemImage: "mappin.and.ellipse")
                    .font(.subheadline.weight(.semibold))
                    .lineLimit(needsRoom ? nil : 1)
                    .minimumScaleFactor(needsRoom ? 1 : 0.75)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .buttonStyle(.bordered)
            .tint(BrandStyle.accent)
            .accessibilityIdentifier("selectedCityButton")

            HStack(spacing: 4) {
                Button { store.moveDay(by: -1) } label: {
                    Image(systemName: "chevron.left")
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .disabled(store.selectedDay <= store.today)
                .accessibilityLabel("Previous day")
                .accessibilityIdentifier("day.previous")

                Button { sheet = .day } label: {
                    Text(store.selectedDay.displayName(in: locale))
                        .font(.subheadline.weight(.semibold))
                        .lineLimit(needsRoom ? nil : 1)
                        .minimumScaleFactor(needsRoom ? 1 : 0.8)
                        .multilineTextAlignment(.center)
                        .frame(minWidth: 68)
                }
                .accessibilityIdentifier("selectedDayButton")

                Button { store.moveDay(by: 1) } label: {
                    Image(systemName: "chevron.right")
                        .frame(width: 44, height: 44)
                        .contentShape(Rectangle())
                }
                .disabled(store.selectedDay >= store.lastSelectableDay)
                .accessibilityLabel("Next day")
                .accessibilityIdentifier("day.next")
            }
            .buttonStyle(.plain)
            .padding(.horizontal, 4)
            .background(BrandStyle.surface, in: RoundedRectangle(cornerRadius: 10))
            .layoutPriority(1)
        }
        .tint(.white)
        .frame(maxWidth: .infinity, alignment: .leading)
        .sheet(item: $sheet) { destination in
            switch destination {
            case .city:
                CityPickerSheet()
            case .day:
                DayPickerSheet()
            }
        }
    }
}

struct CityPickerSheet: View {
    @Environment(\.locale) private var locale
    @Environment(AppStore.self) private var store
    @Environment(AccountStore.self) private var account
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var locator = CityLocationRequest()

    private var filteredCities: [City] {
        let search = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !search.isEmpty else { return store.cities }
        return store.cities.filter { $0.matchesSearch(search) }
    }

    var body: some View {
        NavigationStack {
            Group {
                if store.isLoadingCities && !store.citiesLoaded {
                    LoadingState(message: "Loading cities…")
                } else if store.cities.isEmpty, let error = store.cityError {
                    ErrorState(message: error) {
                        Task { await store.loadCities(forceRefresh: true) }
                    }
                    .padding()
                } else {
                    List {
                        if let cityError = store.cityError {
                            Section {
                                InlineError(message: cityError) {
                                    Task { await store.loadCities(forceRefresh: true) }
                                }
                                .listRowBackground(Color.clear)
                            }
                        }
                        if !store.theaters.isEmpty {
                            NavigationLink("Choose on map") {
                                CityTheaterMap(theaters: store.theaters, onSelect: selectCity)
                            }
                        }
                        Button {
                            locator.request()
                        } label: {
                            Label("Use my location", systemImage: "location")
                        }
                        .disabled(locator.pending)
                        if locator.failed {
                            Text("Location is unavailable. You can still choose a city.")
                                .foregroundStyle(.secondary)
                        }
                        ForEach(filteredCities) { city in
                            Button {
                                selectCity(city.name)
                            } label: {
                                HStack {
                                    Text(city.name(in: locale)).foregroundStyle(.primary)
                                    Spacer()
                                    if city.name == store.selectedCity {
                                        Image(systemName: "checkmark")
                                            .foregroundStyle(BrandStyle.accent)
                                    }
                                }
                            }
                            .accessibilityIdentifier("city.\(city.name.lowercased().replacingOccurrences(of: " ", with: "-"))")
                        }
                    }
                    .listStyle(.plain)
                    .searchable(text: $query, prompt: "Search cities")
                }
            }
            .onChange(of: locator.coordinate) { _, coordinate in
                guard let coordinate,
                      let city = City.nearest(to: coordinate, in: store.cities) else { return }
                selectCity(city.name)
            }
            .navigationTitle("Choose city")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .task { await store.loadCities() }
    }

    private func selectCity(_ name: String) {
        store.selectCity(name)
        Task { await account.saveLocation(name) }
        dismiss()
    }
}

@MainActor
@Observable
private final class CityLocationRequest: NSObject, CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private(set) var pending = false
    private(set) var failed = false
    private(set) var coordinate: CityCoordinate?

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyKilometer
    }

    func request() {
        failed = false
        coordinate = nil
        pending = true
        updateAuthorization(manager.authorizationStatus)
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let status = manager.authorizationStatus
        Task { @MainActor in
            guard pending, status != .notDetermined else { return }
            updateAuthorization(status)
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let coordinates = locations.last(where: { $0.horizontalAccuracy >= 0 })?.coordinate
        let latest = coordinates.map { CityCoordinate(latitude: $0.latitude, longitude: $0.longitude) }
        Task { @MainActor in
            pending = false
            coordinate = latest
            failed = latest == nil
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: any Error) {
        Task { @MainActor in
            pending = false
            failed = true
        }
    }

    private func updateAuthorization(_ status: CLAuthorizationStatus) {
        switch status {
        case .notDetermined: manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways: manager.requestLocation()
        default:
            failed = true
            pending = false
        }
    }
}

private struct CityTheaterMap: View {
    @Environment(\.locale) private var locale
    let theaters: [Theater]
    let onSelect: (String) -> Void
    @State private var selectedTheater: Theater?

    var body: some View {
        Map(initialPosition: .region(MKCoordinateRegion(
            center: CLLocationCoordinate2D(latitude: 31.6, longitude: 34.9),
            span: MKCoordinateSpan(latitudeDelta: 3, longitudeDelta: 2)
        ))) {
            ForEach(theaters) { theater in
                if let latitude = theater.lat, let longitude = theater.lng, theater.city != nil {
                    let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
                    if CLLocationCoordinate2DIsValid(coordinate) {
                        Annotation(theaterName(theater), coordinate: coordinate) {
                            Button {
                                selectedTheater = theater
                            } label: {
                                Image(systemName: "film.circle.fill")
                                    .font(.title)
                                    .foregroundStyle(BrandStyle.accent)
                                    .padding(4)
                                    .background(.regularMaterial, in: Circle())
                            }
                            .accessibilityLabel(theaterName(theater))
                        }
                    }
                }
            }
        }
        .navigationTitle("Cinema map")
        .safeAreaInset(edge: .bottom) {
            if let theater = selectedTheater, let city = theater.city {
                VStack(alignment: .leading, spacing: 6) {
                    Text(theaterName(theater)).font(.headline)
                    if let address = (locale.kartiseretIsHebrew ? theater.hebrewAddress : nil) ?? theater.address {
                        Text(address).font(.subheadline)
                    }
                    Button("Select \(city.name(in: locale))") { onSelect(city.name) }
                        .buttonStyle(.borderedProminent)
                }
                .padding()
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(.regularMaterial)
            }
        }
    }

    private func theaterName(_ theater: Theater) -> String {
        (locale.kartiseretIsHebrew ? theater.hebrewName : nil) ?? theater.theaterName ?? ""
    }
}

private struct DayPickerSheet: View {
    @Environment(AppStore.self) private var store
    @Environment(\.dismiss) private var dismiss
    @State private var selectedDate = Date.now

    private var selectableRange: ClosedRange<Date> {
        store.today.date...store.lastSelectableDay.date
    }

    var body: some View {
        NavigationStack {
            DatePicker(
                "Showtime day",
                selection: $selectedDate,
                in: selectableRange,
                displayedComponents: .date
            )
            .datePickerStyle(.graphical)
            .environment(\.calendar, CinemaDay.calendar)
            .environment(\.timeZone, CinemaDay.timeZone)
            .padding(.horizontal, 12)
            .accessibilityIdentifier("cinemaDayDatePicker")
            .navigationTitle("Choose day")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        if let day = CinemaDay(date: selectedDate) { store.selectDay(day) }
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .onAppear { selectedDate = store.selectedDay.date }
    }
}
