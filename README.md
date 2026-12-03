<p align="center"><img src="docs/logo.png" width="100" alt="TouchLink logo"></p>

# TouchLink

TouchLink is an open-source macOS menu-bar app for sharing Force Touch trackpad taps over the internet. Pair two Macs with a six-character room code. A translucent dot shows your peer's contact position, and their pressure estimate changes how quickly your trackpad taps while your finger is down.

![Illustrated TouchLink demo showing a moving remote touch dot and two pulse rings when contacts begin together](docs/demo.gif)

*Illustrated demo. See the [menu-bar preview](docs/preview.png) for the two-person setup.*

## Install and try on one Mac

1. Use macOS 13 or newer on a MacBook with a built-in Force Touch trackpad. Install Xcode 15 or newer and launch it once to finish setup.
2. Clone the project and build the app bundle.

   ```sh
   git clone https://github.com/itspsr/touchlink.git
   cd touchlink
   bash scripts/package-macos.sh --native
   open dist/TouchLink.app
   ```

3. Click the TouchLink hand in the menu bar. Enable **Local test mode** and **Send touch**, then rest a finger on the trackpad and move it. Your own touch should appear as a mint dot and trigger the double-tap at contact onset, followed by pressure-dependent taps. No relay is used in this mode.
4. If you see a capture error or no movement, open **Permissions** in the popover. Request **Input Monitoring** or **Accessibility** as needed, then check **System Settings → Privacy & Security → Input Monitoring / Accessibility**. Add or enable **TouchLink.app**, quit and reopen it, and retry Local test mode. The prompt behavior varies by OS and signing identity. These public permission prompts do not guarantee access to the private framework.

The installer script creates an ad-hoc-signed app and ZIP in `dist/`. Omit `--native` for a universal Apple Silicon / Intel build. You can move the app to Applications before granting permissions. For downloaded builds use source builds if Gatekeeper rejects the app. The builds are not notarized.

### Xcode

Open `Package.swift` in Xcode. Select the **TouchLink** scheme with **My Mac**, then **Product → Run**. For permission testing, use the packaged app bundle above so System Settings can identify it by its bundle ID. This project uses Swift Package Manager and needs no generated Xcode project.

## Run the relay locally

From the repository root, with Node.js 22 or newer:

```sh
cd relay
npm ci
npm test
npm start
```

Open `http://127.0.0.1:8080/health` to check the relay. The app accepts `ws://127.0.0.1:8080/ws` for loopback only. A loopback URL always targets the machine running the client.

## Pair two Macs over the internet

1. Deploy the `relay/` directory as a single Docker web service. Use Node's `PORT` value (default 8080), bind to all interfaces inside the container, and point the platform health check at `/health`.
2. Confirm the public host serves HTTPS and accepts WebSocket upgrades at `/ws`. In both Macs' TouchLink popovers, enter the public hostname with `wss://` and append `/ws`.
3. On Mac A choose **Create**, then share the six-character room code privately. On Mac B enter the code and choose **Join**. Both should see **Peer connected**.
4. Turn on **Send touch** on the Mac that should transmit. Enable it on both to exchange touches and use the mutual pulse. The sending menu-bar item shows **LIVE** when paired and capture starts successfully. **Mute haptics** leaves the dot active.
5. Touch Mac A's trackpad to see the dot on Mac B. For Mac B to feel the pulses, keep a resting finger on Mac B's trackpad. With both users sending, lift both fingers and touch down within roughly 300 ms to try the double accent.

| Platform | Set up |
| --- | --- |
| Render | Create a Docker Web Service with root directory `relay` and health check `/health`. [Docker](https://render.com/docs/docker) · [WebSockets](https://render.com/docs/websocket) |
| Railway | Deploy the repository, set the service root directory to `/relay`, and generate a public domain for the service. [Public networking](https://docs.railway.com/guides/public-networking) |
| Fly.io | From `relay/` run `fly launch --no-deploy`, set `internal_port = 8080` in the generated HTTP service, then run `fly deploy`. Keep a single Machine. [Fly configuration](https://fly.io/docs/reference/configuration/) |

For local Docker testing run `docker build -t touchlink-relay relay` and `docker run --rm -p 127.0.0.1:8080:8080 touchlink-relay`. The relay keeps rooms in one process. A restart clears all rooms, and scaling horizontally would split peers across separate room maps.

## Source layout

```text
Package.swift                         Swift package and Xcode entry point
Sources/MTBridge/                     Runtime loader and C contact ABI
Sources/TouchLink/TouchCapture.swift  Contact snapshots and permission controls
Sources/TouchLink/NetworkClient.swift TLS WebSocket, ping and reconnect
Sources/TouchLink/Feedback.swift      HapticPlayer and floating PeerDot
Sources/TouchLink/Wire.swift          JSON messages and input validation
Sources/TouchLink/TouchLinkApp.swift  Menu-bar app, controls and local loopback
relay/                               RoomManager, WebSocket server, tests and Dockerfile
scripts/                             App bundle, icon and distributable ZIP packaging
docs/                                Logo, preview and illustrated GIF
.github/workflows/                   macOS builds, relay tests and tagged publishing
```

## Protocol and privacy

A client first sends `{"type":"create"}` or `{"type":"join","code":"A7BX92"}`. The relay replies with a `joined` event containing the room code and peer count. While the user has enabled **Send touch**, contact frames go to their peer at a maximum of about 60 Hz. Coordinates are the normalized contact centroid, with the origin at the trackpad's lower left.

```json
{"type":"touch","x":0.42,"y":0.71,"pressure":0.6,"fingers":1,"ts":1796256000000}
```

An `end` event clears the peer display when contact ends or sending stops. A missed release expires locally after 450 ms. The relay uses its monotonic receive clock for the 300 ms mutual-touch window and sends one `mutual` event to both peers. It rate-limits messages and drops stale connections using WebSocket ping/pong. Clients rejoin on transport failure using the last acknowledged room code if a peer still holds the room open. If the room has expired, create a fresh one.

The relay stores room membership and recent onset times in memory. It forwards validated frames without logging or persisting them. TLS protects traffic in transit. The relay operator can read frames and anyone with a valid room code can attempt to join the open seat. This MVP uses bearer codes and has no account authentication or end-to-end encryption.

## Known limitations and next steps

- **Private ABI.** `TouchCapture` uses a small C bridge to resolve MultitouchSupport symbols at runtime, sample the built-in device and pass only copied values to Swift. Layout assertions check our declarations, and symbol checks handle missing entry points. A macOS update can still change the runtime ABI, break capture or crash the app. This distribution model is unsuitable for the Mac App Store. Review the [reverse-engineered layout](https://github.com/calftrail/TrackMagic/blob/master/MultitouchSupport.h) and [callback reference](https://github.com/lauschue/Remotastic/blob/main/MultitouchSupport.h) before extending the bridge.
- **Pressure estimate.** Contact density, with the total contact field as fallback, is clamped to 0–1. It can vary with skin contact and hardware and may saturate. It does not measure calibrated Force Touch pressure.
- **Haptic delivery.** AppKit exposes preset patterns and can suppress pulses based on contact, device, focus or system settings. The normal rate is 2–8 taps per second. The mutual accent uses two `.levelChange` requests at the same 8 Hz cap. The app can request a distinct pattern, but cannot control its amplitude or confirm the pulse was felt. [Apple's performer documentation](https://developer.apple.com/documentation/appkit/nshapticfeedbackperformer)
- **Hardware verification.** A macOS build job verifies compilation and packaging. Real-device verification needs a supported MacBook for capture, and two for internet latency and the mutual pattern. The demo media illustrates the interface.
- **Possible v2.** Peer authentication and end-to-end encryption, calibrated device profiles, an iPhone companion using Core Haptics, and optional voice. Research any lower-level IOKit haptics separately. This version uses AppKit for playback.

## Packages

[GitHub Actions](https://github.com/itspsr/touchlink/actions) produces a universal macOS app ZIP and a Linux amd64 relay image archive. A `v*` tag attaches both packages to a prerelease after the builds pass. Unzip the relay artifact download, then load and run the image:

```sh
docker load -i touchlink-relay-linux-amd64.tar.gz
docker run --rm -p 127.0.0.1:8080:8080 touchlink-relay:0.1.0
```

[MIT license](LICENSE)
