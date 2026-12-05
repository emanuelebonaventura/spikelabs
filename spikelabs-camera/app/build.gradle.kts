import java.util.Properties

plugins {
    id("com.android.application")
}

// Chiave di firma della versione definitiva: fuori dal progetto e da Drive, solo su questo PC
// (%LOCALAPPDATA%\SpikeLabs/firma). Senza la stessa chiave gli aggiornamenti non si installano sopra.
val firma = Properties().apply {
    val f = File(System.getenv("LOCALAPPDATA") ?: "", "SpikeLabs/firma/spikelabs-camera.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "it.spikelabs.camera"
    compileSdk = 37

    defaultConfig {
        applicationId = "it.spikelabs.camera"
        minSdk = 34
        targetSdk = 36
        versionCode = 10
        versionName = "1.8"
    }

    signingConfigs {
        create("spikelabs") {
            if (firma.isNotEmpty()) {
                storeFile = file(firma.getProperty("storeFile"))
                storePassword = firma.getProperty("storePassword")
                keyAlias = firma.getProperty("keyAlias")
                keyPassword = firma.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        // versione di prova installabile accanto a quella vera (abbinamento separato)
        debug {
            applicationIdSuffix = ".prova"
        }
        release {
            isMinifyEnabled = false
            if (firma.isNotEmpty()) signingConfig = signingConfigs.getByName("spikelabs")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // libsrt per Android (Apache 2.0): invio SRT cifrato verso il PC
    implementation("io.github.thibaultbee.srtdroid:srtdroid-core:1.10.1")
    // lettura del QR di abbinamento (Apache 2.0, senza Google Play Services)
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    implementation("androidx.activity:activity-ktx:1.11.0")
    implementation("androidx.core:core-ktx:1.17.0")
    testImplementation("junit:junit:4.13.2")
}
