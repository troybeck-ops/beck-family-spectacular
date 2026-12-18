# Becks Family Spectacular — Guest Request System

A reusable Node.js guest-request platform for seasonal light displays. One installation can serve multiple branded experiences (for example, Christmas and Halloween) from separate hostnames while coordinating playback through one serialized queue.

## Features

- Central experience directory and dedicated hostname routing.
- Always-open, manual and timezone-aware weekly availability schedules.
- Experience duplication, host management, archive/restore and draft publishing.
- Configurable IllumiBot controller records with experience-level assignment.
- Safe simulation mode for testing without sending controller requests.

- Multiple hostname-based experiences with independent guest branding and show catalogs.
- Guest show catalogs with configurable descriptions, runtimes and artwork.
- Individual IllumiBot trigger mapping for each show.
- Serialized queue with estimated playback timing and owner retry controls.
- GPS geofence with configurable 50–5,000 foot radius.
- Visual owner editor for per-experience branding, theme colors and show catalogs.
- Owner sign-in, pause/resume, shared queue management and recent history.
- Request window, queue-size and per-device rate limits.
- Guided macOS setup script for creating a private environment file.

## Quick start on macOS

Requirements: macOS, Node.js 18 or later, and an IllumiBot controller reachable on the local network.

```bash
git clone https://github.com/troybeck-ops/beck-family-spectacular.git
cd beck-family-spectacular
bash scripts/setup-mac.sh
```

The guided setup asks for your owner PIN, IllumiBot local address and show trigger tokens. It generates the session secret and creates a private `.env` file without overwriting an existing one. You can leave individual show tokens blank and add them later. At the end, choose whether to start the local server.

The script does not install Cloudflare Tunnel, create background services or configure your router. Public guest access and GPS geofencing still require a separately configured HTTPS tunnel or reverse proxy. See the [first-time setup walkthrough](docs/FIRST_TIME_SETUP.md).

For manual setup or non-macOS hosts, copy `.env.example` to `.env`, configure the values, then run `npm start`.

Open http://localhost:8787 on the host computer. The owner dashboard is at /owner.html.

## Documentation

- [Safe second-computer test installation](docs/TEST_INSTALL.md)

- [First-time setup walkthrough](docs/FIRST_TIME_SETUP.md)
- [Configuration reference](docs/CONFIGURATION.md)
- [Installation, configuration and deployment guide](docs/INSTALLATION.md)

## Important notes

- Keep .env, data/*.json, IllumiBot tokens and Cloudflare credentials private. The .gitignore excludes private runtime files.
- Public GPS geofencing requires HTTPS in supported mobile browsers.
- IllumiBot playback completion is estimated from configured show duration plus a safety buffer; the current integration does not use a verified playback-completed event.
- Do not expose the IllumiBot local trigger port to the public internet.

## Repository layout

    .
    ├── config/
    │   ├── experiences.json
    │   ├── shows.json
    │   └── halloween-shows.json
    ├── docs/
    │   ├── CONFIGURATION.md
    │   ├── FIRST_TIME_SETUP.md
    │   └── INSTALLATION.md
    ├── public/
    ├── scripts/
    │   └── setup-mac.sh
    ├── .env.example
    ├── .gitignore
    ├── LICENSE
    ├── package.json
    └── server.js

## License

MIT. See LICENSE.
