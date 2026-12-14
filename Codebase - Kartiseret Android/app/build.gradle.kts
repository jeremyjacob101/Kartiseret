plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// Prefer explicit Gradle properties, with the same names available to CI as environment variables.
fun setting(name: String) = providers.gradleProperty(name).orElse(providers.environmentVariable(name))

fun firebaseValue(name: String, environment: String): String {
    val value = setting("KARTISERET_${environment}_FCM_$name").orNull.orEmpty()
    require(value.matches(Regex("[A-Za-z0-9:_-]*"))) { "Invalid Firebase $name value." }
    return "\"$value\""
}

fun buildConfigString(value: String): String =
    "\"${value.replace("\\", "\\\\").replace("\"", "\\\"")}\""

val stagingOrigin = setting("KARTISERET_STAGING_API_BASE_URL").orNull?.trimEnd('/') ?: "https://staging.seret.site"
val stagingHost = setting("KARTISERET_STAGING_LINK_HOST").orNull ?: "staging.seret.site"
require(stagingOrigin.matches(Regex("https://[A-Za-z0-9.-]+(:[0-9]{1,5})?"))) {
    "KARTISERET_STAGING_API_BASE_URL must be an HTTPS origin."
}
require(stagingHost.matches(Regex("[A-Za-z0-9.-]+"))) { "KARTISERET_STAGING_LINK_HOST must be a hostname." }

val googleMapsApiKey = setting("KARTISERET_GOOGLE_MAPS_API_KEY").orNull.orEmpty()
require(googleMapsApiKey.matches(Regex("[A-Za-z0-9_-]*"))) { "Invalid Google Maps API key value." }

val stagingGoogleWebClientId = setting("KARTISERET_STAGING_GOOGLE_WEB_CLIENT_ID").orNull
    ?: setting("KARTISERET_GOOGLE_WEB_CLIENT_ID").orNull.orEmpty()
val productionGoogleWebClientId = setting("KARTISERET_PRODUCTION_GOOGLE_WEB_CLIENT_ID").orNull.orEmpty()

val releaseSigningPropertyNames = listOf(
    "KARTISERET_RELEASE_STORE_FILE",
    "KARTISERET_RELEASE_STORE_PASSWORD",
    "KARTISERET_RELEASE_KEY_ALIAS",
    "KARTISERET_RELEASE_KEY_PASSWORD"
)
val releaseSigningValues = releaseSigningPropertyNames.associateWith { name ->
    setting(name).orNull?.takeIf(String::isNotBlank)
}
val releaseSigningConfigured = releaseSigningValues.values.any { it != null }
require(!releaseSigningConfigured || releaseSigningValues.values.all { it != null }) {
    "Set all four KARTISERET_RELEASE_* signing properties together to sign release builds."
}

android {
    namespace = "com.jj.kartiseret"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.jj.kartiseret"
        minSdk = 31
        targetSdk = 36
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "API_BASE_URL", "\"https://seret.site\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"\"")
        buildConfigField("String", "APP_LINK_HOST", "\"seret.site\"")
        buildConfigField("String", "GOOGLE_MAPS_API_KEY", "\"$googleMapsApiKey\"")
        manifestPlaceholders["googleMapsApiKey"] = googleMapsApiKey
        manifestPlaceholders["appLinkHost"] = "seret.site"
        listOf("APP_ID", "API_KEY", "PROJECT_ID", "SENDER_ID").forEach {
            buildConfigField("String", "FCM_$it", firebaseValue(it, "PRODUCTION"))
        }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    flavorDimensions += "environment"
    signingConfigs {
        if (releaseSigningConfigured) {
            create("releaseUpload") {
                storeFile = file(releaseSigningValues.getValue("KARTISERET_RELEASE_STORE_FILE")!!)
                storePassword = releaseSigningValues.getValue("KARTISERET_RELEASE_STORE_PASSWORD")
                keyAlias = releaseSigningValues.getValue("KARTISERET_RELEASE_KEY_ALIAS")
                keyPassword = releaseSigningValues.getValue("KARTISERET_RELEASE_KEY_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (releaseSigningConfigured) {
                signingConfig = signingConfigs.getByName("releaseUpload")
            }
        }
    }
    productFlavors {
        create("staging") {
            dimension = "environment"
            listOf("APP_ID", "API_KEY", "PROJECT_ID", "SENDER_ID").forEach {
                buildConfigField("String", "FCM_$it", firebaseValue(it, "STAGING"))
            }
            applicationIdSuffix = ".staging"
            buildConfigField("String", "API_BASE_URL", buildConfigString(stagingOrigin))
            buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", buildConfigString(stagingGoogleWebClientId))
            buildConfigField("String", "APP_LINK_HOST", buildConfigString(stagingHost))
            buildConfigField("String", "GOOGLE_MAPS_API_KEY", "\"$googleMapsApiKey\"")
            manifestPlaceholders["googleMapsApiKey"] = googleMapsApiKey
            manifestPlaceholders["appLinkHost"] = stagingHost
        }
        create("production") {
            dimension = "environment"
            buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", buildConfigString(productionGoogleWebClientId))
        }
        create("fixture") {
            dimension = "environment"
            listOf("APP_ID", "API_KEY", "PROJECT_ID", "SENDER_ID").forEach {
                buildConfigField("String", "FCM_$it", "\"\"")
            }
            applicationIdSuffix = ".fixture"
            buildConfigField("String", "API_BASE_URL", "\"https://seret.site\"")
            buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"\"")
            buildConfigField("String", "APP_LINK_HOST", "\"invalid.local\"")
            buildConfigField("String", "GOOGLE_MAPS_API_KEY", "\"\"")
            manifestPlaceholders["googleMapsApiKey"] = ""
            manifestPlaceholders["appLinkHost"] = "invalid.local"
        }
    }
    // The in-app language selector must also work offline after Play delivery.
    bundle { language { enableSplit = false } }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    // 1.9.x remains compatible with this module's AGP 8.13 / compileSdk 36.
    val composeBom = platform("androidx.compose:compose-bom:2025.10.00")
    implementation(composeBom)
    implementation("androidx.activity:activity-compose:1.12.0")
    implementation("androidx.browser:browser:1.10.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.9.6")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.10.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.10.0")
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    implementation("com.google.maps.android:maps-compose:6.4.4")
    implementation("com.google.firebase:firebase-messaging:25.0.1")
    implementation("com.google.zxing:core:3.5.3")
    implementation("io.coil-kt:coil-compose:2.7.0")
    implementation("com.squareup.okhttp3:okhttp:5.3.2")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.9.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation(composeBom)
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
