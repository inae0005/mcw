param(
    [string]$JdkHome = $env:JAVA_HOME,
    [string]$SdkRoot = $env:ANDROID_HOME
)
. "$PSScriptRoot\common.ps1"

# No downloads or global configuration changes. Outputs and the debug key stay in this project.
if (!$SdkRoot) { $SdkRoot = $env:ANDROID_SDK_ROOT }
if (!$SdkRoot) { $SdkRoot = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (!$JdkHome) {
    foreach ($candidate in @((Join-Path $ProjectRoot '.tools\jdk'), (Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'))) {
        if (Test-Path -LiteralPath "$candidate\bin\javac.exe") { $JdkHome = $candidate; break }
    }
}
if (!$JdkHome -or !(Test-Path -LiteralPath "$JdkHome\bin\javac.exe")) {
    throw 'Pass -JdkHome <JDK 17 or 21 directory>, or set JAVA_HOME. See docs/android.md.'
}
$JdkHome = (Resolve-Path -LiteralPath $JdkHome).Path
$SdkRoot = (Resolve-Path -LiteralPath $SdkRoot).Path
$java = Join-Path $JdkHome 'bin\java.exe'
$javac = Join-Path $JdkHome 'bin\javac.exe'
$keytool = Join-Path $JdkHome 'bin\keytool.exe'
$jdkVersion = (& $javac -version 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $jdkVersion -notmatch 'javac (17|21)\.') { throw "JDK 17 or 21 is required; found $jdkVersion" }

# Read the same version/SDK values as the Gradle build; fail rather than silently drifting.
$gradleConfig = [IO.File]::ReadAllText((Join-Path $ProjectRoot 'android\app\build.gradle.kts'))
function Config-Number([string]$name) {
    $match = [regex]::Match($gradleConfig, "(?m)^\s*$name\s*=\s*(\d+)\s*$")
    if (!$match.Success) { throw "Cannot read $name from app/build.gradle.kts" }
    return $match.Groups[1].Value
}
function Config-String([string]$name) {
    $match = [regex]::Match($gradleConfig, ('(?m)^\s*' + $name + '\s*=\s*"([a-zA-Z0-9._-]+)"\s*$'))
    if (!$match.Success) { throw "Cannot read $name from app/build.gradle.kts" }
    return $match.Groups[1].Value
}
$compileSdk = Config-Number 'compileSdk'
$minSdk = Config-Number 'minSdk'
$targetSdk = Config-Number 'targetSdk'
$versionCode = Config-Number 'versionCode'
$versionName = Config-String 'versionName'
$applicationId = Config-String 'applicationId'
if ($gradleConfig -match '(?m)^\s*dependencies\s*\{' -or (Get-ChildItem -LiteralPath "$ProjectRoot\android\app\src" -Recurse -Filter *.kt)) {
    throw 'This offline build supports the Java/framework-only app. Use Gradle after adding external dependencies or Kotlin.'
}
$buildTools = Join-Path $SdkRoot 'build-tools\35.0.0'
$androidJar = Join-Path $SdkRoot "platforms\android-$compileSdk\android.jar"
$aapt2 = Join-Path $buildTools 'aapt2.exe'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$d8Jar = Join-Path $buildTools 'lib\d8.jar'
$signerJar = Join-Path $buildTools 'lib\apksigner.jar'
foreach ($required in @($androidJar, $aapt2, $zipalign, $d8Jar, $signerJar, $keytool)) {
    if (!(Test-Path -LiteralPath $required)) { throw "Missing build tool: $required" }
}
function Run-Tool([string]$File, [string[]]$Arguments) {
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Build tool failed ($LASTEXITCODE): $File" }
}
function Write-Utf8([string]$Path, [string]$Value) {
    [IO.File]::WriteAllText($Path, $Value, (New-Object Text.UTF8Encoding($false)))
}

$build = Join-Path $ProjectRoot ('.tools\android-offline\build-' + [guid]::NewGuid().ToString('N'))
$generated = Join-Path $build 'generated'
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
$output = Join-Path $ProjectRoot 'artifacts'
$signing = Join-Path $ProjectRoot '.tools\android-signing'
foreach ($directory in @($build, $generated, $classes, $dex, $output, $signing)) {
    New-Item -ItemType Directory -Force -Path $directory | Out-Null
}
Write-Host "Building Connection $versionName offline with $jdkVersion and SDK $compileSdk..."
Run-Tool (Find-ConnectionNode) @((Join-Path $PSScriptRoot 'sync-android-assets.mjs'))

# javac's ZIP filesystem performs metadata operations when closing a classpath archive.
# Stage this readable SDK input locally so every such operation stays in the workspace.
$localAndroidJar = Join-Path $build 'android.jar'
Copy-Item -LiteralPath $androidJar -Destination $localAndroidJar
if ((Get-FileHash -LiteralPath $androidJar).Hash -ne (Get-FileHash -LiteralPath $localAndroidJar).Hash) {
    throw 'Staged Android platform JAR failed its integrity check.'
}
$androidJar = $localAndroidJar

$main = Join-Path $ProjectRoot 'android\app\src\main'
[xml]$manifest = [IO.File]::ReadAllText((Join-Path $main 'AndroidManifest.xml'))
$androidNs = 'http://schemas.android.com/apk/res/android'
$manifest.DocumentElement.SetAttribute('package', $applicationId)
$manifest.DocumentElement.SetAttribute('versionCode', $androidNs, $versionCode) | Out-Null
$manifest.DocumentElement.SetAttribute('versionName', $androidNs, $versionName) | Out-Null
$manifest.SelectSingleNode('/manifest/application').SetAttribute('debuggable', $androidNs, 'true') | Out-Null
$usesSdk = $manifest.CreateElement('uses-sdk')
$usesSdk.SetAttribute('minSdkVersion', $androidNs, $minSdk) | Out-Null
$usesSdk.SetAttribute('targetSdkVersion', $androidNs, $targetSdk) | Out-Null
$manifest.DocumentElement.PrependChild($usesSdk) | Out-Null
$manifestPath = Join-Path $build 'AndroidManifest.xml'
$manifest.Save($manifestPath)

$resources = Join-Path $build 'resources.zip'
$unsignedApk = Join-Path $build 'unsigned.apk'
Run-Tool $aapt2 @('compile', '--dir', (Join-Path $main 'res'), '-o', $resources)
Run-Tool $aapt2 @('link', '-o', $unsignedApk, '-I', $androidJar, '--manifest', $manifestPath,
    '--java', $generated, $resources)
$packagePath = Join-Path $generated ($applicationId.Replace('.', '\'))
New-Item -ItemType Directory -Force -Path $packagePath | Out-Null
Write-Utf8 (Join-Path $packagePath 'BuildConfig.java') @"
package $applicationId;
public final class BuildConfig {
    public static final boolean DEBUG = true;
    public static final String APPLICATION_ID = "$applicationId";
    public static final String BUILD_TYPE = "debug";
    public static final int VERSION_CODE = $versionCode;
    public static final String VERSION_NAME = "$versionName";
}
"@
$sources = @(Get-ChildItem -LiteralPath (Join-Path $main 'java'), $generated -Recurse -Filter *.java | Select-Object -ExpandProperty FullName)
if ($sources.Count -eq 0) { throw 'No Java sources found.' }
$sourceList = Join-Path $build 'sources.txt'
Write-Utf8 $sourceList (($sources | ForEach-Object { '"' + $_.Replace('\', '/') + '"' }) -join "`n")
Run-Tool $javac @('-J-Dfile.encoding=UTF-8', '-J-Duser.language=en', '--release', '17', '-encoding', 'UTF-8', '-classpath', $androidJar, '-d', $classes, "@$sourceList")
$classJar = Join-Path $build 'classes.jar'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory($classes, $classJar, [IO.Compression.CompressionLevel]::Optimal, $false)
Run-Tool $java @('-Dfile.encoding=UTF-8', '-Duser.language=en', '-cp', $d8Jar, 'com.android.tools.r8.D8',
    '--debug', '--min-api', $minSdk, '--lib', $androidJar, '--output', $dex, $classJar)

Add-Type -AssemblyName System.IO.Compression.FileSystem
$dexFiles = @(Get-ChildItem -LiteralPath $dex -Filter classes*.dex)
if ($dexFiles.Count -eq 0) { throw 'D8 did not produce a DEX file.' }
$apkZip = [IO.Compression.ZipFile]::Open($unsignedApk, [IO.Compression.ZipArchiveMode]::Update)
$assetRoot = Join-Path $main 'assets'
$assetFiles = @(Get-ChildItem -LiteralPath $assetRoot -Recurse -File)
try {
    # SDK aapt2 on Windows may retain backslashes in nested asset paths. APK names
    # must use '/' for Android AssetManager, so add assets with explicit ZIP names.
    foreach ($file in $assetFiles) {
        $entryName = 'assets/' + $file.FullName.Substring($assetRoot.Length + 1).Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apkZip, $file.FullName, $entryName, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
    foreach ($file in $dexFiles) {
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apkZip, $file.FullName, $file.Name, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $apkZip.Dispose() }

$alignedApk = Join-Path $build 'aligned.apk'
$signedApk = Join-Path $build 'Connection-debug.apk'
Run-Tool $zipalign @('-f', '-P', '16', '4', $unsignedApk, $alignedApk)
$keystore = Join-Path $signing 'debug.keystore'
if (!(Test-Path -LiteralPath $keystore)) {
    Run-Tool $keytool @('-J-Duser.language=en', '-genkeypair', '-noprompt', '-keystore', $keystore,
        '-storetype', 'JKS', '-storepass', 'android', '-keypass', 'android', '-alias', 'androiddebugkey',
        '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000', '-dname', 'CN=Android Debug,O=Android,C=US')
}
Run-Tool $java @('-Duser.language=en', '-jar', $signerJar, 'sign', '--ks', $keystore,
    '--ks-key-alias', 'androiddebugkey', '--ks-pass', 'pass:android', '--key-pass', 'pass:android',
    '--v4-signing-enabled', 'false', '--out', $signedApk, $alignedApk)
Run-Tool $java @('-Duser.language=en', '-jar', $signerJar, 'verify', '--verbose', '--print-certs', $signedApk)
Run-Tool $zipalign @('-c', '-P', '16', '4', $signedApk)
Run-Tool $aapt2 @('dump', 'badging', $signedApk)

$apkZip = [IO.Compression.ZipFile]::OpenRead($signedApk)
try {
    $seen = @{}
    foreach ($entry in $apkZip.Entries) {
        if ($entry.FullName.Contains('\') -or $seen.ContainsKey($entry.FullName)) { throw "Invalid or duplicate APK path: $($entry.FullName)" }
        $seen[$entry.FullName] = $true
    }
    foreach ($file in $assetFiles) {
        $name = 'assets/' + $file.FullName.Substring($assetRoot.Length + 1).Replace('\', '/')
        $entry = $apkZip.GetEntry($name)
        if (!$entry) { throw "Missing APK asset: $name" }
        $stream = $entry.Open()
        $sha = [Security.Cryptography.SHA256]::Create()
        try { $digest = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-', '') }
        finally { $stream.Dispose(); $sha.Dispose() }
        if ($digest -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) { throw "APK asset hash mismatch: $name" }
    }
    foreach ($name in @('AndroidManifest.xml', 'resources.arsc', 'classes.dex', 'assets/web/index.html', 'assets/web/vendor/xterm.js', 'assets/web/vendor/XTERM-LICENSE.txt')) {
        if (!$apkZip.GetEntry($name)) { throw "Missing APK component: $name" }
    }
} finally { $apkZip.Dispose() }

$finalApk = Join-Path $output 'Connection-debug.apk'
Copy-Item -LiteralPath $signedApk -Destination $finalApk -Force
$hash = (Get-FileHash -LiteralPath $finalApk -Algorithm SHA256).Hash.ToLowerInvariant()
Write-Utf8 "$finalApk.sha256" "$hash  Connection-debug.apk`n"
Write-Utf8Json (Join-Path $output 'android-build.json') ([ordered]@{
    versionName = $versionName; versionCode = [int]$versionCode; applicationId = $applicationId
    minSdk = [int]$minSdk; targetSdk = [int]$targetSdk; compileSdk = [int]$compileSdk
    buildTools = '35.0.0'; jdk = $jdkVersion; method = 'offline-aapt2-javac-d8-apksigner'
    builtAt = [DateTimeOffset]::Now.ToString('o'); sha256 = $hash; bytes = (Get-Item -LiteralPath $finalApk).Length
    buildDirectory = $build; verifiedSignature = $true; verifiedAlignment = $true
    verifiedAssets = $assetFiles.Count; deviceTested = $false
})
Write-Host "APK: $finalApk"
Write-Host "SHA-256: $hash"
Write-Host 'Signature and ZIP alignment verified. On-device testing is still required.'
