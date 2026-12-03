# Kartiseret Android

Native Android companion for Kartiseret, built with Kotlin, Jetpack Compose, Navigation Compose, and the existing `/api/v1` and Better Auth APIs. The main screens cover Discover, Now Playing and Coming Soon catalogs, searchable film details, showtimes, cinema and cinematheque schedules, account preferences, ticket alerts, Coming Soon watches, Letterboxd sources, and account deletion.

The app compiles and targets Android 16 (API 36); Android 12 (API 31) is the minimum supported version.

## Open and run

Open this folder in Android Studio and select one of these build variants:

| Variant | Application ID | Data source |
| --- | --- | --- |
| `fixtureDebug` | `com.jj.kartiseret.fixture` | Deterministic fictional data; works offline and has no Internet permission |
| `stagingDebug` | `com.jj.kartiseret.staging` | Staging API; defaults to `https://staging.seret.site` |
| `productionDebug` | `com.jj.kartiseret` | Production API at `https://seret.site` |

The fixture build is the easiest way to explore the UI before staging credentials and app-link association are configured. Its ticket and map URLs point to reserved example domains and do not represent real bookings.

## Build and verification

Run these commands from this folder:

```sh
./gradlew testStagingDebugUnitTest testFixtureDebugUnitTest
./gradlew lintStagingDebug lintFixtureDebug
./gradlew assembleStagingDebug assembleFixtureDebug assembleProductionDebug
```

Unit tests cover the shared showtime-link vectors, link parsing, canonical cinema identity matching, offline fixture data, and the Jerusalem cinema-day/carryover rules. The link-vector test reads `packages/contracts/test-data/showtime-link-vectors.json` from the repository root.

## Staging configuration

Staging has safe build defaults, so the Android project compiles without Google or signing credentials. Override values with Gradle properties (for local builds, keep private values in a local Gradle properties file rather than committing them):

```properties
KARTISERET_STAGING_API_BASE_URL=https://staging.seret.site
KARTISERET_STAGING_LINK_HOST=staging.seret.site
KARTISERET_GOOGLE_WEB_CLIENT_ID=
```

Pass a property at build time with `-PKEY=value`, or add it to the user's `~/.gradle/gradle.properties`. `KARTISERET_STAGING_LINK_HOST` must be the host serving the corresponding Android Digital Asset Links file; it is intentionally configurable independently from the API origin.

### Registrations needed for real account sign-in

- **Email and password:** the selected API origin must have Better Auth email/password sign-in enabled. Signup verification and password reset emails must be configured by the server.
- **Google:** register an Android OAuth client with the staging package name and the SHA-1 signing-certificate fingerprint used to install the build. Configure the server-side Google OAuth credentials in Better Auth. Set `KARTISERET_GOOGLE_WEB_CLIENT_ID` to the Google **Web** client ID used as the Credential Manager server client ID. Do not put a Google client secret, Better Auth secret, bearer token, or private key in this repository.
- **Apple:** Apple sign-in and account-provider management continue through the Kartiseret website in a Custom Tab; no native Apple sign-in credential is configured in this Android module.
- **Universal links:** after choosing the staging host and signing certificate, publish `/.well-known/assetlinks.json` on that HTTPS host with package `com.jj.kartiseret.staging` and the SHA-256 fingerprint of the signing certificate. Production needs its own association for `com.jj.kartiseret` and its production host/signing certificate. The app validates the host and supported routes before acting on a link.
- **Release distribution:** before publishing, create and protect the Android release signing key, configure Play App Signing, and register the final Play signing certificate in Google OAuth and Digital Asset Links. Keep keystore files and passwords outside source control.

The staging API URL and staging link host can point at an existing environment; no registration is required to build or run the offline fixture. Production sign-in and verified links become usable once the matching server configuration, OAuth clients, and Digital Asset Links association exist.

## Language

Choose English or Hebrew in Kartiseret Preferences. Guests can change it from the You tab, and the app keeps that choice on the device. Signed-in accounts use the language saved to their Kartiseret preferences. The selection updates layout direction, translated copy, film artwork, showtime dates, and the preferred language of cinema booking links.

## Implementation notes

- Account bearer tokens are encrypted with AES-GCM; the key is stored in Android Keystore. API requests use only the configured HTTPS origin and do not follow redirects.
- Fixture mode has a separate app ID and manifest overlay that removes Internet permission. It never falls back to production data or sends account requests.
- Google credentials are obtained with Credential Manager. Email signup/sign-in use the Better Auth endpoints. Password reset requests, secure reset links, password changes, and email verification use native screens. Apple sign-in opens the configured website.
- Showtime sharing uses the same route-code, date, filter-mask, and cinema identity contract as the iOS/web app. The canonical cinema identity table is generated from `packages/contracts/src/cinema-identities.ts` with `tools/generate_cinema_identities.py`.

### My Tickets and giveaway

My Tickets uses the existing authenticated ticket-pass API. It can import QR images, attach multiple admissions to a booking, and display saved QR codes in the app. Verify these flows with a test account and test QR images on the configured staging server. The giveaway uses the same campaign and entry endpoints as iOS and needs no additional Android configuration.

Camera scanning uses Google Play services. Image import remains available if the scanner module or camera is unavailable. After My Tickets syncs, it keeps an encrypted, read-only snapshot for the current session. Signing out clears that snapshot.

#### Google Wallet

Create a Google Wallet issuer account, enable Google Wallet API, authorize a Google Cloud service account in the issuer console, and create a Generic Pass class for Kartiseret admissions. Configure these variables on the **server** that handles the Android API:

| Environment variable | Value |
| --- | --- |
| `GOOGLE_WALLET_CLASS_ID` | Full Generic Pass class ID, such as `123456789.kartiseret`. |
| `GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL` | Authorized service account email. |
| `GOOGLE_WALLET_PRIVATE_KEY` | Service account PEM signing key. Keep it in the server secret store. |

Use an issuer test account to open My Tickets, select a saved admission, and complete the Google Wallet handoff. The server signs a separate pass for each admission. No Wallet secret belongs in Gradle or the APK.

#### Android push notifications

Create Android apps in Firebase for the staging and production package IDs. Enable Firebase Cloud Messaging and use a staging Firebase project for staging sends. Copy the matching Firebase Android client configuration into Gradle properties. For staging, use `KARTISERET_STAGING_FCM_APP_ID`, `KARTISERET_STAGING_FCM_API_KEY`, `KARTISERET_STAGING_FCM_PROJECT_ID`, and `KARTISERET_STAGING_FCM_SENDER_ID`. For production, use the same suffixes with the `KARTISERET_PRODUCTION_FCM_` prefix. These are the Firebase Android app ID, API key, project ID, and numeric project number respectively.

On the matching notification worker, set `FCM_SERVICE_ACCOUNT_JSON` to the Firebase service account JSON with Firebase Cloud Messaging send permission. Keep this credential in worker secrets. Apply the Android push transport migration before deploying the worker and API. After deployment, sign in on the matching Android build, choose **Push** or **Email and push** under Ticket alerts, enable this device, and verify an alert opens the right screening.

#### Verified Android App Links

On each HTTPS deployment, configure `ANDROID_APP_LINK_PACKAGE` and `ANDROID_APP_LINK_SHA256`. Use `com.jj.kartiseret.staging` on staging and `com.jj.kartiseret` on production. Set the fingerprint to the SHA-256 fingerprint of the certificate that signs the installed app. The setting accepts a comma-separated list if more than one certificate needs access. For Play distribution, use the Play App Signing certificate.

Confirm that `/.well-known/assetlinks.json` returns HTTP 200 with the matching package and fingerprint. On a signed device build, run `adb shell pm verify-app-links --re-verify PACKAGE`, then check `adb shell pm get-app-links PACKAGE` and open a shared screening link from another app. Debug certificates should only be associated with test hosts.
