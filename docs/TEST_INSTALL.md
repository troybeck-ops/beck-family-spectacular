# Safe second-computer test installation

This branch is intended for isolated testing. It is separate from the live Christmas computer and does not change that installation.

## Install

1. Install Node.js 18 or later.
2. Clone the test branch (not the production branch):

   ```bash
   git clone --branch platform-v2-build --single-branch https://github.com/troybeck-ops/beck-family-spectacular.git
   cd beck-family-spectacular
   ```

3. Create a simulation-only environment:

   ```bash
   bash scripts/setup-test.sh
   ```

4. Run the automated tests and start the server:

   ```bash
   npm test
   npm start
   ```

5. Open:
   - Guest page: http://localhost:8788
   - Owner dashboard: http://localhost:8788/owner.html
   - Central directory: http://localhost:8788/experiences

The setup script creates a private owner PIN and session secret, uses port 8788, and sets `PLAYBACK_MODE=simulate`. In simulation mode the server does not make any IllumiBot network calls. It also allows test requests without a real geofence only when `TEST_BYPASS_GEOFENCE=true` is set alongside simulation mode.

The test installer refuses to continue if an existing `.env` is not verified as simulation-only. The test branch has no access to production data, queue files, .env credentials, DNS or Cloudflare Tunnel configuration. Do not copy the production `.env` or `data/` directory into this test installation.

## First test checklist

- Sign in to the owner dashboard with the PIN printed by the setup script.
- Create an experience with a unique ID and hostname.
- Edit its branding and colors; add test shows (tokens are not required in simulation mode).
- Save a weekly schedule in a chosen IANA time zone and test always/manual modes.
- Publish it and confirm it appears in the central directory.
- Duplicate it, unpublish it, archive it, and restore it as a draft.
- Assign it to a configured controller record and verify the queued item retains its controller assignment.
- Submit a guest request and verify the queue advances using simulated playback.
- Confirm that no physical IllumiBot show starts.

For local hostname testing, use the configured local hostnames or add a local hosts-file entry pointing a test hostname to 127.0.0.1. Do not alter public DNS or the production tunnel for this test.
