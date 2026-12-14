# YouTube Music for Coda

- Only edit, build, commit and release in FeoEarth/Codaplugin_YTMusic. Treat host checkouts as read-only. Never open host PRs.
- Keep the original Coda SDK declaration intact in sdk/. Record the upstream revision and checksum in THIRD_PARTY.md. Check capability signatures against both hosts. Register only implemented members.
- Use TypeScript and the Coda bridge. No runtime packages, eval, remote code, Node or browser-only globals. Keep transport, parsing and feature logic separate.
- Never log credentials, user content, tracking parameters or media URLs. Keep sessions in host account storage. Do not replay writes. Use test doubles for mutations.
- Prioritize actual playback of content available to guests and free accounts, including public YouTube music videos. Do not equate ad metadata, routine media signing, or missing direct URLs with a Premium requirement. Investigate supported playback paths and normal media delivery; support the official player's permitted ad-skip controls. Respect required ads, paid-content entitlements, DRM and other genuine access controls. Clearly disclose unofficial API, account and compatibility risks; distinguish simulated checks from verified playback.
- Run npm ci, npm test, npm run engines and npm run live per README. Report skipped or restricted tests. Never commit captures, live credentials or node_modules.
- Build reproducibly with npm run build. Use npm run stage-release to refresh the tracked ZIP, index.json, update.json and SHA256SUMS. Link releases to the tag in this repository. Actions is manual only. Do not dispatch workflows without explicit authorization.
