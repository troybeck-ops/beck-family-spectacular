# First-time setup

This walkthrough takes a new operator from a fresh checkout to a working local guest-request page. Complete the IllumiBot and HTTPS steps before inviting guests.

## 1. Prepare the host computer

Install Node.js 18 or later. On macOS, download the current LTS release from the official Node.js website, then open Terminal and confirm:

    node --version
    npm --version

The project currently uses only Node.js built-in modules; no npm install step is required.

## 2. Download the project

In Terminal, choose where you want the project folder and run:

    git clone https://github.com/troybeck-ops/beck-family-spectacular.git
    cd beck-family-spectacular

If you already downloaded the project, open Terminal in that folder instead.

## 3. Create private settings

### Guided setup for macOS

From the project folder, run:

    bash scripts/setup-mac.sh

The guided script checks for macOS and Node.js 18+, asks for your owner PIN, IllumiBot local IP/hostname and HTTPS port, and time zone, then securely prompts for each show's IllumiBot trigger token without displaying it. It generates a random SESSION_SECRET and creates .env with owner-only file permissions.

You may leave a show token blank and add it to .env later. The script will not overwrite an existing .env; if one already exists, it exits without changing it. It does not configure Cloudflare Tunnel, install background services or make router changes.

At the end, you can choose to start the local server. You can also start it later with:

    npm start

### Manual setup

For other operating systems, or if you prefer to configure settings yourself:

    cp .env.example .env

Open .env in a text editor. Set:
- ADMIN_PIN to a private owner passcode.
- SESSION_SECRET to a long random value. Generate one with `openssl rand -hex 32`.
- ILLUMIBOT_HOST to the local network IP address of your IllumiBot computer/controller.
- ILLUMIBOT_PORT if your IllumiBot uses a port other than 8843.
- Each WEBHOOK_* value to the token for the matching individual IllumiBot trigger.

Leave PORT=8787 unless you have a reason to change it. Keep the variable names exactly as shown. Do not share or commit .env.

## 4. Create and test IllumiBot triggers

In IllumiBot, create or identify an individual trigger for each show in config/shows.json. Copy each trigger token into its matching WEBHOOK_* variable in .env. The public title may be different from the internal IllumiBot show name: “A Very Merry Wipeout!” intentionally maps to WEBHOOK_MAN_FALLING.

Make sure the IllumiBot host is reachable from the computer running this server. The server calls the IllumiBot local HTTPS trigger endpoint. Never expose the IllumiBot port directly to the public internet.

## 5. Start the server locally

From the project directory:

    npm start

The terminal should report the local address, normally http://localhost:8787, and any available home-network addresses. Leave this Terminal window open while testing.

On the same computer, open http://localhost:8787. Confirm that the show catalog appears. The owner dashboard is at http://localhost:8787/owner.html.

## 6. Configure the home location

For the browser's geolocation API to work reliably, use the owner dashboard through the final public HTTPS address once the tunnel is configured. Stand at the desired show-request center, sign in with ADMIN_PIN, allow precise location access and choose SET THIS DEVICE AS HOME LOCATION.

Set the allowed radius and save. The supported range is 50–5,000 feet; the default is 300 feet. The browser must report GPS accuracy of 50 meters or better when saving the location.

The center coordinates are stored in data/geofence.json on the host. This file is ignored by Git. Back it up privately; never publish it.

## 7. Publish the guest page securely

Use a Cloudflare Tunnel or another trusted HTTPS reverse proxy to route a public hostname to http://localhost:8787. Follow the provider's current setup instructions for your own account and host. Do not open the IllumiBot port to the internet; only expose the Node.js guest-request site.

After HTTPS is working, test the public address on a phone using cellular data:
- The guest show catalog loads.
- Location permission can be granted.
- A request from within the configured radius can be submitted.
- The request appears in the owner dashboard.
- IllumiBot receives the correct trigger.

Do not announce the public address until these tests pass.

## 8. Start-up and show-night checklist

Before opening requests:
- Start the Node.js server and confirm there are no startup errors.
- Start the HTTPS tunnel.
- Confirm the owner dashboard accepts the passcode.
- Confirm the geofence is enabled and the radius is correct.
- Confirm every show has its correct IllumiBot token.
- Submit a test request and verify the correct show runs.
- Check that the queue advances after the configured runtime plus buffer.

To keep a Mac awake during show hours, run `caffeinate -dimsu` in another Terminal window. Keep both the server and tunnel running. For unattended operation, configure and test a process manager or macOS LaunchAgent.

## 9. Troubleshooting

- **Server says SESSION_SECRET is missing:** check that .env exists in the project root and contains a non-empty SESSION_SECRET.
- **Owner dashboard says access is not configured:** set ADMIN_PIN and SESSION_SECRET, then restart the server.
- **A show fails with a missing webhook message:** compare the exact WEBHOOK_* variable name in config/shows.json with .env.
- **IllumiBot trigger returns an error:** verify the host IP, port, token and local network access. Check the IllumiBot controller.
- **Geolocation is unavailable:** use the public HTTPS URL, allow precise location and retry outdoors.
- **Location accuracy is rejected:** wait for a better GPS fix; the application requires 50 meters or better.
- **The queue does not advance:** inspect the owner dashboard for a failed request. Playback timing is estimated, not confirmed by a completion callback.

See CONFIGURATION.md for changing show names, runtimes, limits and other settings.
