# Rain Pockets for iPhone

A Capacitor app that bundles the Rain Pockets tool from `public/investigate/rain-pockets/`, so the app and
mycoview.com share one codebase. Bundle ID: `com.mycogeeky.rainpockets`. iPhone only, portrait.

This is a test build for your own phone with a free Apple ID. It has no push notifications yet. Those need the
paid Apple Developer Program, as does TestFlight and the App Store.

## Run it on your iPhone (Mac Studio)

1. **Install Xcode** from the Mac App Store (free, large download). Open it once and let it install its components,
   including the iOS platform when it asks.
2. **Sign in:** Xcode → Settings → Accounts → **+** → Apple Account. Your normal Apple ID is fine; Xcode shows it as
   "Your Name (Personal Team)".
3. **Get the project:** clone this repo (GitHub Desktop works, or Terminal:
   `git clone https://github.com/mycogeeky/mycoview-website.git`).
4. **Open** `apps/rain-pockets-ios/ios/App/App.xcodeproj` in Xcode. The first open downloads Capacitor through
   Swift Package Manager; wait for "Resolving packages" to finish.
5. **Signing:** click **App** in the left sidebar → target **App** → **Signing & Capabilities** → Team: your
   Personal Team. If Xcode says the bundle identifier is unavailable, change it to something unique such as
   `com.yourname.rainpockets`.
6. **Connect your iPhone** with a cable, unlock it and tap **Trust**. On the iPhone, turn on
   Settings → Privacy & Security → **Developer Mode** (it appears after the phone has been connected to Xcode) and
   restart when asked.
7. **Pick your iPhone** in the device menu at the top of Xcode and press **Run** (▶).
8. **First launch only:** if iOS blocks it, go to Settings → General → **VPN & Device Management**, tap your Apple ID
   under Developer App, and tap **Trust**.

With a free Apple ID the app stops opening after **7 days**. Plug in and press Run again to renew it; your saved spots
stay.

## Things to know

- **Saved spots are separate from Safari's.** The app keeps its own storage. To move spots over, use **Export** on
  the My spots board in Safari, then **Import** in the app.
- **Plan a Visit and other site links** open mycoview.com in Safari.
- Map tiles, radar rainfall and weather still need a connection; the app itself and your spots load offline.

## Updating the app after the site changes

The web files are copied into `ios/App/App/public/` and committed, so Xcode can run the project without Node.
After changing `public/investigate/rain-pockets/` (or the shared lab files), refresh the copy:

```sh
cd apps/rain-pockets-ios
npm install        # first time only
npm run sync       # rebuilds www/ from the site and copies it into the Xcode project
```

Then press Run in Xcode again.

## What the build script changes

`scripts/build-www.mjs` mirrors the site's paths into `www/`, swaps the cdnjs Leaflet for a bundled copy, drops the
site tool bar, and adds `app-src/app.css` (notch and home-indicator spacing, hides the Workbench link) and
`app-src/app.js` (opens non-bundled site links in Safari). The page itself is not edited.

The icon source is `resources/icon-source.html`, rendered to `resources/icon-1024.png`.
