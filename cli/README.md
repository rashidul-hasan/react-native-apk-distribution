# rn-apk-publish

Build a React Native release APK using [`rn-release-apk`](https://www.npmjs.com/package/rn-release-apk), ensure it is named using `package.json`'s `name`, and upload it to your APK Distribution Server.

## Usage

Run from any React Native project root:

```bash
npx rn-apk-publish
```

On first run, if `~/.apk-dist.json` does not exist, it prompts for:
- **Server Base URL** (e.g. `http://192.168.1.50:4000`)
- **Access Token** (generated in the server Web UI)

### Options

- `--configure`, `--config` — Set or update `~/.apk-dist.json`
- `--prebuild` — Automatically run `npx expo prebuild --platform android --clean` if `expo` is detected and `android/` is missing
- `--skip-build` — Skip `npx rn-release-apk` and upload the most recent release APK
- `--apk <path>` — Upload a specific `.apk` file (renamed copy using `package.json` `name`)
- `-m, --notes <text>` — Attach release notes
- `-h, --help` — Show help
