plugins { id("com.android.application") }

android {
    namespace = "app.connection.terminal"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.connection.terminal"
        minSdk = 26
        targetSdk = 35
        versionCode = 10
        versionName = "0.8.0"
    }
    buildFeatures { buildConfig = true }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    // Reuse the offline debug certificate so Gradle builds can update that APK in place.
    val localDebugKey = rootProject.projectDir.parentFile.resolve(".tools/android-signing/debug.keystore")
    if (localDebugKey.isFile) {
        signingConfigs.getByName("debug") {
            storeFile = localDebugKey
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    buildTypes {
        release { isMinifyEnabled = false }
    }
}

val sourceRoot = rootProject.projectDir.parentFile
val syncWebAssets by tasks.registering(Copy::class) {
    from(sourceRoot.resolve("web"))
    from(sourceRoot.resolve("node_modules/@xterm/xterm/lib")) { include("xterm.js"); into("vendor") }
    from(sourceRoot.resolve("node_modules/@xterm/xterm/css")) { include("xterm.css"); into("vendor") }
    from(sourceRoot.resolve("node_modules/@xterm/xterm/LICENSE")) { into("vendor"); rename { "XTERM-LICENSE.txt" } }
    into(layout.projectDirectory.dir("src/main/assets/web"))
    doFirst {
        check(sourceRoot.resolve("node_modules/@xterm/xterm/lib/xterm.js").isFile) { "请先在项目根目录执行 npm install。" }
        for (asset in listOf("editor.js", "preview.js", "pdf.mjs", "pdf.worker.mjs", "katex.min.css", "IDE-LICENSES.txt")) {
            check(sourceRoot.resolve("web/vendor/$asset").isFile) { "缺少工作台资源 $asset，请先运行 Install-Workbench.cmd 或 npm run build:web。" }
        }
    }
}
tasks.named("preBuild") { dependsOn(syncWebAssets) }
