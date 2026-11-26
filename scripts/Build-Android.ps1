param([ValidateSet('assembleDebug','lintDebug','testDebugUnitTest')][string]$Task = 'assembleDebug')
. "$PSScriptRoot\common.ps1"
$sdk = $env:ANDROID_HOME
if (!$sdk) { $sdk = $env:ANDROID_SDK_ROOT }
if (!$sdk) { $sdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if (!(Test-Path -LiteralPath (Join-Path $sdk 'platforms\android-35\android.jar'))) {
    throw 'Android SDK Platform 35 is missing. Install Android Studio, then SDK Platform 35 and Build-Tools 35.0.0. Set ANDROID_HOME. See docs/android.md.'
}
if (!$env:JAVA_HOME) {
    $studioJdk = 'C:\Program Files\Android\Android Studio\jbr'
    if (Test-Path -LiteralPath "$studioJdk\bin\java.exe") { $env:JAVA_HOME = $studioJdk }
}
if (!$env:JAVA_HOME -or !(Test-Path -LiteralPath "$env:JAVA_HOME\bin\javac.exe")) { throw 'Set JAVA_HOME to JDK 17 or 21 (Android Studio includes a JDK).' }
$env:ANDROID_HOME = $sdk
$env:GRADLE_USER_HOME = Join-Path $ProjectRoot '.tools\gradle-home'
$gradleRoot = Join-Path $ProjectRoot '.tools\gradle-8.9'
$gradle = Join-Path $gradleRoot 'bin\gradle.bat'
if (!(Test-Path -LiteralPath $gradle)) {
    $toolsDir = Join-Path $ProjectRoot '.tools'
    New-Item -ItemType Directory -Force -Path $toolsDir | Out-Null
    $archive = Join-Path $toolsDir 'gradle-8.9-bin.zip'
    $source = 'https://services.gradle.org/distributions/gradle-8.9-bin.zip'
    Write-Host 'Downloading Gradle 8.9 and verifying its SHA-256 checksum...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $source -OutFile $archive -UseBasicParsing
    $expected = (Invoke-WebRequest -Uri "$source.sha256" -UseBasicParsing).Content.Trim()
    $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash
    if ($actual -ne $expected) { throw 'Gradle checksum mismatch. Build stopped.' }
    Expand-Archive -LiteralPath $archive -DestinationPath $toolsDir -Force
}
& (Find-ConnectionNode) (Join-Path $PSScriptRoot 'sync-android-assets.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Web asset sync failed.' }
& $gradle -p (Join-Path $ProjectRoot 'android') --no-daemon $Task
if ($LASTEXITCODE -ne 0) { throw 'Android build failed. See the build output above.' }
if ($Task -eq 'assembleDebug') {
    $output = Join-Path $ProjectRoot 'artifacts'
    New-Item -ItemType Directory -Force -Path $output | Out-Null
    Copy-Item -LiteralPath (Join-Path $ProjectRoot 'android\app\build\outputs\apk\debug\app-debug.apk') -Destination (Join-Path $output 'Connection-debug.apk') -Force
    Write-Host "APK: $output\Connection-debug.apk"
}
