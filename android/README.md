# Android app (optional)

The Android app is a thin wrapper: it opens the Grokbot web app running on your
computer or server. It is not a second copy of the server.

## Easiest: no APK
Open `http://<your-computer-ip>:8787` in Chrome and choose **Add to Home screen**.
That is a normal app icon and works offline-ish like an app.

## The APK
- Enter the server address on first launch (for example `http://192.168.1.20:8787`).
- Menu (three dots) lets you change the server or reload.

### Get the APK without installing anything
Push a tag and let GitHub build it for you:

```bash
git tag android-0.1.0
git push origin android-0.1.0
```

The workflow in `.github/workflows/android.yml` builds `app-debug.apk` and attaches
it to the workflow run (Actions tab, download "grokbot-android-apk").

### Build it yourself (needs Java 17 + Android SDK)
```bash
cd android
./gradlew assembleDebug      # or: gradle assembleDebug
# APK at app/build/outputs/apk/debug/app-debug.apk
```

Install on the phone: copy the APK to the phone (USB, Google Drive, or
`adb install app-debug.apk`) and tap it. Android asks to allow "Install unknown
apps" for your file manager: allow it once.

## Limitations
- Voice calls may need microphone permission; the wrapper asks automatically.
- The app talks to your server over your own network (plain `http` is allowed by
  the wrapper, so a local IP works). If you expose the server to the internet,
  put it behind HTTPS.
