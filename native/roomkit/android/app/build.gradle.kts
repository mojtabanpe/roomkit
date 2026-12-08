plugins {
    id("com.android.application")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
}

/**
 * Adtrace app token (Roomkit app #3186). A public client identifier, not a secret: it ships inside every APK.
 * Precedence: environment (CI: vars.ADTRACE_APP_TOKEN || secrets.ADTRACE_APP_TOKEN), then the Gradle property
 * (-PADTRACE_APP_TOKEN=… or android/gradle.properties). Empty disables Adtrace; the app still runs.
 */
fun adtraceAppToken(): String {
    val env = System.getenv("ADTRACE_APP_TOKEN")?.trim().orEmpty()
    val token = env.ifEmpty { (findProperty("ADTRACE_APP_TOKEN") as String?)?.trim().orEmpty() }
    require(token.isEmpty() || token.matches(Regex("[A-Za-z0-9]{6,32}"))) {
        "ADTRACE_APP_TOKEN must be alphanumeric (or empty to disable Adtrace)"
    }
    return token
}

android {
    namespace = "ir.roomkit.app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    defaultConfig {
        applicationId = "ir.roomkit.app"
        minSdk = maxOf(flutter.minSdkVersion, 24)
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        buildConfigField("String", "ADTRACE_APP_TOKEN", "\"${adtraceAppToken()}\"")
    }

    buildFeatures {
        buildConfig = true
    }

    // Every flavor is signed with the same release key (ANDROID_KEYSTORE_* in CI) so each new APK updates the
    // installed one in place. Without a key (local or fork builds) release falls back to the debug key.
    signingConfigs {
        System.getenv("ANDROID_KEYSTORE_PATH")?.takeIf { it.isNotBlank() }?.let { path ->
            create("release") {
                storeFile = file(path)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    // One APK per distribution channel; each carries its store's Adtrace install-referrer plugin.
    flavorDimensions += "store"
    productFlavors {
        create("direct") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"direct\"")
        }
        create("bazaar") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"bazaar\"")
        }
        create("myket") {
            dimension = "store"
            buildConfigField("String", "STORE", "\"myket\"")
        }
    }

    buildTypes {
        debug {
            buildConfigField("String", "ADTRACE_ENVIRONMENT", "\"sandbox\"")
        }
        release {
            buildConfigField("String", "ADTRACE_ENVIRONMENT", "\"production\"")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17
    }
}

flutter {
    source = "../.."
}

dependencies {
    // Adtrace Android SDK + Google Play install referrer + advertising id.
    implementation("io.adtrace:android-sdk:3.0.1")
    implementation("com.android.installreferrer:installreferrer:2.2")
    implementation("com.google.android.gms:play-services-ads-identifier:18.2.0")
    // Store install referrers (the plugins' POMs declare no dependencies, so the store SDKs are listed too).
    "bazaarImplementation"("io.adtrace:android-sdk-plugin-cafebazaar:3.0.1")
    "bazaarImplementation"("com.github.cafebazaar:referrersdk:1.2.0")
    "myketImplementation"("io.adtrace:android-sdk-plugin-myket:3.0.1")
    "myketImplementation"("ir.myket:referrersdk:1.0.3")
}
