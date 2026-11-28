plugins {
    id("com.android.application")
}

android {
    namespace = "com.syncboard.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.syncboard.app"
        minSdk = 21
        targetSdk = 34
        versionCode = 4
        versionName = "2.0.2"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.6.1")
}
