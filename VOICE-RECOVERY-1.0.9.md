# KOW Voice iOS 1.0.9 candidate

## What changed

- Recoverable position/socket loss stops old native media first, then retries a fresh authenticated room/epoch, at most five attempts with backoff. It does not reopen an expired native lease.
- A matching pong on the new socket and a fresh, validated positioned snapshot plus native acknowledgement are required before restoring microphone intent.
- Only a microphone previously enabled by its user may resume. Manual off/disconnect, moderation, device replacement, auth denial, audio interruption and unsafe cleanup prevent automatic capture/reconnect.
- Backend source failures are distinguished from moderation using optional `sourceStale`. New iOS temporarily pauses capture/listening and retains user intent while awaiting fresh valid coordinates. Older clients remain protocol-compatible but may still require manual mic re-enable.
- The backend patch adds a two-second API timeout, single-flight player polling, atomic snapshot validation, a 2.5-second source freshness cutoff, websocket heartbeat/backpressure handling and aggregate health counters. It never disguises cached coordinates as fresh.

## Validation and release gates

JavaScript tests, source lint and typecheck are local checks only. Native guard code is unchanged. This is not a signed IPA and not a TestFlight deployment. Do not claim the iPhone background/recovery behavior is verified until tested on real devices with the game foregrounded.

Before release test Wi-Fi/cellular transitions, transient position-source loss, long outage/retry exhaustion, mic off during reconnect, user disconnect during auth, moderator mute/revoke, duplicate identity, Bluetooth route removal, calls/Siri interruption and app suspension. Check no stale-position audio leaks and no duplicate capture/rooms survive cleanup.

Use an iOS TestFlight build with auto-incremented build number after normal signing/build review. The EAS profile uses remote version numbering; local buildNumber 7 does not prove the eventual signed build number.

Backend source is separate: `../backend/src/server.js` and `../backend/src/position-health.mjs`. Do not upload only server.js without its new module. Obtain the live VPS source/image evidence and compare before backup/deploying; no live server changes have been made by this patch.

The supplied `Check-KOW-Voice-Stability.ps1` runs a read-only VPS audit. Its results are needed to identify the deployment target and investigate the common PC/Android/iOS outage. Code-level robustness defects are not proof of the observed outage's root cause.
