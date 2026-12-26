import java.io.File
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("org.jetbrains.kotlin.plugin.compose")
}

fun extInt(name: String, fallback: Int): Int {
  val raw = rootProject.findProperty(name) ?: return fallback
  return raw.toString().toIntOrNull() ?: fallback
}

fun resolveWearVersionCode(): Int {
  val prop = project.findProperty("wearVersionCode")?.toString()?.toIntOrNull()
  if (prop != null && prop > 0) return prop
  val env = System.getenv("WEAR_VERSION_CODE")?.toIntOrNull()
  if (env != null && env > 0) return env
  val appProp = rootProject.findProperty("android.injected.version.code")?.toString()?.toIntOrNull()
  if (appProp != null && appProp > 0) return appProp + 100000
  return 1
}

fun resolveWearVersionName(): String {
  val prop = project.findProperty("wearVersionName")?.toString()?.trim()
  if (!prop.isNullOrEmpty()) return prop
  val env = System.getenv("WEAR_VERSION_NAME")?.trim()
  if (!env.isNullOrEmpty()) return env
  val candidates = listOf(
    File(projectDir, "../src/shared/mobile-version.ts"),
    File(projectDir, "../../shared/mobile-version.ts"),
  )
  val pattern = Regex("""MOBILE_APP_VERSION\s*=\s*"([^"]+)"""")
  for (candidate in candidates) {
    if (!candidate.exists()) continue
    val match = pattern.find(candidate.readText())
    if (match != null) return match.groupValues[1]
  }
  return "5.9.0"
}

android {
  namespace = "io.christran.synx.wearapp"
  compileSdk = extInt("compileSdkVersion", 37)

  defaultConfig {
    // Must match the mobile phone app package for Wearable Data Layer and Play multi-artifact listing.
    applicationId = "io.christran.synx"
    minSdk = 30
    targetSdk = extInt("targetSdkVersion", 36)
    versionCode = resolveWearVersionCode()
    versionName = resolveWearVersionName()
  }

  signingConfigs {
    val storePath =
      project.findProperty("SYNX_UPLOAD_STORE_FILE")?.toString()
        ?: project.findProperty("android.injected.signing.store.file")?.toString()
        ?: System.getenv("SYNX_UPLOAD_STORE_FILE")
    val storePass =
      project.findProperty("SYNX_UPLOAD_STORE_PASSWORD")?.toString()
        ?: project.findProperty("android.injected.signing.store.password")?.toString()
        ?: System.getenv("SYNX_UPLOAD_STORE_PASSWORD")
    val keyAliasName =
      project.findProperty("SYNX_UPLOAD_KEY_ALIAS")?.toString()
        ?: project.findProperty("android.injected.signing.key.alias")?.toString()
        ?: System.getenv("SYNX_UPLOAD_KEY_ALIAS")
    val keyPass =
      project.findProperty("SYNX_UPLOAD_KEY_PASSWORD")?.toString()
        ?: project.findProperty("android.injected.signing.key.password")?.toString()
        ?: System.getenv("SYNX_UPLOAD_KEY_PASSWORD")

    if (!storePath.isNullOrBlank() && !storePass.isNullOrBlank() && !keyAliasName.isNullOrBlank() && !keyPass.isNullOrBlank()) {
      create("release") {
        storeFile = file(storePath)
        storePassword = storePass
        keyAlias = keyAliasName
        keyPassword = keyPass
      }
    }
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      proguardFiles(
        getDefaultProguardFile("proguard-android-optimize.txt"),
        "proguard-rules.pro"
      )
      // Reuse the phone app's release signing config when credentials are present;
      // fall back to debug signing only for unsigned local smoke builds.
      signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
    }
    debug {
      signingConfig = signingConfigs.getByName("debug")
    }
  }

  buildFeatures {
    compose = true
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
  }
}

kotlin {
  compilerOptions {
    jvmTarget.set(JvmTarget.JVM_17)
  }
}

// Mirror the phone app's :app release signing config when EAS injects it into android/app/build.gradle.
rootProject.subprojects.firstOrNull { it.name == "app" }?.afterEvaluate {
  val appAndroid = extensions.findByName("android")
  val appSigning = appAndroid?.javaClass?.methods?.firstOrNull { it.name == "getSigningConfigs" }?.invoke(appAndroid)
  val releaseMethod = appSigning?.javaClass?.methods?.firstOrNull { it.name == "findByName" && it.parameterCount == 1 }
  val appReleaseSigning = releaseMethod?.invoke(appSigning, "release")
  if (appReleaseSigning != null && android.signingConfigs.findByName("release") == null) {
    val storeFileGetter = appReleaseSigning.javaClass.methods.firstOrNull { it.name == "getStoreFile" }?.invoke(appReleaseSigning)
    if (storeFileGetter != null) {
      val storePasswordGetter = appReleaseSigning.javaClass.methods.firstOrNull { it.name == "getStorePassword" }?.invoke(appReleaseSigning) as? String
      val keyAliasGetter = appReleaseSigning.javaClass.methods.firstOrNull { it.name == "getKeyAlias" }?.invoke(appReleaseSigning) as? String
      val keyPasswordGetter = appReleaseSigning.javaClass.methods.firstOrNull { it.name == "getKeyPassword" }?.invoke(appReleaseSigning) as? String
      if (storePasswordGetter != null && keyAliasGetter != null && keyPasswordGetter != null) {
        val releaseSigning = android.signingConfigs.create("release") {
          storeFile = storeFileGetter as File
          storePassword = storePasswordGetter
          keyAlias = keyAliasGetter
          keyPassword = keyPasswordGetter
        }
        android.buildTypes.getByName("release").signingConfig = releaseSigning
      }
    }
  }
}

dependencies {
  implementation("androidx.core:core-ktx:1.16.0")
  implementation("androidx.activity:activity-compose:1.10.1")
  implementation("androidx.compose.ui:ui:1.8.2")
  implementation("androidx.compose.ui:ui-tooling-preview:1.8.2")
  implementation("androidx.wear.compose:compose-foundation:1.7.2")
  implementation("androidx.wear.compose:compose-material:1.7.1")
  implementation("androidx.wear.tiles:tiles:1.6.2")
  implementation("androidx.wear.protolayout:protolayout:1.4.2")
  implementation("com.google.android.gms:play-services-wearable:20.0.1")
  implementation("com.google.guava:guava:33.4.0-android")
}
