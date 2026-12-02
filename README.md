# Friedman & Singhal

An invitation to celebrate Johanne and Adi’s marriage, with an animated envelope, butterfly surprises, a private tour of Mabee Farm’s historic Dutch homes, travel and hotel details, a photo album, and editable household guest details.

## Run locally with Bun

The project pins Bun 1.4.5. Bun runs Vite, the SQLite collector, tests and the shareable export. Biome formats and checks the project, including HTML.

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run build
bun run preview --port 4173 --strictPort
```

Open [the local preview](http://127.0.0.1:4173/). For live editing, use `bun run dev`. Run `bun run format` to apply Biome formatting and fixes.

## Public and planning views

The main site shows the celebration heading, names, date and venue beside the envelope and “Click me” invitation opener, followed by the keep-in-touch section. The invitation’s Mabee Farm venue line links directly to Google Maps. The public page has no header, guide cards, gallery, FAQs, footer, or details button inside the invitation.

The unlisted `/private/` route keeps the full site, including its header navigation, guide, gallery, FAQs, footer, formal RSVP form, planning notes, and yellow highlights. Its header has no RSVP button; the invitation and page-level actions still open the form. Its Mabee Farm venue names also link directly to Maps. It is marked `noindex, nofollow` and has no link from the public page. It is not password-protected; anyone who knows the URL can open it.

Both views come from the same `index.html` template. Mark unfinished sections with `data-planning-only` and public replacements with `data-public-only`. `scripts/site-views.mjs` removes the other view's content before serving or building it. A public build fails if a yellow `<mark>` survives, so a draft cannot accidentally become an unhighlighted public claim. To publish a confirmed detail, remove its planning-only marker and draft highlights. The `private/index.html` file is only a build entry point; edit the shared root template.

The build emits `dist/index.html` and `dist/private/index.html`, with shared assets. Both routes use the same response service and existing household edit session. The private RSVP is functional, not a separate test collector.

## Share privately with family

`bun run family-review` produces `family-review/Friedman and Singhal - Family Review.html` from the planning view. Send that file for review. Open it in a browser to see the invitation, album and yellow annotations. It embeds the images, fonts and calendar. Google Maps and the farm-history link open their respective external sites when selected. The offline form shows the fields for review and does not start a collection session or send a response.

Print the invitation from the browser, or save it as a PDF, for relatives whose mail app previews an HTML attachment without running its interactions. The print layout uses the celebration details, hotel information and guest questions from the same site.

## Website link preview

Sharing `https://friedmanandsinghal.com/` lets supporting messaging and social apps display the floral invitation banner in `public/wedding-preview-v1.png`. The Open Graph and large-image card metadata are in the initial `index.html`, so preview crawlers do not need JavaScript. The 1200 × 630 image is public and includes only the names, date, venue, and approved artwork.

Edit `scripts/social-preview.html` and run `bun run share-image` to regenerate it using installed Chrome. The renderer waits for the bundled fonts and images. When replacing an image already shared, use a new filename and update the metadata to avoid stale image caches. Messaging services control preview cropping, display, and cache refresh; an existing message may retain its old preview.

## Current guest information

Saturday, September 4, 2027 at Mabee Farm Historic Site, 1100 Main Street, Rotterdam Junction, NY 12150. The tentative 4:00 p.m. arrival note appears only in the planning view. The shared calendar event covers Friday, September 3 at noon through Sunday, September 5 at noon, New York time. The farm is offering an optional private tour of the historic Dutch homes. The planning view also retains the proposed shuttle from the hotel to the venue.

The planning celebration panel has one “Add to calendar” disclosure with Apple Calendar and Google Calendar options. The public form shows the same control in its confirmation after a saved response includes at least one Yes attendance answer; unsure-only or No responses do not show it. On iOS, the `.ics` download goes through the system calendar importer; the Google Calendar link opens Google's prefilled event page. Both cover the Friday-noon to Sunday-noon celebration weekend in New York time. Keep that range in the event data, without adding a schedule explanation to the controls. When changing event details, update both Google links in `index.html` and `public/private/wedding-weekend.ics`; the calendar tests check that they agree.

The planning view uses yellow on the details awaiting family decisions. Hampton Inn Schenectady Downtown and a 40-room block are the working example. The arrival time, exact hotel arrangements, cocktail attire, July 15 reply date, catering arrangements, and shuttle pickup details can be revised. The tour time and meeting spot are still open. These details, along with the full guide and gallery, remain in the planning view rather than the pared-down public page.

| Material                                                | Source                                           |
| ------------------------------------------------------- | ------------------------------------------------ |
| Invitation, venue, shuttle, hotel, highlights, and FAQs | `index.html`                                     |
| Celebration weekend calendar, Friday noon–Sunday noon   | `public/private/wedding-weekend.ics`             |
| Invitation artwork and public sample album              | `public/art/`                                    |
| Approved photographic album and dates                   | `public/album/`, `src/album.ts`                  |
| Page interactions, album navigation and print styling   | `src/main.ts`, `src/styles.css`                  |
| Household replies and contact fields                    | `src/rsvp.ts`, `src/rsvp.css`, `server/rsvp.mjs` |
| Portable copy generator                                 | `scripts/family-review.mjs`                      |

The planning-view album contains 29 approved photographs. Each has a caption, a date and descriptive alt text in `src/album.ts`. The final three photographs are by the Mohawk River, ending with the couple’s portrait. The tracked files in `public/album/` are the approved export. Additional candidate photos are ignored by Git. Private source documents, the guest workbook, its renderer, the local RSVP database and generated family-review files are excluded.

The canonical guest-planning workbook is the Excel file in Google Drive. Its private link and current editing instructions are in `.local/wedding-workbook/README.md`. Use that handoff for future guest, contact, and room-planning updates. Local Excel copies and generation scripts are historical material; do not treat the former Downloads workbook as current or regenerate over the Drive workbook.

The paper and floral composition drew on [Posy](https://www.rileygrey.com/designs/preview/70/300/80). The event and travel layout drew on [Soria](https://soria-demo.squarespace.com/) and [Rey](https://rey-demo.squarespace.com/). The [artwork credits](public/licenses/wedding-art.md) list the historical illustrations and reuse terms. The historical society documents the Dutch barn, boats on the Mohawk River, homestead date and wedding address. [Farm history](https://schenectadyhistorical.org/site/mabeefarm/) · [Wedding brochure](https://schenectadyhistorical.org/wp-content/uploads/2023/02/Weddings-at-The-Barn-at-Mabee-Farm.pdf)

## Guest details now, formal RSVPs later

The public page uses `data-response-mode="details"` on the `<html>` element in `index.html`. Name and early availability are required. Email, phone, and full mailing address are required unless every guest in the response selects No; in that case contact details are optional. The availability choices are Yes, Not sure yet, and No; the required hotel question appears after either Yes or Not sure yet, with only Yes and No hotel choices. Its Yes label adds “if we can make it” only for uncertain attendance. These are planning estimates, not formal RSVPs. Dietary questions and the RSVP deadline are hidden, and previously saved dietary preferences are retained.

Mailing addresses use country-specific required components and postal-code patterns from `src/address-rules.json`. The US requires a state and ZIP code; countries without postal codes do not acquire a fake postal-code requirement. `src/address.ts` validates and formats the address consistently for the local and hosted services. Existing freeform addresses remain visible when editing; missing components must be confirmed rather than guessed. Address checks establish completeness and format, not postal deliverability, and do not send the address to an external lookup service.

The phone field uses `libphonenumber-js` with the existing `autocomplete="tel"` behavior. A supplied `+` or `00` country prefix takes precedence; a local number uses the selected address country without adding a country-code prefix to the displayed number. Formatting happens on blur or save, so typing and autofill do not lose cursor position. There is no separate phone-country selector.

To refresh the country metadata, run `bun scripts/update-address-rules.mjs`, then `bun scripts/generate-address-rules.mjs`. Review and commit both the JSON and generated `google-apps-script/AddressRules.gs`; `bun run check` detects stale generated rules.

The same source sets `data-private-response-mode="rsvp"` to override the planning route independently. That route retains the formal RSVP labels, attendance choices, dietary fields, and yellow deadline notes.

To open formal RSVPs later, change that one attribute to `data-response-mode="rsvp"` and deploy. The page restores its RSVP labels and dietary questions. A guest returning from the details phase must make a fresh attendance choice; tentative answers are never preselected as formal acceptance. Names, contact information, hotel preferences, and dietary notes carry forward. Confirm and publish the retained planning-view deadline and catering copy before that future release.

Both phases use the same service, browser edit token, and append-only history. Snapshots record `stage`, with missing stage treated as the legacy RSVP format. New forms send `schemaVersion: 2`, which enforces complete public contact details on the server unless every guest declines; older unversioned forms remain compatible during rollout, and versioned replies retain their validation on later edits. Do not roll the service back to a version that cannot read details-stage responses. No existing responses or workbook rows need to be replaced to switch the page mode.

## Response storage and email

On the Mac, `server/rsvp.mjs` stores one editable household reply per browser in `.local/rsvp/rsvp.sqlite`. Email, phone and mailing address are collected once per household, required in the public details flow unless every guest declines, and optional in the private RSVP flow. Availability, hotel preferences, and retained dietary notes are recorded per invited guest. Returning to the same hostname in the same browser reopens the reply using a one-year HTTP-only cookie. The local collector does not send email. The SQLite store is Git-ignored and excluded from HTTP file serving. Every accepted save appends the complete reply and a UTC timestamp to `reply_history` in the same SQLite transaction. The private organizer can inspect revisions ordered by `edit_key, revision`. On upgrade, the latest known value of an older household is imported with its original revision and an unknown save time. Earlier overwritten values cannot be reconstructed.

Tests use temporary databases. To run a separate browser test server, set `FAS_RSVP_STORE` to an absolute temporary directory outside the project. The Bun server can read and update replies written by the previous Node server in the existing database.

The hosted site uses the same native form with an Apps Script bridge. The shared wedding Google account owns the private response workbook. Each successful save records a complete, immutable snapshot in “RSVP history”; “Current RSVPs” displays the latest reply from each browser household. The first 16 history columns keep their existing positions. Appended columns record the phase, unsure guests, hotel preferences, and readable early availability; details-phase submissions leave formal attending/declining columns blank. Every save sends a technical notification to the shared organizer inbox and the configured organizer CC. A separate brief guest summary is sent to its configured recipient only on a first reply or when a guest is added. Details-phase emails identify answers as early availability. Ordinary edits retain full history without resending the summary. The explicitly invited organizers can view the private workbook. Organizer addresses and the private Sheet ID are stored in Script Properties and the local deployment handoff, outside this repository. Setup test rows were removed after save, edit, history and mail verification.

The public Pages deployment cannot read the local SQLite store. Previous local responses stay on the Mac. Public responses use a random browser edit token and are stored privately by Apps Script. Saving from a new browser starts a new household reply. [Service setup and operating notes](google-apps-script/README.md)

The page warms the RSVP connection while idle and keeps it open between visits to the reply card. The last confirmed response is held in page memory, so reopening the card is immediate once loaded. After 30 seconds, the card checks for newer data in the background. A refresh cannot replace fields the guest has started editing, and saves still require the server's matching revision. No response bodies are added to persistent browser storage. Reloading the page starts a new in-memory cache, and a cold Google connection can still take several seconds.

## Deploy the approved guest view

The existing Pages workflow builds a static release with `bun run build:pages` and publishes `dist/` after a push to `main`. The custom domain is configured in `public/CNAME`. A public repository and Pages site expose the approved photographs, dates, captions, invitation, and frontend code. Anyone with access can download them. The Pages artifact contains no guest workbook, applications, responses, organizer credentials, or local database.

The repository Actions variable `RSVP_URL` points to the shared account’s Apps Script `/exec` endpoint. The Pages build uses it to load an invisible bridge while the guest stays in the native form. If this variable is removed, a later build falls back to a clear preview with submission disabled. There is no dependency on a loopback API from the public site. This setting is visible to guests. Store organizer-only Sheets, mail credentials and edit tokens outside the public repository and Pages build. Verify initial save, edit, owner alert, and revision history in the chosen collector before collecting real responses. [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
