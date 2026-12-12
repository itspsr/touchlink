<p align="center">
  <img src="docs/logo.png" width="96" alt="TouchLink 3D app icon with a hand tapping a trackpad">
</p>

# TouchLink — Remote trackpad haptics for macOS

TouchLink is an **open-source macOS menu-bar app** for sharing live touch position and Force Touch trackpad haptics over the internet. Pair two people with a six-character room code, see each other’s named touch dots, and send a heart with three quick taps. Join from the native Mac app, TouchLink Cloud, or the Chrome and Safari companion extensions.

[Open TouchLink Cloud](https://itspsr.github.io/touchlink/cloud/) · [Download builds](https://github.com/itspsr/touchlink/actions/workflows/build.yml) · [Install the Mac app](#install-touchlink-for-macos) · [Deploy the relay](#pair-two-macs-over-the-internet)

## Triple-tap heart gesture ❤️

![Animated TouchLink browser capture showing a heart appear after a remote triple tap](docs/images/triple-tap-heart.gif)

*The receiving browser shows the heart after its peer triple-taps. See the [full session screenshot](docs/images/heart-session.webp) for the peer name and approximate distance.*

1. **Try it solo.** Open [TouchLink Cloud](https://itspsr.github.io/touchlink/cloud/) and tap the web touchpad three times quickly without dragging. The heart appears in the local demo.
2. **Send it to a peer.** Join the same room, enable **Send touch**, and triple-tap. The heart appears for both people.
3. **Feel it on a Mac.** On the receiving Mac, keep a finger on a supported Force Touch trackpad with **Mute haptics** off. The native app requests three preset haptic pulses.

## Remote touchpad sharing across macOS, Chrome and Safari

| Client | Install | Receive |
| --- | --- | --- |
| **TouchLink Cloud** | Open the browser link | Live named dot and heart |
| **Chrome / Safari companion** | Load the extension package | Live named dot and heart |
| **TouchLink for macOS** | Open the menu-bar app on macOS 13+ | Floating peer label, heart, and preset trackpad haptics |

## TouchLink v0.4

| Feature | Where to use it |
| --- | --- |
| One-click rooms | Open the relay's own hosted web UI. Its relay URL fills in automatically. |
| Private invites | Choose **Private room**, share the link within two minutes, and select **Let them in** when the guest asks. |
| Trusted contacts and Knock | Enable contacts in the browser, exchange a pairing link, and approve the contact. Send hearts or a knock later. A recipient can accept, decline, or enable Do Not Disturb. |
| Thinking of you | Use the heart button in the Mac menu bar, send a contact heart from the browser, or add the TouchLink Heart widget to your iPhone Home Screen. The widget opens the app and asks before sending in a connected room. |
| First touch | Join a room, send a test tap, and wait for the peer to confirm. On Mac, rest a finger on the trackpad. |
| Collection and call pad | Save a drawing or rhythm from the browser. Each peer can delete their own copy. Open the pad in picture-in-picture where the browser supports it, or use compact layout. |
| Gesture packs | Triple-tap heart remains available. In the browser, Greetings adds double-tap wave and long-press sparkle, and native Mac receivers use distinct preset patterns. |
| iPhone companion | Join by code or private invite. Keep the app open for visual feedback and short haptics. |

### Host the relay and browser together

[Deploy to Render](https://render.com/deploy?repo=https://github.com/itspsr/touchlink) uses the included blueprint, or build a combined image from the repository root:

```sh
docker build -f relay/Hosted.Dockerfile -t touchlink-hosted .
docker run --rm -p 8080:8080 touchlink-hosted
```

Expose the service behind HTTPS with WebSocket upgrades at `/ws`, and open its `/cloud/` page. Set the GitHub repository variable `TOUCHLINK_RELAY_URL` to the public WSS URL and redeploy Pages if you want GitHub Pages to prefill that relay too. Without a configured relay, the public demo offers local mode and manual entry.

Contact inboxes work while the recipient is offline. For restart persistence, point `TOUCHLINK_CONTACT_STORE` and `TOUCHLINK_HEART_STORE` at separate files on a writable persistent volume. Browser contact lists and collection copies stay in that browser. Treat contact pairing and private-room URLs as private links.

### Install the iPhone companion

Download **TouchLink-iOS-Xcode** from [GitHub Actions](https://github.com/itspsr/touchlink/actions/workflows/build.yml). Open the generated project, select a signing team for the app and widget, choose your connected iPhone, and run in Xcode. From source, run `xcodegen generate` inside `ios/` before opening the project. The app targets iOS 17 or newer. The simulator can check UI and networking, while physical haptics require an iPhone.

## Room activities

Open the **Room activities** panel under the browser touchpad.

| Activity | How to use it |
| --- | --- |
| Draw together | Enable **Draw together** to see fading strokes from both touch positions. |
| Hold hands | Keep touching both pads for about 400 ms. A ring appears between the named touch points. |
| Tap rhythm | Select **Record**, tap the pad or **Tap beat**, then stop and send up to eight beats. |
| Save a heartbeat | Save a recorded rhythm in your browser and replay it locally or send it in a room. |
| Livestream hearts | Create audience links in a room. Share the viewer link and add the overlay link as a browser source. Audience members cannot join the private room through these links. The relay limits heart traffic. |
| Heart for later | Enter a secure relay, add an optional note, and share the one-time link. Hearts expire after 24 hours. |
| Gesture packs | Select Greetings or Playful for double taps and long presses. Triple-tap heart still works. |
| Shared focus room | Enable Focus mode to quiet effects and tap **Check in** when you want to send a short signal. |

Use the updated v0.4 relay for network features. The Mac app receives rhythms and gesture presets when a finger is resting on a compatible trackpad. Recording and livestream controls are in the browser.

Offline hearts are kept in relay memory by default. Set `TOUCHLINK_HEART_STORE` to a writable JSON file on a persistent volume to keep unopened hearts across relay restarts. Run only one relay process per store. Anyone with the one-time link can redeem that note.

## Cloud browser rooms

Open [TouchLink Cloud](https://itspsr.github.io/touchlink/cloud/) from a regular browser or inside a cloud-hosted browser session. Enter your public `wss://` relay URL, choose **Create room**, then **Copy room invite**. The invite opens the browser UI with the relay and room code filled in. Your peer confirms the endpoint and selects **Join room**. Share links privately and keep the host tab open while the peer joins. The invite carries only the relay URL and room code in its URL fragment. It does not accept relay URLs with embedded credentials or query parameters.

The website hosts the interface. Use a deployed relay for remote rooms, or open the page for a local demo without a relay. The same room interoperates with the native Mac app. Browser playback is visual.

## Browser companions

Try the [live demo](https://itspsr.github.io/touchlink/companion/) and drag on the touchpad. It works locally without an extension or relay. To pair, open the companion tab, enter your relay URL and choose **Create room** or **Join room**. Turn on **Send touch** to share drags in the pad. The companion has no website content scripts or browsing permissions. Chrome requests optional geolocation permission when you turn on location sharing.

### Chrome

1. Open the latest successful [TouchLink build](https://github.com/itspsr/touchlink/actions/workflows/build.yml), download **TouchLink-Chrome**, and extract the archive and its inner ZIP.
2. Open `chrome://extensions`, enable **Developer mode**, and choose **Load unpacked**. Select the extracted folder containing `manifest.json`. If you've cloned the repository, select `extension/` directly.
3. Click **TouchLink Companion → Open touchpad**. Keep the companion tab open during the session.

### Safari on macOS

1. Install Xcode. Download **TouchLink-Safari-Xcode** from [TouchLink builds](https://github.com/itspsr/touchlink/actions/workflows/build.yml) and extract its inner ZIP. To generate the same project from source, run `bash scripts/prepare-safari.sh` and open the generated Xcode project under `dist/`.
2. Choose the **TouchLink Companion** app scheme and **My Mac** in Xcode, then **Product → Run**. If Xcode requests a signing team, select your team in Signing & Capabilities.
3. Enable the extension in **Safari → Settings → Extensions**. For an unsigned development build, see [Apple’s Safari extension setup](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension). Click the toolbar button and choose **Open touchpad**.

These packages are development installs. The browser companion draws the incoming dot and can send its own drag events to another browser or the Mac app. To feel taps, use the Mac app on a Force Touch MacBook and keep a finger on its trackpad.

## Live touch dots, names and approximate distance

- Set a **Display name** to identify your dot and your session.
- Enable **Share approximate location** on both devices to see a rounded straight-line distance. The relay receives coarse coordinates and returns only the distance to each peer. Turning sharing off clears your coordinates from the current session.
- Both people can touch the pad together to trigger the mutual-touch accent. Use the updated relay for display names, distance, and hearts.

## Demo gallery

![Animated walkthrough of the local demo, room pairing and mutual touch](docs/demo.gif)

| Start in the browser | Pair a device |
| --- | --- |
| ![Local demo in the companion tab](docs/images/local-demo.webp) | ![Pairing screen with a six-character code](docs/images/pairing.webp) |
| **Live touch** | **Both touching** |
| ![Peer and local dots on the companion pad](docs/images/live-session.webp) | ![Both touching appears in the companion](docs/images/mutual-touch.webp) |

![Illustration showing the browser sending touch positions to the macOS app](docs/images/browser-to-mac.webp)

## Install TouchLink for macOS

1. Use macOS 13 or newer on a MacBook with a built-in Force Touch trackpad. For source builds, install Xcode 15 or newer and launch it once to finish setup.
2. Download **TouchLink-macos-26** or **TouchLink-macos-15** from the latest successful [build](https://github.com/itspsr/touchlink/actions/workflows/build.yml), extract the inner ZIP, and open **TouchLink.app**. To build from source instead, clone the project and run:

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
docs/                                Project site, logo, gallery and demo GIF
extension/                           Shared Chrome and Safari companion source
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
- **Hardware verification.** A macOS build job verifies compilation and packaging. Real-device verification needs a supported MacBook for capture, and two for internet latency and the mutual pattern. The browser gallery includes captures from a local Chromium session plus labeled illustrations.
- **Possible v2.** Peer authentication and end-to-end encryption, calibrated device profiles, an iPhone companion using Core Haptics, and optional voice. Research any lower-level IOKit haptics separately. This version uses AppKit for playback.

## Packages

[GitHub Actions](https://github.com/itspsr/touchlink/actions) produces a universal macOS app ZIP, Chrome companion ZIP, Safari Xcode project ZIP, and Linux amd64 relay image archive. A `v*` tag attaches the packages to a prerelease after the builds pass. Unzip the relay artifact download, then load and run the image:

```sh
docker load -i touchlink-relay-linux-amd64.tar.gz
docker run --rm -p 127.0.0.1:8080:8080 touchlink-relay:0.4.0
```

## First test

Pair two Macs and try a triple tap. Ask the receiver to confirm the heart animation and the physical tap separately.

[Pair two Macs over the internet](#pair-two-macs-over-the-internet) · [Explore more projects by Pratik Kumar](https://itspsr.github.io/projects.html#start-here)

## License

TouchLink is distributed under the [MIT license](LICENSE).
