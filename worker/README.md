# Rover backend

A small Cloudflare Worker that lets Rover read the Cybertruck's charge and position, send stops to its navigation, and show the family a live ETA page with no map or position on it.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/DukeofATL/cyberrover/tree/rover-v2/worker)

## Setup, once

1. Press the button above. Cloudflare copies this folder into your GitHub, makes the storage, and deploys it. Note the address it gives you, like `https://cyberrover.<you>.workers.dev`. If you connect the repo yourself instead, set the build's branch to `rover-v2` and its root directory to `worker`, or Cloudflare deploys the Rover site instead of this backend.
2. Open that address. The setup page shows the two values the Tesla app needs.
3. At developer.tesla.com, create an app with that origin and redirect URI, and the vehicle information, location and commands scopes. Add a payment method there; Rover's use should stay inside Tesla's $10 monthly credit.
4. Back on the setup page: paste the client ID and secret, press Register, then Connect Tesla.
5. Open the phone link it shows on the phone Rover runs on.

## What it costs

- Cloudflare: the free plan covers it.
- Tesla: about $0.002 a reading and $0.001 a command, less a $10 monthly credit. Rover reads every two minutes only while driving, and the Worker caps paid calls at 450 a day.

## Safety

- Only phones opened from a phone link can use the API, and only Rover's own site can call it from a browser.
- The setup page belongs to the browser that opens it first, and its Tesla app fields lock once the truck is linked.
- The truck is never woken to read it. A sleeping truck reads as asleep.
- The family page shows the ETA, miles left and the next stop. It never shows a position.

## Develop

```
pnpm install --ignore-workspace
pnpm test
pnpm typecheck
```
