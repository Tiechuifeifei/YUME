# YUME — Wedding Camera

**A shared camera for collective memory.** An individual interaction design project by Yufei Hu (2026), with AI-assisted implementation.

YUME is a WeChat Mini Program prototype that combines photographs and short voice notes in a shared wedding album. It explores analogue rituals in a digital gathering: an unfiltered viewfinder, two scene-specific film looks, a darkroom-inspired reveal, and a record-inspired voice interface.

## Repository

- `miniprogram/`: source snapshot of v2.7.5. The original Chinese guest-facing interface is retained.
- `portfolio/`: English browser-based case study and interactive reconstruction (local demonstration, not connected to a live wedding album).

## Running the native prototype

1. Import `miniprogram/` into WeChat DevTools. Replace the placeholder AppID with your own authorized Mini Program AppID.
2. Set a dedicated test cloud environment, test event identifier and test access code in `config.js`. Create a `moments` collection and configure appropriate database and storage rules.
3. Configure the Mini Program privacy notice, camera and microphone permissions, then test on a real device.

The client-side access code is a prototype convenience, not security. Do not use a real guest album without server-enforced membership and ownership rules. Cloud configuration, actual invitation codes, personal media and local development settings are intentionally excluded.

## Status

Native on-device prototype; full-scale wedding deployment and concurrent-load performance are not established. The browser demonstration uses illustrative imagery and local-only interactions.
