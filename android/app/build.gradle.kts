// 拍到 Android — thin native host, built the same way as the other JoshLabs apps (OpenBizBooks).
// The UI is the shared web bundle (copied into src/main/assets/web by scripts/build-android.sh,
// git-ignored) and hot-updated from pd.joshlabs.app by PackStore. Native: gallery saving
// (DCIM/拍到), Chinese text-to-speech, camera/microphone, share sheet, self-update.
plugins {
    id("com.android.application")
}

android {
    namespace = "app.joshlabs.paidao"
    compileSdk = 37

    buildFeatures {
        buildConfig = true
    }

    defaultConfig {
        applicationId = "app.joshlabs.paidao"
        minSdk = 29 // MediaStore RELATIVE_PATH (DCIM/拍到)
        targetSdk = 36
        // scripts/build-android.sh passes 100 + the git commit count, so every build is newer than
        // the last and AppUpdater can compare versionCode with pd.joshlabs.app/android/latest.json.
        val code = (project.findProperty("paidaoVersionCode") as String?)?.toInt() ?: 1
        versionCode = code
        versionName = "1.0.${code - 100}"
    }

    flavorDimensions += "channel"
    productFlavors {
        create("sideload") {
            dimension = "channel"
            buildConfigField("boolean", "ENABLE_SELF_UPDATE", "true")
        }
        create("play") {
            dimension = "channel"
            buildConfigField("boolean", "ENABLE_SELF_UPDATE", "false")
        }
    }

    // Self-update needs every APK signed with the same key (else Android refuses the upgrade and
    // the owner would have to uninstall). The key lives in APP/00 like the other apps' keys (backed
    // up); -PpaidaoKeystore=… points elsewhere (e.g. a cloud build).
    val key = file(
        (project.findProperty("paidaoKeystore") as String?)
            ?: (System.getProperty("user.home") + "/Desktop/APP/00/projects/Paidao/android/signing.keystore")
    )
    if (key.exists()) {
        signingConfigs.getByName("debug") {
            storeFile = key
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }

    buildTypes {
        release {
            // R8 keeps the APK small for self-updates (≈1.5 MB instead of ≈7 MB); the default
            // rules keep every @JavascriptInterface method the page calls.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            if (key.exists()) signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.19.0")
    implementation("androidx.activity:activity:1.13.0")
    implementation("androidx.webkit:webkit:1.12.1")
}
