# Desktop App Product Plan

## Goal

Package the existing seasonal guest-request platform as an installable desktop application for macOS and Windows. The desktop release must remain self-hosted: each household runs its own local installation, owns its own configuration and data, and connects only to its own show controller.

## Safety boundaries

- Development and packaging happen on the `platform-v2-build` branch.
- The existing Christmas production installation and `main` branch are out of scope.
- Desktop development defaults to simulation mode until the owner explicitly completes controller setup.
- The app must bind its local web server to loopback (`127.0.0.1`) by default; LAN/public access is an explicit later setup choice.
- A desktop build must never inherit production `.env`, queue data, credentials, or controller settings.

## Architecture decision

Use Electron as the cross-platform desktop shell around the existing Node.js application.

- Electron owns the app lifecycle and opens the existing owner/guest web interface in an application window.
- The existing Node HTTP server runs locally inside the Electron main process.
- Packaged application resources (server code, public UI, default templates and sample artwork) are read-only.
- Writable household data lives in Electron's per-user application-data directory, supplied to the server through `APP_DATA_DIR`.
- Uploaded artwork is stored in that same writable data area and served as an override to packaged default artwork.
- The local server binds to loopback by default in desktop mode.
- macOS and Windows builds are produced separately with Electron Builder. macOS signing/notarization and Windows code signing are release requirements to assess before public distribution.

## Required implementation sequence

1. **Writable data separation**
   - Move runtime JSON files and uploaded artwork to `APP_DATA_DIR` when configured.
   - Keep source-controlled defaults read-only and load household overrides from the data directory.
   - Preserve current non-desktop paths when `APP_DATA_DIR` is not set, so the existing test workflow remains compatible.
2. **Desktop shell**
   - Add Electron main-process startup, a local BrowserWindow, graceful server shutdown, and loopback-only binding.
   - Prevent multiple app instances from starting competing servers.
3. **First-run setup**
   - Guide the owner through PIN creation, simulation/controller choice, timezone, and request settings.
   - Keep controller credentials outside packaged files.
4. **Publishing readiness**
   - Validate artwork, show configuration, controller assignment, and webhook-token availability before live publishing.
   - Keep simulation mode safe and clearly visible.
5. **Packaging and verification**
   - Build macOS and Windows installers from the same branch.
   - Add automated build/startup checks for both platforms.
   - Verify the Windows installer on a real Windows environment before declaring it release-ready.
6. **Release operations**
   - Add backup/restore, upgrade-safe data migration, troubleshooting, and customer-facing installation documentation.

## Out of scope for the first desktop release

- Hosted multi-tenant SaaS.
- Automatic Cloudflare account or DNS configuration.
- Remote access exposed to the public internet by default.
- Claims of Windows verification based only on a successful build.

## Acceptance criteria

- Installing an update does not remove experiences, shows, uploaded artwork, queue history, or owner settings.
- Uninstalling the app does not silently delete household data.
- The app starts without Git, a separately installed Node.js runtime, or command-line steps.
- The app can run in simulation mode without contacting a physical controller.
- A Windows installer is built and automated-tested, then manually verified on Windows before public release.
