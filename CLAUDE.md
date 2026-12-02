# RideLedger

Installable web app (PWA) for rideshare drivers in NZ to track profit and loss across Uber, Uber Eats, DiDi, Bolt, DoorDash and others. Plain HTML/CSS/JS, no build step. Hosted on GitHub Pages from `main`, root folder.

- `app.js` all logic and state (localStorage key `rideledger.v1`); `import.js` reads Uber (yearly and monthly tax summaries), DiDi and Bolt monthly PDF summaries with pdf.js from cdnjs; `logbook.js` reads Logmate vehicle-usage exports (CSV or Excel via SheetJS from cdnjs); `sw.js` offline cache (bump `VERSION` whenever a file changes).
- Vehicle cost uses IRD kilometre rates (`KM_RATES` in app.js, keyed by tax-year start). Add each new year's rates when IRD publishes them (usually June).
- Optional online copy: saves `rideledger.json` to a private repository through the GitHub contents API with a fine-grained token kept only in the browser (`rideledger.gh`). Never put the token in backups or the synced file.
- Never commit personal data (statements, logbooks, exports). This repository holds code only.
- Keep it working at phone width with no sideways scroll, in light and dark themes. Copy is plain and direct.
