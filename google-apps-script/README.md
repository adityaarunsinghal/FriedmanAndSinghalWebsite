# Native RSVP service

This Apps Script web app is owned by the shared wedding Google account. The wedding website loads `Bridge.html` in an invisible frame, keeps all form controls on the invitation, and sends requests through Google's script runner.

The script stores each accepted response as a complete snapshot in a private Google Sheet. The current form uses a random browser edit token. Only its SHA-256 hash reaches the history sheet. Optimistic revision checks reject stale saves. Repeated delivery of the same successful request returns its saved revision.

## Account configuration

Keep these Script Properties in the shared account's project settings.

| Property            | Value                                       |
| ------------------- | ------------------------------------------- |
| `spreadsheetId`     | Private response workbook ID                |
| `notificationEmail` | Primary organizer address                   |
| `notificationCc`    | Comma-separated organizer addresses to copy |
| `allowedOrigins`    | JSON array of approved website origins      |

Run `setupRsvp_()` in the owner's project to create the history workbook and one retry trigger. The deployed app runs as its shared-account owner and permits anonymous guests. Project authorization and the response workbook stay in that account. Local CLI credentials and deployment details belong under `.local/`, outside Git.

`RSVP history` retains successful saves with UTC timestamps. A private `Current RSVPs` sheet can display the newest response for each household using a formula over that history. Access to the workbook is restricted to the owner and explicitly invited organizers.

## Notifications

The technical organizer email is sent for every saved response, including edits, with a link to the private revision row. The separate guest-summary email lists names, attendance choices and dietary notes. It is sent only on the first reply or when the household adds a new guest. Ordinary edits and spelling corrections do not resend the guest summary. Each notification has its own Pending/Sent status so the 15-minute retry trigger can retry a failed message independently. At-least-once delivery means a crash after mail acceptance but before marking Sent can result in a duplicate email.

The website embeds the public service with a `credentialless` iframe. Supporting browsers load it without the guest's Google sign-in cookies, avoiding Apps Script's unsupported multi-account redirects. The household edit key still stays in the wedding site's own browser storage. Browsers without this iframe feature use their normal embedded-service behavior; verify both signed-in Chrome and Safari when changing the connection.

MailApp's free personal-account quota is measured in recipient deliveries. With one primary organizer, one organizer CC, and one summary recipient, a first reply consumes three deliveries. Later edits use two deliveries unless a new guest was added. The response save remains durable when notification capacity is exhausted. [Google quotas](https://developers.google.com/apps-script/guides/services/quotas)

## Public frontend configuration

Set the GitHub repository variable `RSVP_URL` to the deployed `/exec` URL. `bun run build:pages` passes it to the native frontend bridge. Keep Script Properties, organizer-only Sheet IDs, credentials and browser edit tokens outside public files. Tests use mocked Google services and do not send mail.
