# Becks Family Spectacular
## Installation, Configuration & Deployment Guide

Version 1.1

This guide documents the current repository implementation so other Christmas-light-show operators can adapt it to their own displays.

## Overview

The application is a Node.js guest-request server with a public show catalog, an owner dashboard, a serialized request queue, GPS geofencing and IllumiBot individual-show triggers. It does not modify the scheduled IllumiBot playlist.

### Main components

- server.js: HTTP server, API routes, authentication, queue and IllumiBot requests.
- public/: guest page, owner page, browser scripts, CSS and artwork.
- config/shows.json: show names, descriptions, durations, artwork paths and webhook environment-variable mappings.
- .env: private credentials and runtime configuration. Never commit this file.
- data/queue.json: runtime queue and recent history, created automatically.
- data/geofence.json: owner-configured home coordinates and radius, created automatically.
- scripts/setup-mac.sh: optional guided macOS first-time setup.

## Requirements

- macOS, Linux or another Node.js-compatible host.
- Node.js 18 or later.
- IllumiBot reachable from the host over the local network.
- An individual IllumiBot trigger for every show guests may request.
- Public HTTPS access for guest geolocation. A Cloudflare Tunnel or another HTTPS reverse proxy is recommended.
- No third-party npm packages are required by the current application.

## Install

### Guided macOS setup

Clone the repository and run the guided setup:

    git clone https://github.com/troybeck-ops/beck-family-spectacular.git
    cd beck-family-spectacular
    bash scripts/setup-mac.sh

The script checks the host and Node.js version, prompts for the owner PIN and IllumiBot settings, generates SESSION_SECRET, and creates .env with restrictive permissions. It prompts for each configured show's IllumiBot token without echoing the value. Blank tokens can be added later.

The script exits without changes if .env already exists. It does not install Cloudflare Tunnel, create background services, or modify router settings.

### Manual setup

Clone the repository:

    git clone https://github.com/troybeck-ops/beck-family-spectacular.git
    cd beck-family-spectacular
    cp .env.example .env

Edit .env and replace all placeholders. Set a private ADMIN_PIN and a strong SESSION_SECRET. Generate a secret on macOS with:

    openssl rand -hex 32

Start the application:

    npm start

Or run:

    node server.js

The server listens on port 8787 by default and prints local network addresses at startup. Open http://localhost:8787 on the host computer. The owner dashboard is at /owner.html.

## Environment configuration

The .env.example file documents every supported setting. Important values:

- ADMIN_PIN: private owner-dashboard PIN.
- SESSION_SECRET: required signing secret for owner sessions.
- PORT: server port; defaults to 8787.
- TIME_ZONE: request-window time zone; defaults to America/Chicago.
- REQUESTS_ALWAYS_OPEN: set to true only to bypass the normal request window.
- MAX_QUEUE: maximum queue size; defaults to 10.
- REQUESTS_PER_DEVICE_PER_NIGHT: nightly device limit; defaults to 5.
- ILLUMIBOT_HOST and ILLUMIBOT_PORT: local IllumiBot address and port; port defaults to 8843.
- PLAYBACK_BUFFER_SECONDS: safety buffer added to each configured show runtime; defaults to 15 seconds.
- WEBHOOK_* values: private trigger tokens for each show.

Never use example credentials in production. Keep .env private.

## Configure shows

Edit config/shows.json. Each entry includes a unique id, guest-facing title and description, durationSeconds, durationLabel, artwork path and webhookEnv mapping. Add matching artwork under public/ and set the corresponding private environment variable in .env.

The guest-facing title can differ from the internal IllumiBot show name. The current catalog displays “A Very Merry Wipeout!” while retaining the WEBHOOK_MAN_FALLING mapping for the existing IllumiBot show “Man Falling.” Keep this mapping unless the underlying trigger changes.

## Configure IllumiBot

Create or identify an individual IllumiBot trigger for each show. Put only the trigger token in the matching WEBHOOK_* variable in .env. The server sends a POST request to the local IllumiBot endpoint at /triggers/{token} over HTTPS.

The current implementation accepts the local IllumiBot HTTPS certificate without validating it. This is intended only for a trusted local network. Do not expose the IllumiBot port to the public internet or route it through the public tunnel.

### Queue timing limitation

The current integration does not use a verified playback-completed event. It estimates completion using the configured show duration plus PLAYBACK_BUFFER_SECONDS. The default buffer is 15 seconds. Increase it if the real playback regularly exceeds the configured duration.

If a trigger fails, the item is marked error and the queue stops at that item until the owner retries or removes it. If the server restarts while a trigger is starting, the item is marked error to avoid automatically sending a possible duplicate. Check IllumiBot before retrying.

## Configure GPS geofencing

1. Open /owner.html on a phone or tablet physically at the desired home/show location.
2. Sign in with ADMIN_PIN.
3. Allow location access.
4. Select SET THIS DEVICE AS HOME LOCATION.
5. Set and save the desired radius.

The default radius is 300 feet. The allowed range is 50–5,000 feet. Guest location readings with reported accuracy worse than 50 meters are rejected. The guest must be within the configured radius.

Home coordinates are stored in data/geofence.json with restrictive file permissions. The public status API does not disclose the center coordinates. Back up this file securely and do not publish it. GPS accuracy varies; guests may need to enable precise location and retry outdoors.

## Owner dashboard and queue

The owner dashboard supports sign-in, pausing/resuming requests, setting the geofence, clearing waiting requests, removing eligible requests, retrying a failed request when it reaches the front of the queue and reviewing recent history.

A request that is starting or playing is protected from removal or queue clearing. Owner sessions use an HttpOnly cookie and expire after 12 hours. Five incorrect login attempts from one IP address trigger a 15-minute lockout.

## Request window and limits

By default, requests are accepted from 4:45 PM through 10:00 PM in the configured time zone. The server also enforces a two-minute cooldown between requests from the same device. Set REQUESTS_ALWAYS_OPEN=true to bypass this window for testing or deliberate continuous operation.

Defaults:
- Queue limit: 10.
- Requests per device per night: 5.
- Cooldown between requests from the same device: 2 minutes.
- Maximum accepted GPS inaccuracy: 50 meters.

The rate-limit tracking is in memory and resets when the server restarts.

## Public HTTPS with Cloudflare Tunnel

A tunnel can provide HTTPS access without opening an inbound router port.

1. Create a Cloudflare Tunnel in your Cloudflare account.
2. Install and authenticate cloudflared on the host.
3. Configure a public hostname to route to http://localhost:8787.
4. Start the Node.js server and the tunnel.
5. Test the public HTTPS address from a phone using cellular data.

Use Cloudflare's current dashboard and documentation for account-specific setup. Commands and configuration depend on how the tunnel was created. Never publish tunnel credentials, account tokens or secret tunnel configuration. Do not expose the IllumiBot port; only the guest web application should be public.

## Running on macOS

Run the Node.js server in Terminal. In another Terminal window, run the cloudflared tunnel using the tunnel name and configuration created in your Cloudflare account.

To keep the Mac awake during show hours, macOS provides:

    caffeinate -dimsu

For a permanent installation, consider a macOS LaunchAgent or process supervisor so the server and tunnel can restart after a reboot. Test restart behavior before show night.

## Private files and backups

The repository .gitignore excludes .env and .env.* (while allowing .env.example), data/*.json, node_modules, logs, backups and macOS metadata.

Back up .env, data/queue.json and data/geofence.json securely. These files may contain credentials, operational history or precise home coordinates. Do not commit them.

If a secret is accidentally committed, deleting it in a later commit is not enough. Rotate the credential and remove the secret from repository history before making the repository public.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| Server exits on startup | Confirm SESSION_SECRET is set and config/shows.json is valid JSON. |
| Owner login unavailable | Confirm ADMIN_PIN and SESSION_SECRET are set in .env. |
| Location is not configured | Set the home location from the owner dashboard. |
| Browser cannot obtain location | Use public HTTPS, allow precise location and retry outdoors. |
| Guest is outside geofence | Check radius and device GPS accuracy. |
| IllumiBot trigger fails | Check local connectivity, host, port, token mapping and trigger status. |
| Queue is stopped on an error | Check IllumiBot, then retry or remove the failed request. |
| Next show starts too early | Increase PLAYBACK_BUFFER_SECONDS or correct durationSeconds in config/shows.json. |

## Security notes

Use HTTPS for public access, a strong unique SESSION_SECRET and a private owner PIN. Keep .env, data files, trigger tokens and tunnel credentials private. Do not expose the IllumiBot port to the internet. The current local IllumiBot HTTPS request disables certificate verification; restrict it to a trusted local network and consider certificate validation if supported by your controller.

This is a hobby project. Review and test it in your own environment before public use.

## License and adaptation

The repository includes an MIT license. Review LICENSE before reusing or redistributing. Replace the sample show catalog, artwork, IllumiBot mappings, hostname and environment settings with your own.
