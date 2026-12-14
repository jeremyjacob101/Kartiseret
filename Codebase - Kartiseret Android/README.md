# Kartiseret Android

Native Android companion for Kartiseret, built with Kotlin, Jetpack Compose, Navigation Compose, and the existing `/api/v1` and Better Auth APIs. The main screens cover Discover, Now Playing and Coming Soon catalogs, searchable film details, showtimes, cinema and cinematheque schedules, account preferences, ticket alerts, Coming Soon watches, Letterboxd sources, and account deletion.

The app targets Android 16 (API 36) and supports Android 12 (API 31) and later. Use the Android Studio bundled JDK and an SDK installation with API 36.

## Open and run

Open this folder in Android Studio and select one of these build variants:

| Variant | Application ID | Data source |
| --- | --- | --- |
| `fixtureDebug` | `com.jj.kartiseret.fixture` | Offline fictional data with no Internet permission |
| `stagingDebug` | `com.jj.kartiseret.staging` | Staging API at `https://staging.seret.site` |
| `productionDebug` | `com.jj.kartiseret` | Production API at `https://seret.site` |

The fixture build is the easiest way to explore the UI before staging credentials and app-link association are configured. External links, including Google Maps and ticket links, are disabled in this build.

## Feature coverage

The web and iOS apps in this repository provide the reference for these flows. The last column describes checks that need a configured environment or a real device.

| Area | Android behavior | Verify before rollout |
| --- | --- | --- |
| Discovery | Scheduled highlights and promotions, bilingual search, new releases, rereleases, upcoming films, grid and list views | Compare the same day's catalog, ordering and artwork |
| Film and schedule | Filters, city and date selection, nearby dates, presales, ticket availability, booking links and cinema details | Check ticket vendor redirects and late screenings in Jerusalem time |
| Cinematheques | Nationwide two-week programme, venue filters and search for films outside the main catalog | Compare live programme data and check Google Maps links for cities and venues |
| Sharing | Public codes, structured and legacy dates, filter masks and cinema exclusions. Shared choices stay separate from saved defaults | Check cold and warm app opens, expired selections and links in both languages |
| Account | Guest and signed-in preferences, appearance, security, artwork rules, hidden titles, alerts, release watches and Letterboxd | Verify account changes, alert delivery and revocation on staging |
| Tickets | Multiple QR codes, offline snapshot, editing, reminders and Google Wallet | Test a real pass on a device with a test issuer account |
| Giveaway | Localized campaign artwork, deadline, terms and entry | Check active and ended campaigns on staging |
| Catalog administration | Role-gated corrections, highlights and promotions | Check admin permissions and saved changes on staging |

Help and legal pages open in the browser. If a film has left both the public catalogs and the programme, Android offers to open the original film page on the website. Web-only retained pages have no dedicated mobile detail endpoint. Android uses native platform controls, Google Wallet and Firebase messaging. No widgets are included.

## Build and verification

Run these commands from this folder:

```sh
./gradlew test
./gradlew lintFixtureDebug lintStagingDebug lintProductionDebug
./gradlew assembleFixtureDebug assembleStagingDebug assembleProductionDebug
./gradlew assembleProductionRelease bundleProductionRelease
# With an isolated English Android emulator connected
./gradlew connectedFixtureDebugAndroidTest
```

For opt-in screenshots of the English and Hebrew fixture screens, run the connected test with `-Pandroid.testInstrumentationRunnerArguments.kartiseretPreviews=true`. The Android test runner writes the PNGs to `app/build/outputs/connected_android_test_additional_output/`. These previews use fictional films and placeholder artwork.

The offline UI suite exercises schedule navigation, large-text ticket buttons, unavailable showtimes, Hebrew filters, catalog browsing, film city selection, the two-week programme, nationwide search, giveaway entry, unavailable film links and language switching. Unit tests cover featured ranking, account request contracts, admin edits, availability, shared showtime-link vectors, link parsing, canonical cinema identity matching, nearest-city location selection, offline fixture data, and the Jerusalem cinema-day/carryover rules. The link-vector test reads `packages/contracts/test-data/showtime-link-vectors.json` from the repository root.

## Android configuration checklist

Offline fixture builds and public catalog browsing require no credentials. Android uses the existing HTTPS API. Never ship database credentials, OAuth client secrets, Firebase service accounts or Wallet signing keys in the app.

### Build settings

Keep local settings in the ignored `.env.android.local` in this Android folder. Gradle reads exported variables, with Gradle properties taking precedence. To load settings for just one release build, run the following from this folder. In CI, supply the same names as environment variables. Rebuild after changing settings.

```sh
(
  set -a
  . ./.env.android.local || exit 1
  set +a
  ./gradlew bundleProductionRelease
)
```

| Production build | Where to get the value |
| --- | --- |
| `KARTISERET_PRODUCTION_GOOGLE_WEB_CLIENT_ID` | Google Cloud OAuth **Web** client ID used by the server. Also register an Android OAuth client for the package and signing SHA-1. |
| `KARTISERET_PRODUCTION_FCM_APP_ID` | Firebase Android app ID, `client_info.mobilesdk_app_id` in the matching client entry in google-services.json. |
| `KARTISERET_PRODUCTION_FCM_API_KEY` | Firebase Android client API key, `api_key[].current_key` in that entry. |
| `KARTISERET_PRODUCTION_FCM_PROJECT_ID` | Firebase project ID, `project_info.project_id`. |
| `KARTISERET_PRODUCTION_FCM_SENDER_ID` | Numeric Firebase project number, `project_info.project_number`. |
| `KARTISERET_RELEASE_STORE_FILE` | Absolute path to the Android upload keystore outside the checkout. |
| `KARTISERET_RELEASE_STORE_PASSWORD` | Keystore password from the release secret store. |
| `KARTISERET_RELEASE_KEY_ALIAS` | Upload key alias in the keystore. |
| `KARTISERET_RELEASE_KEY_PASSWORD` | Upload key password from the release secret store. |

Set all four release values together, or leave all four unset for unsigned builds. Keep the keystore and passwords private. The Google and Firebase client identifiers are embedded in builds. Provide the four Firebase values together to enable push registration. The app initializes Firebase directly and does not need a checked-in google-services.json.

Staging uses `com.jj.kartiseret.staging` and its own registrations. Production uses `com.jj.kartiseret`. These are the staging-specific names.

```properties
KARTISERET_STAGING_GOOGLE_WEB_CLIENT_ID=
KARTISERET_STAGING_FCM_APP_ID=
KARTISERET_STAGING_FCM_API_KEY=
KARTISERET_STAGING_FCM_PROJECT_ID=
KARTISERET_STAGING_FCM_SENDER_ID=
KARTISERET_STAGING_API_BASE_URL=https://staging.seret.site
KARTISERET_STAGING_LINK_HOST=staging.seret.site
```

The last two values are defaults. Use an HTTPS origin and a bare host respectively. Production uses `https://seret.site`.

### Server and worker configuration

Verify these on each deployment. None belongs in the Android build.

| Service | Settings and prerequisites |
| --- | --- |
| Google sign-in | Existing `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` on the API. Match the Android Web client ID to that server client. |
| Apple sign-in | Existing `APPLE_CLIENT_ID`, `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`. Deploy the branch's Android return page and native handoff endpoints on the auth origin. |
| Verified app links | `ANDROID_APP_LINK_PACKAGE` and `ANDROID_APP_LINK_SHA256` on the HTTPS deployment. Set the package above and the installed signing certificate's colon-separated SHA-256 fingerprint. The Play signing certificate may differ from the upload certificate. |
| Google Wallet | `GOOGLE_WALLET_CLASS_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_WALLET_PRIVATE_KEY` on the API. Use a Generic Pass class and an issuer-authorized service account. |
| Firebase delivery | `FCM_SERVICE_ACCOUNT_JSON` on the notification worker. Use the matching Firebase project with messaging send permission. |

Verify that the deployed API includes Android Wallet, push, App Links and native OAuth support. In particular, check pinned showtime shares and the admin alternatives lookup from main. Android can use embedded alternatives or a manual TMDB ID when the lookup is unavailable. Coordinate the existing migrations `20261203130000_android_push_transport.sql` and `20261203160000_allow_android_active_push_devices.sql` with the worker and API release. No database change is required for the Android UI commits themselves.

### Verification before release

1. Build and run the fixture without network access. Check English and Hebrew, a cinema-only search result, film dates and guest preferences.
2. On staging, test email verification, password reset, sign-in and provider linking. Save preferences and confirm they persist across a fresh sign-in. Check watches, Letterboxd sources and multi-city alerts.
3. Verify an app link from another app, including an eight-character shared selection. Confirm the shared filters can be discarded without changing saved preferences.
4. Import a test booking with multiple QR codes. Check offline viewing, editing and deletion, a reminder and the Wallet handoff for one and multiple admissions.
5. Enable device push and test an alert from the staging worker. Check its destination, then sign out and confirm that this device stops receiving account alerts.
6. Use a staging administrator to check film corrections, homepage highlights and promotions. Check that ordinary users cannot see those controls.
7. Build with the upload signing settings and verify the package, signing certificate and Play version code before distribution.

### Registration notes

- Enable email verification, password reset and email delivery on the selected Better Auth deployment. Apple sign-in runs in a Custom Tab with a one-time, PKCE-bound handoff. It requires no Android secret.
- Register the SHA-1 fingerprint for each Android OAuth client.
- In the city picker, tap a city to select it or its map icon to search for cinemas in that city. On a cinema page, **Open in Google Maps** opens the venue listing. Both actions fall back to a browser when Google Maps is unavailable. These [Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) require no Maps SDK, API key or billing account.
- The older `KARTISERET_GOOGLE_WEB_CLIENT_ID` key remains a staging-only fallback. Explicit environment-specific names are preferred.
- Register the Play signing certificate for production links and OAuth. Keep debug fingerprints on staging hosts.

## Language

Choose English or Hebrew in Kartiseret Preferences. Guests can change it from the You tab, and the app keeps that choice on the device. Signed-in accounts use the language saved to their Kartiseret preferences. The selection updates layout direction, translated copy, film artwork, showtime dates, and the preferred language of cinema booking links.

## Implementation notes

- Account bearer tokens are encrypted with AES-GCM. The key is stored in Android Keystore. API requests use only the configured HTTPS origin and do not follow redirects.
- Fixture mode has a separate app ID and manifest overlay that removes Internet permission. It never falls back to production data or sends account requests.
- Google credentials are obtained with Credential Manager. Email signup/sign-in use the Better Auth endpoints. Password reset requests, social-account password setup links, password changes, and email verification use native screens. Apple sign-in and provider linking use a Custom Tab with a PKCE-bound, single-use native session handoff.
- Showtime sharing uses the same route-code, date, filter-mask, and cinema identity contract as the iOS/web app. The canonical cinema identity table is generated from `packages/contracts/src/cinema-identities.ts` with `tools/generate_cinema_identities.py`.

### My Tickets and giveaway

My Tickets uses the existing authenticated ticket-pass API. It can import up to ten images from Photos or Files, read multiple QR codes per image on-device, attach multiple admissions to a booking, display saved QR codes in the app, and schedule a local reminder fifteen minutes before a screening. Screening details are reviewed and entered in the app. Image files are not uploaded or saved. Android 13 and newer require notification permission. If notifications are disabled, the app links to system notification settings. Reminder metadata is encrypted with Android Keystore and restored after reboot. Verify these flows with a test account, test QR images, and notifications enabled on the configured staging server. The giveaway uses the same campaign and entry endpoints as iOS and needs no additional Android configuration.

Camera scanning uses Google Play services. Image import remains available if the scanner module or camera is unavailable. After My Tickets syncs, it keeps an encrypted, read-only snapshot for the current session. Signing out clears that snapshot.

#### Google Wallet

Google Wallet is optional. If the server reports that Wallet is unavailable, the app keeps the QR codes visible and hides Wallet actions for the rest of the visit.

To enable it, create a Google Wallet issuer account, enable the Google Wallet API, authorize the service account in the issuer console and create a Generic Pass class. Use its full ID, such as `123456789.kartiseret`, and the account's email and PEM key for the three server settings above.

Use an issuer test account to open My Tickets and complete the Google Wallet handoff. Android offers a single save link for all admissions when its signed JWT fits Google's recommended 1,800-character safe length. For larger QR payloads, add each admission with its individual button. No Wallet secret belongs in Gradle or the APK.

#### Android push notifications

Create Android apps in Firebase for the two package IDs. Use a separate staging project for test sends. Enable Firebase Cloud Messaging. After the API and worker are ready, sign in on the matching Android build, choose **Push** or **Email and push** under Ticket alerts, enable this device and verify that a test alert opens the right screening.

#### Verified Android App Links

The fingerprint setting accepts a comma-separated list if more than one certificate needs access. Confirm that `/.well-known/assetlinks.json` returns HTTP 200 with the matching package and fingerprint. On a signed device build, run `adb shell pm verify-app-links --re-verify PACKAGE`, then check `adb shell pm get-app-links PACKAGE` and open a shared screening link from another app. Debug certificates should only be associated with test hosts.
