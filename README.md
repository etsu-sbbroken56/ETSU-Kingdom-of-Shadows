# Etsu Town — Kingdom of Shadows

Medieval cute survival-adventure Android game. Three.js game wrapped in an
Android WebView app (`com.etsutown.game`), built on GitHub Actions.

## Structure

- `game/` — the game itself: `index.html`, `game.js`, `three.min.js`,
  `GLTFLoader.js`, `SkeletonUtils.js`, `models/` (GLB models + textures).
  This is the single source of truth.
- `app/` — minimal Gradle Android app. `MainActivity` opens a fullscreen
  landscape WebView at `file:///android_asset/game/index.html`.
  At build time the `copyGameAssets` Gradle task copies `game/` into the
  APK as `assets/game/`, so no duplicate copy is committed.
- `.github/workflows/build-apk.yml` — CI build (see below).

## Build on GitHub Actions (APK download)

Every push to `main` (or manual run via **Actions → Build ETSU Debug APK →
Run workflow**) builds a debug APK on `ubuntu-latest` with Java 17,
Android SDK 35 and Gradle 8.7:

1. Open the **Actions** tab of the repository.
2. Open the latest **Build ETSU Debug APK** run.
3. Download the artifact **`ETSU-Kingdom-of-Shadows-debug-apk`** —
   it contains `app-debug.apk`, ready to install on Android
   (minSdk 26, targetSdk 35).

Note: the debug APK is signed with the standard Android debug key, so it
installs fine for testing but will not overwrite an install signed with a
different key (uninstall the old one first if install fails).

## Build locally

Requires JDK 17, Android SDK (platform 35, build-tools 35.0.0) and
Gradle 8.7:

```bash
gradle :app:assembleDebug
# APK: app/build/outputs/apk/debug/app-debug.apk
```

## Push this repo to GitHub

```bash
cd github-repo
git init -b main
git add .
git commit -m "Etsu Town: Three.js game + Android WebView + GitHub Actions APK build"
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

The workflow runs automatically on the first push; the APK appears as a
run artifact a few minutes later.
