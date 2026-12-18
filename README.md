# Becks Family Spectacular — Guest Request System

A Node.js guest-request platform for Christmas light displays, featuring IllumiBot individual-show triggers, a serialized request queue, GPS geofencing and an owner dashboard.

## Features

- Guest show catalog with configurable descriptions, runtimes and artwork.
- Individual IllumiBot trigger mapping for each show.
- Serialized queue with estimated playback timing and owner retry controls.
- GPS geofence with configurable 50–5,000 foot radius.
- Owner sign-in, pause/resume, queue management and recent history.
- Request window, queue-size and per-device rate limits.

## Quick start

Requirements: Node.js 18 or later and an IllumiBot controller reachable on the local network.

    git clone https://github.com/troybeck-ops/beck-family-spectacular.git
    cd beck-family-spectacular
    cp .env.example .env

Edit .env: set a private ADMIN_PIN, generate a strong SESSION_SECRET (for example, openssl rand -hex 32), configure the IllumiBot host and add each individual trigger token. Then run:

    npm start

Open http://localhost:8787 on the host computer. The owner dashboard is at /owner.html.

## Full documentation

See [Installation, Configuration & Deployment Guide](docs/INSTALLATION.md) for setup, IllumiBot configuration, GPS setup, Cloudflare Tunnel guidance, security notes and troubleshooting.

## Important notes

- Keep .env, data/*.json, IllumiBot tokens and Cloudflare credentials private. The .gitignore excludes private runtime files.
- Public GPS geofencing requires HTTPS in supported mobile browsers.
- IllumiBot playback completion is estimated from configured show duration plus a safety buffer; the current integration does not use a verified playback-completed event.
- Do not expose the IllumiBot local trigger port to the public internet.

## Repository layout

    .
    ├── config/
    │   └── shows.json
    ├── docs/
    │   └── INSTALLATION.md
    ├── public/
    │   ├── artwork/
    │   ├── app.js
    │   ├── index.html
    │   ├── owner.html
    │   ├── owner.js
    │   └── styles.css
    ├── .env.example
    ├── .gitignore
    ├── LICENSE
    ├── package.json
    └── server.js

## License

MIT. See LICENSE.
