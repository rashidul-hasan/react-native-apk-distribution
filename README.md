# APK Distribution System

Self-hosted React Native APK distribution platform consisting of three parts:

1. **`server/`** — Node.js + TypeScript + Express + SQLite (`node:sqlite`) backend with a React Web UI. Accepts APK uploads, groups builds by `package.json` `name`, manages access tokens, generates client share links, and renders a QR code for pairing the mobile app.
2. **`cli/` (`rn-apk-publish`)** — `npx` script that checks/prompts `~/.apk-dist.json` for your server base URL and access token, builds the release APK via `npx rn-release-apk`, ensures the APK is named using `package.json`'s `name` key, and uploads it to the server.
3. **`mobile/` (`APK Dist`)** — Expo Android companion app. Scans the QR code from the server Web UI once (remembering the server URL and token), lists all uploaded APKs grouped by project, and downloads & launches the Android package installer directly on your phone.

---

## 1. Distribution Server (`server/`)

### Run locally
```bash
cd server
npm install
npm run build
npm start
```
For development (Express API + Vite HMR):
```bash
npm run dev:server
```

On first launch, the server creates an initial access token in SQLite (`server/data/apk-dist.sqlite`) and prints it in the terminal. Open `http://localhost:4000` to view builds, manage tokens, and display the **Connect Mobile App** QR code.

### Optional Environment Variables (`server/.env`)
- `PORT` (default: `4000`)
- `HOST` (default: `0.0.0.0`)
- `DATA_DIR` (default: `./data`)
- `MAX_UPLOAD_MB` (default: `500`)
- `ADMIN_PASSWORD` (optional — recommended if hosting on the public internet to protect the Web UI & token manager; CLI & mobile app still authenticate with access tokens)

### Docker
```bash
cd server
docker build -t apk-dist-server .
docker run -d -p 4000:4000 -v $(pwd)/data:/app/data apk-dist-server
```

---

## 2. Build & Upload CLI (`cli/` — `rn-apk-publish`)

Link locally (or publish to npm to run anywhere with `npx rn-apk-publish`):
```bash
cd cli
npm link
```

Then inside any React Native project root:
```bash
npx rn-apk-publish
```
(Or `rn-apk-publish` if linked globally, or `npx /path/to/apk-distribution/cli`.)

### What it does
1. Checks `~/.apk-dist.json` for `serverUrl` and `token`. If missing, prompts you to enter both and saves them (`0600` permissions).
2. Verifies the token against the server before starting Gradle.
3. Runs `npx rn-release-apk` to build the release APK (`./gradlew assembleRelease`) and rename it using your `package.json` `name`.
4. Uploads the APK to `POST /api/apks/upload` with `projectName` taken from `package.json`'s `name` key, `version`, and optional release notes, then prints the shareable client download link.

### Useful flags
- `npx rn-apk-publish --configure` — Update `~/.apk-dist.json` server URL or token
- `npx rn-apk-publish --skip-build` — Upload the latest already-built release APK without re-running Gradle
- `npx rn-apk-publish --apk ./path/to/app.apk` — Rename & upload a specific APK file
- `npx rn-apk-publish -m "Fixed checkout crash"` — Attach release notes

---

## 3. Expo Android Companion App (`mobile/`)

> **Important:** Installing `.apk` files requires Android's `REQUEST_INSTALL_PACKAGES` permission and a custom `FileProvider`, which Expo Go does not include. Build the app as a standalone Android APK or development build (`expo prebuild` / `eas build`).

### Build & install on your Android phone
```bash
cd mobile
npm install
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```
(Or build via EAS: `eas build -p android --profile preview`.)

Once installed on your phone:
1. Open **APK Dist** and tap **Grant Camera Access**.
2. Click **Connect Mobile App** in the server Web UI (choose your LAN URL if testing on Wi-Fi, or your public domain) and scan the QR code.
3. Browse projects grouped by `package.json` `name`, pull to refresh, and tap **Download & Install** on any APK.
4. On first install, Android will prompt you to allow **"Install unknown apps"** for **APK Dist**. Enable it once and tap **Download & Install** again.
