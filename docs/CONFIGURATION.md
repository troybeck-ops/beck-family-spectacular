# Configuration reference

This project supports multiple guest-facing experiences from one application. The active experience is selected by the hostname used by the visitor.

## Experiences: config/experiences.json

Each experience has:
- `id`: stable internal identifier saved with each guest request.
- `hosts`: exact hostnames that select this experience.
- `name`, `tagline`, `welcomeMessage`, `sectionTitle`, `touchBanner`, `footerMessage`: guest-facing copy.
- `mascotLeft` and `mascotRight`: optional decorative characters.
- `theme`: basic theme color tokens.
- `showsFile`: path to that experience's show catalog.

The default experience is used for unrecognized hostnames and local development. The current example maps `requests.becksfamilyspectacular.com` to Christmas and `halloween.becksfamilyspectacular.com` to Halloween.

## Runtime Experience Registry

The checked-in `config/experiences.json` and per-experience show files remain the starter defaults. When the owner creates the first new experience, the application writes a private runtime registry to `data/experiences.json`. On later starts, that registry restores the full experience list, hostnames, metadata, and catalogs. Existing Christmas and Halloween entries are retained and imported into the registry; their stable IDs and show trigger environment-variable names are preserved.

The owner dashboard can create an unlimited number of experiences, publish or unpublish them, and archive them when no longer needed. The default Christmas experience cannot be archived, and an experience with pending requests cannot be archived. Each new experience receives:
- A unique lowercase internal ID.
- One dedicated hostname.
- A category: holiday, seasonal, special event, or custom.
- An independent empty show catalog and theme.
- An always-open availability default.
- Draft status until the owner explicitly publishes it.

Draft experiences are not served by the guest-facing API. Publishing makes the guest API available at the configured hostname, but does not create DNS records or Cloudflare Tunnel routes. Configure those separately and test the hostname before sharing it. Unpublishing makes the guest API unavailable again.

The runtime registry and settings are private files under `data/` and are excluded from Git. Back up the entire `data/` directory before migrating or replacing an installation.

## Visual owner editor

After signing in at `/owner.html`, use **Experience designer** to select Christmas or Halloween and edit the guest-facing name, tagline, messages, decorative emojis, theme colors, and show catalog. Saving applies the new settings immediately to that experience.

Editor changes are stored locally in `data/experience-settings.json`; they do not rewrite the tracked starter files in `config/`. This runtime file is private and excluded from Git. If it is absent, the app uses the checked-in configuration as its defaults.

Show entries can be added, edited, or removed in the owner dashboard. Each show requires:
- A unique lowercase ID using letters, numbers, and hyphens.
- A title and runtime in seconds (1–3,600).
- An artwork path to an existing image under `public/artwork/`.
- The name of the matching IllumiBot token environment variable, such as `WEBHOOK_HALLOWEEN_NEW_SHOW`.

The editor stores only the environment-variable name, never the token itself. After creating a new IllumiBot trigger and adding its token variable to the private `.env`, restart the Node app so the new environment variable is loaded. PNG, JPEG and WebP artwork can be uploaded directly from the show editor (maximum 3 MB per image). The upload is stored under `public/artwork/` and referenced by the show catalog.

## Show catalogs

Christmas currently uses `config/shows.json`. Halloween uses `config/halloween-shows.json`, which starts empty until its shows are configured.

Each show entry contains:

| Property | Meaning |
| --- | --- |
| id | Unique stable identifier within its experience |
| title | Public-facing show name |
| subtitle | Short supporting text |
| description | Description shown before a guest submits a request |
| durationSeconds | Runtime in seconds; used for queue timing |
| durationLabel | Human-readable runtime shown in the interface |
| artwork | Image path relative to public/ |
| webhookEnv | Exact environment-variable name containing this show's IllumiBot token |

To add a show, create its IllumiBot trigger, add a unique object to the appropriate catalog, add the matching environment variable to your private `.env`, and place the artwork under `public/`. Keep durationSeconds and durationLabel consistent. Validate JSON syntax before restarting the server.

### Christmas sample catalog

| Public title | Runtime | IllumiBot token variable |
| --- | ---: | --- |
| Christmas Everyday | 1:53 | WEBHOOK_CHRISTMAS_EVERYDAY |
| Dominic the Donkey | 2:25 | WEBHOOK_DOMINIC_THE_DONKEY |
| Santa's Workshop | 1:59 | WEBHOOK_SANTAS_WORKSHOP |
| The Grinch | 1:48 | WEBHOOK_THE_GRINCH |
| Santa Hockey | 0:57 | WEBHOOK_SANTA_HOCKEY |
| The Grinch Strikes Back! | 1:49 | WEBHOOK_GRINCH_2 |
| Silent Night | 3:48 | WEBHOOK_SILENT_NIGHT |
| 12 Pains of Christmas | 3:41 | WEBHOOK_12_PAINS |
| A Very Merry Wipeout! | 0:28 | WEBHOOK_MAN_FALLING |

The final show intentionally uses the existing IllumiBot trigger variable WEBHOOK_MAN_FALLING even though its guest-facing title is “A Very Merry Wipeout!”.

## Queue behavior across experiences

All experiences share one serialized playback queue because they currently use the same physical IllumiBot controller. Each request retains its experience ID, so the server resolves the correct catalog and private trigger mapping when it reaches the front of the queue. Guests see only the queue entries for the hostname they are visiting; the owner dashboard sees the combined queue.

The queue limit, pause control, request window, rate limits and geofence are currently shared across experiences. The geofence is also shared because the examples represent one physical display location.

## Environment variables

All private settings belong in .env in the project root. The repository includes .env.example as a placeholder template.

| Variable | Default / requirement | Purpose |
| --- | --- | --- |
| ADMIN_PIN | Required for owner login | Private owner dashboard passcode |
| SESSION_SECRET | Required; no default | HMAC secret used to sign owner session cookies |
| PORT | 8787 | HTTP port for the Node.js application |
| TIME_ZONE | America/Chicago | Time zone used for request hours |
| REQUESTS_ALWAYS_OPEN | false | true bypasses the normal daily request window |
| MAX_QUEUE | 10 | Maximum combined queue size across experiences |
| REQUESTS_PER_DEVICE_PER_NIGHT | 5 | Per-device request allowance in a rolling 24-hour window |
| ILLUMIBOT_HOST | 10.0.0.174 | IllumiBot local network host; override for your installation |
| ILLUMIBOT_PORT | 8843 | IllumiBot HTTPS port |
| PLAYBACK_BUFFER_SECONDS | 15 | Additional time after show runtime before the queue advances |
| WEBHOOK_* | One token per show | Individual IllumiBot trigger tokens |

The same device must wait two minutes between requests. The request window is 4:45 PM through 10:00 PM in TIME_ZONE. The server rejects guest GPS readings whose reported accuracy is worse than 50 meters.

## Geofence

Set the home location in the owner dashboard while physically at the desired center point. The server accepts the location only when reported GPS accuracy is 50 meters or better.

The radius can be set from 50 to 5,000 feet; the default is 300 feet. The home coordinates and radius are stored in data/geofence.json. The public status endpoint reveals whether a geofence is configured and its radius, but not the center coordinates.

## Queue timing and recovery

The server starts the IllumiBot trigger for the first waiting item. Once IllumiBot accepts the trigger, the server marks that item as playing and estimates its end time using:

    configured durationSeconds + PLAYBACK_BUFFER_SECONDS

There is no confirmed playback-complete callback in the current code. Tune the show runtime and buffer to your actual show. A failed trigger remains in error and blocks the queue until an owner retries it or removes it. Retry is available only when that failed item is at the front of the queue. If the server restarts during the trigger handshake, it marks a starting item as error rather than risking an automatic duplicate trigger; check IllumiBot before retrying.

The queue and recent history are stored in data/queue.json. The server creates the data directory automatically. Runtime JSON files in data/ are excluded by .gitignore.

## Security and deployment

- Do not commit .env, data/*.json, IllumiBot tokens, tunnel credentials or home coordinates.
- The server binds to 0.0.0.0 so it can be reached on the local network. Put it behind a trusted HTTPS tunnel or reverse proxy for public guest access.
- Configure each experience hostname in your HTTPS tunnel or reverse proxy to route to this same application and port. Adding a hostname to experiences.json alone does not create DNS or tunnel routing.
- Do not expose IllumiBot's local HTTPS trigger port publicly.
- The current IllumiBot HTTPS client disables certificate validation. Keep that connection on a trusted local network.
- Owner login is rate-limited to five incorrect attempts per IP during a 15-minute window; a lockout lasts 15 minutes.
- Owner session cookies are HttpOnly and SameSite=Strict, expire after 12 hours, and are marked Secure when the request includes x-forwarded-proto: https.
- Request rate tracking and login lockout tracking are in memory and reset on server restart.

Review and test any changes in your own environment before opening the service to the public.

## Availability modes

Every experience has an independent `availabilityMode`:

- `always`: requests remain open.
- `scheduled`: weekly windows in an IANA time zone, with optional start/end dates. Overnight windows and daylight-saving transitions are evaluated using local wall-clock time.
- `manual`: the owner controls the `manualOpen` switch.
- `legacy`: preserves the original 4:45 PM–10:00 PM schedule for existing sample experiences.

New experiences default to always open. Existing Christmas and Halloween experiences retain legacy behavior unless an owner changes it. A schedule can contain up to four windows per weekday in the stored data model; the dashboard currently edits one window per weekday. The platform-wide pause control remains a separate emergency stop.

## Central directory and hostname routing

The central directory is available at `/experiences` and the JSON list at `/api/experiences`. Set `CENTRAL_HOSTS` to a comma-separated list of hostnames to serve the directory at the root path of a central hostname. Each published experience lists its dedicated hostname(s). Hostnames are application mappings only: DNS and HTTPS tunnel routes must be configured separately.

Unknown hostnames no longer fall back to the Christmas experience. This prevents an unconfigured hostname from accidentally exposing the default guest page.

## Controllers

Controller records are stored privately in `data/controllers.json`. The owner dashboard supports adding and editing up to 20 IllumiBot controller records (name, ID, host and port) and assigning an experience to a controller. The controller assignment is captured on each queued request. Queue execution remains globally serialized for safety; multiple configured controllers are supported for routing, but do not yet play in parallel. Simulation mode never opens a controller connection.

## Safe test mode

For a second computer, use the `platform-v2-build` branch and `bash scripts/setup-test.sh`. It creates a private `.env` on port 8788 with `PLAYBACK_MODE=simulate`, so no IllumiBot requests are sent. Test-only geofence bypass is enabled only when both simulation mode and `TEST_BYPASS_GEOFENCE=true` are set. Never copy the production `.env` or `data/` directory into the test install. See [TEST_INSTALL.md](TEST_INSTALL.md).
