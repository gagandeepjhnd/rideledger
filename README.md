# RideLedger: rideshare profit and loss

An installable Android app (Progressive Web App) for drivers who work several rideshare and delivery apps
(Uber, DiDi, Ola, Zoomy, Uber Eats, DoorDash, Bolt and so on). It shows what you really make after costs.

This repository holds only the app code. Your earnings data never goes here: it lives on your phone and, if you turn on the online copy, in a separate private repository.

## What it does
- Log earnings per app and per day: fares or payout, tips, bonuses, app fees, hours online, distance, trips.
- Log expenses: fuel, EV charging, insurance, rego/WOF/RUC, maintenance, phone, tolls, parking and more.
  Tag an expense to one app, or mark it Shared.
- Summary for this week, last week, this month, last month, NZ tax year (1 Apr to 31 Mar), this year, all time or a custom range:
  net profit, income, expenses, profit per hour, profit per km, trips, and an amount to set aside for tax.
- Profit chart per day, week or month (blue profit, red loss; tap a bar for details).
- Per-app table: income, costs, profit, per hour, per km. Shared costs are split by each app's share of income.
- Optional vehicle running cost per km (wear, tyres, depreciation) taken off profit.
- Up to 8 apps, rename, hide or delete. Currency symbol, km or miles, light/dark theme.
- Export CSV (opens in Excel/Sheets), back up and restore as JSON.
- Works offline. Data stays on the phone (browser storage). Nothing is sent anywhere.

## Try it locally
    cd rideshare-tracker && python3 -m http.server 8790
Then open http://localhost:8790.

## Host it on GitHub Pages and keep the data online
1. Create a **public** repository (for example `rideledger`) with the files in this folder at its root. The code holds no personal data.
   GitHub Pages is free for public repositories. A private code repository needs a paid GitHub plan for Pages (or use Cloudflare Pages, which works with private repositories).
2. In that repository: Settings > Pages > Build and deployment > Deploy from a branch > `main`, folder `/ (root)`. The app appears at `https://<your-name>.github.io/rideledger/`.
3. Create a second, **private** repository for the data (for example `rideledger-data`). Tick "Add a README file" so it is not empty.
4. Make a fine-grained personal access token: GitHub > Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token.
   Repository access: Only select repositories > `rideledger-data`. Permissions: Contents > Read and write. Pick an expiry date you will remember.
5. In the app: Settings > Online copy (GitHub). Enter `your-name/rideledger-data` and the token, tap Save to GitHub, and tick "Save online automatically".
   On another phone, enter the same two things and tap Load from GitHub.

The data is saved as `rideledger.json` in the private repository, and every save is a commit, so older versions can be recovered from the history.
The token is kept only in that phone's browser storage and is never written into backups, CSV exports or the synced file.

## Put it on an Android phone (other hosts)
Install needs the files hosted on HTTPS. Any static host works, for example:
- Cloudflare Pages: `npx wrangler pages deploy rideshare-tracker --project-name rideledger`
- Netlify Drop or GitHub Pages: upload this folder as is.

Open the URL in Chrome on Android, then menu > **Add to Home screen / Install app**. It opens full screen like a normal app.

## Play Store APK (optional)
Wrap the hosted URL as a Trusted Web Activity with https://www.pwabuilder.com (Android package) or Google's Bubblewrap CLI.
That needs the site live on HTTPS first and a Play developer account.

## Files
`index.html` screens, `style.css` styles (light/dark), `app.js` all logic, `sw.js` offline cache
(bump `VERSION` when files change), `manifest.webmanifest` install info, `icons/`.
