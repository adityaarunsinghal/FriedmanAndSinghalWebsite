# Native RSVP service

This Apps Script web app is owned by the shared wedding Google account. The wedding website loads `Bridge.html` in an invisible frame, keeps all form controls on the invitation, and sends requests through Google's script runner.

The script stores each accepted response as a complete snapshot in a private Google Sheet. The current form uses a random browser edit token. Only its SHA-256 hash reaches the history sheet. Optimistic revision checks reject stale saves. Repeated delivery of the same successful request returns its saved revision.

## Account configuration

Keep these Script Properties in the shared account's project settings.

| Property                 | Value                                       |
| ------------------------ | ------------------------------------------- |
| `spreadsheetId`          | Private response workbook ID                |
| `notificationEmail`      | Primary organizer address                   |
| `notificationCc`         | Comma-separated organizer addresses to copy |
| `guestNotificationEmail` | Recipient of new-guest summaries            |
| `allowedOrigins`         | JSON array of approved website origins      |

Run `setupRsvp_()` in the owner's project to create the history workbook and one retry trigger. The deployed app runs as its shared-account owner and permits anonymous guests. Project authorization and the response workbook stay in that account. Local CLI credentials and deployment details belong under `.local/`, outside Git.

`RSVP history` retains successful saves with UTC timestamps. A private `Current RSVPs` sheet can display the newest response for each household using a formula over that history. Access to the workbook is restricted to the owner and explicitly invited organizers.

## Details collection and compatibility

Replies may specify `stage: "details"` for guest details and preliminary availability or `stage: "rsvp"` for formal RSVPs. An omitted stage preserves an existing details-stage reply, so cached older forms cannot turn preliminary availability into formal RSVPs. For a new reply or a saved legacy RSVP, omission retains the legacy RSVP contract. An explicit `stage: "rsvp"` switches a details reply to the formal contract. Details collection accepts `attending`, `declining`, and `unsure`; formal replies accept only `attending` and `declining`. Every guest may also save an optional `hotelNeeded` value of `yes`, `no`, or `unsure`.

Details-mode saves retain dietary notes and meal preferences when availability changes, including a preliminary no. When hidden dietary fields are omitted, a uniquely matched saved guest supplies their previous values. A cached older client that omits `hotelNeeded` also retains it for a uniquely matched name. Matching uses trimmed, case-insensitive names rather than row positions; renamed or duplicate names require explicit values to avoid transferring a preference to another person. Formal RSVP saves retain the existing requirement to clear dietary fields for declined guests.

The current form asks a Yes/No hotel question for both likely-attending and unsure guests. Existing `hotelNeeded: "unsure"` answers remain valid and are preserved without conversion when omitted by a newer form.

New forms submit `schemaVersion: 2`. Unless every guest declines, details-stage saves using this version require a valid household email, a complete phone number, and `contact.address` containing `country`, `street`, `city`, `region`, and `postalCode`. Country-specific rules determine whether city, region, or postal code is required; countries without postal codes are supported. National and international phone formats are accepted, including an optional extension. When every guest declines, contact fields are optional, but any nonempty supplied fields still validate. Formal RSVP contact fields remain optional, including for version 2.

Existing clients that omit `schemaVersion` retain optional contact when editing legacy records, including details-stage responses. This allows the backend to roll out before the frontend and keeps cached older tabs working. After a response saves version 2, omitted versions inherit that saved version and cannot bypass its required fields. Explicit version values other than 2 are rejected.

`src/address.ts` is the shared address validator and formatter, using the country metadata in `src/address-rules.json`. Both backends derive `mailingAddress` from the validated structured fields instead of trusting submitted formatted text. An older client that omits structured fields retains the saved address. Historical replies are read unchanged, including incomplete details responses; a version-2 details-stage save must complete the required fields unless every guest declines.

Run `bun scripts/generate-address-rules.mjs` after changes to the shared module or metadata. It generates the standalone `AddressRules.gs` file used by Apps Script; `bun scripts/generate-address-rules.mjs --check` verifies that the artifact is current. Deploy `AddressRules.gs` together with `Code.gs`, `Bridge.html`, and `appsscript.json`.

The original 16 history columns and their positions are unchanged. Columns 17–20 append `Reply stage`, `Unsure guests`, `Hotel preferences`, and `Early availability`. Existing 13-, 16-, or 19-column history headers are extended during the next read or save, under the existing script lock, without rewriting historical rows or changing Script Properties. Unexpected headers stop the operation for inspection. Existing history snapshots without a stage remain formal RSVPs.

Details submissions leave the original `Attending guests` and `Declining guests` columns blank so an existing RSVP view cannot present preliminary availability as a formal response. `Early availability` lists every guest and their preliminary answer in readable form; `Complete reply (JSON)` retains the full record. Hotel reporting includes guests currently expecting to attend or unsure about attending; guests who decline are excluded while their hidden preferences remain in the complete snapshot for later edits.

Normal reads and saves also extend the original `Current RSVPs` view to include the new columns when it still uses the exact installed `SORTN` formula over history columns A–M or A–P, matching standard headers, and empty destination cells. This changes only the formula in A2 and appends missing headers. Custom formulas, custom headings, occupied destination cells (including formulas displaying blank), and sheets with insufficient columns are left untouched. No body values are directly written or cleared. A customized view can be expanded separately by its owner.

## Notifications

The technical organizer email is sent for every saved response, including edits, with a link to the private revision row. The separate guest-summary email lists names, attendance choices and dietary notes. It is sent only on the first reply or when the household adds a new guest. Ordinary edits and spelling corrections do not resend the guest summary. Details-mode emails say “guest details” and “early availability,” explicitly identify the response as preliminary, and omit hidden dietary information. Hotel preferences are included for guests currently expecting to attend or unsure about attending. Formal RSVP wording and recipient routing remain unchanged. Each notification has its own Pending/Sent status so the 15-minute retry trigger can retry a failed message independently. At-least-once delivery means a crash after mail acceptance but before marking Sent can result in a duplicate email.

The website embeds the public service with a `credentialless` iframe. Supporting browsers load it without the guest's Google sign-in cookies, avoiding Apps Script's unsupported multi-account redirects. The household edit key still stays in the wedding site's own browser storage. Browsers without this iframe feature use their normal embedded-service behavior; verify both signed-in Chrome and Safari when changing the connection.

MailApp's free personal-account quota is measured in recipient deliveries. With one primary organizer, one organizer CC, and one summary recipient, a first reply consumes three deliveries. Later edits use two deliveries unless a new guest was added. The response save remains durable when notification capacity is exhausted. [Google quotas](https://developers.google.com/apps-script/guides/services/quotas)

## Public frontend configuration

Set the GitHub repository variable `RSVP_URL` to the deployed `/exec` URL. `bun run build:pages` passes it to the native frontend bridge. Keep Script Properties, organizer-only Sheet IDs, credentials and browser edit tokens outside public files. Tests use mocked Google services and do not send mail.

Deploy the backward-compatible backend before the details-mode frontend. Update the existing shared-account deployment so the `/exec` URL stays stable. Copy the canonical source files into the existing private deployment directory, push them, create a version, then update that deployment to the new version. The private `deploy.mjs` helper copies source and pushes only; it does not update the live deployed version. Do not run its `--bootstrap` mode or the historical `configure.mjs` for this upgrade. Neither workbook creation nor recipient reconfiguration is needed.
