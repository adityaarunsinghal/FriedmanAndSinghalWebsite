const historyName_ = "RSVP history";
const historyHeaders_ = [
  "Saved at (UTC)",
  "Household key",
  "Revision",
  "Request ID",
  "Attending guests",
  "Declining guests",
  "Dietary notes",
  "Household email",
  "Household phone",
  "Mailing address",
  "Complete reply (JSON)",
  "Organizer notification",
  "Notification accepted at (UTC)",
  "Guest summary notification",
  "Guest summary sent at (UTC)",
  "New guests (JSON)",
];
const snapshotColumn_ = 11;
const notificationColumn_ = 12;
const publicOrigins_ = [
  "https://friedmanandsinghal.com",
  "https://www.friedmanandsinghal.com",
];
const requestIdPattern_ =
  /^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;
const emailPattern_ =
  /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/i;

function doGet(event) {
  const parameters = event?.parameter || {};
  const configured =
    PropertiesService.getScriptProperties().getProperty("allowedOrigins");
  const origins = configured ? JSON.parse(configured) : publicOrigins_;
  const origin = parameters.origin;
  const loopback =
    /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?$/;
  if (
    typeof origin !== "string" ||
    (!origins.includes(origin) && !loopback.test(origin)) ||
    !requestIdPattern_.test(parameters.channel || "")
  ) {
    return HtmlService.createHtmlOutput(
      "Open the RSVP card on the wedding website.",
    );
  }
  const template = HtmlService.createTemplateFromFile("Bridge");
  template.origin = origin;
  template.channel = parameters.channel;
  return template
    .evaluate()
    .setTitle("Wedding RSVP connection")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Run in the owner's Apps Script editor before deploying. A trailing underscore
// makes this and all other administrative helpers private to google.script.run.
function setupRsvp_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    const recipient =
      props.getProperty("notificationEmail") ||
      Session.getEffectiveUser().getEmail();
    if (!emailPattern_.test(recipient))
      throw new Error("Set a valid notificationEmail script property.");
    const existing = props.getProperty("spreadsheetId");
    const book = existing
      ? SpreadsheetApp.openById(existing)
      : SpreadsheetApp.create("Friedman & Singhal — Private wedding RSVPs");
    if (!existing) props.setProperty("spreadsheetId", book.getId());
    let sheet = book.getSheetByName(historyName_);
    if (!sheet) {
      const first = book.getSheets()[0];
      sheet =
        book.getSheets().length === 1 && first.getLastRow() === 0
          ? first.setName(historyName_)
          : book.insertSheet(historyName_);
    }
    if (sheet.getLastRow() === 0) {
      sheet
        .getRange(1, 1, 1, historyHeaders_.length)
        .setValues([historyHeaders_]);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, historyHeaders_.length).setFontWeight("bold");
    } else {
      const existingHeaders = sheet
        .getRange(1, 1, 1, historyHeaders_.length)
        .getValues()[0];
      if (JSON.stringify(existingHeaders) !== JSON.stringify(historyHeaders_)) {
        if (
          JSON.stringify(existingHeaders.slice(0, 13)) !==
            JSON.stringify(historyHeaders_.slice(0, 13)) ||
          existingHeaders.slice(13).some(Boolean)
        ) {
          throw new Error(
            "Check the RSVP history column headings before continuing.",
          );
        }
        sheet
          .getRange(1, 1, 1, historyHeaders_.length)
          .setValues([historyHeaders_]);
      }
    }
    props.setProperty("notificationEmail", recipient);
    if (!props.getProperty("allowedOrigins"))
      props.setProperty("allowedOrigins", JSON.stringify(publicOrigins_));
    if (
      !ScriptApp.getProjectTriggers().some(
        (trigger) => trigger.getHandlerFunction() === "retryNotifications_",
      )
    ) {
      ScriptApp.newTrigger("retryNotifications_")
        .timeBased()
        .everyMinutes(15)
        .create();
    }
    SpreadsheetApp.flush();
    return book.getUrl();
  } finally {
    lock.releaseLock();
  }
}

function privateHistory_() {
  const id =
    PropertiesService.getScriptProperties().getProperty("spreadsheetId");
  if (!id) throw new Error("Finish organizer setup.");
  const sheet = SpreadsheetApp.openById(id).getSheetByName(historyName_);
  if (!sheet || sheet.getLastRow() === 0)
    throw new Error("Finish organizer setup.");
  return sheet;
}

function invalid_(status, message) {
  const error = new Error(message);
  error.rsvpStatus = status;
  throw error;
}

function editKey_(token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
    invalid_(401, "Reopen the RSVP card to start an edit session.");
  }
  return Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    token,
    Utilities.Charset.UTF_8,
  )
    .map((byte) => ((byte + 256) % 256).toString(16).padStart(2, "0"))
    .join("");
}

function etag_(key, revision) {
  return `"${key.slice(0, 24)}-${revision}"`;
}

function latest_(sheet, key) {
  const count = sheet.getLastRow() - 1;
  if (count > 0) {
    const records = sheet.getRange(2, 2, count, 3).getValues();
    let latestIndex = -1;
    for (let i = 0; i < records.length; i++) {
      if (
        records[i][0] === `h-${key}` &&
        (latestIndex === -1 || records[i][1] > records[latestIndex][1])
      ) {
        latestIndex = i;
      }
    }
    if (latestIndex >= 0) {
      const row = latestIndex + 2;
      return {
        revision: Number(records[latestIndex][1]),
        requestId: String(records[latestIndex][2]).slice(2),
        reply: JSON.parse(sheet.getRange(row, snapshotColumn_).getValue()),
      };
    }
  }
  return { revision: 0, requestId: null, reply: null };
}

function validatedContact_(value, saved) {
  const previous = saved || { email: "", phone: "", mailingAddress: "" };
  if (value === undefined) return previous;
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid_(400, "Check your household contact details.");
  function text(name, limit) {
    const result = Object.hasOwn(value, name) ? value[name] : previous[name];
    if (typeof result !== "string" || result.length > limit)
      invalid_(400, "Check your household contact details.");
    return result.trim();
  }
  const email = text("email", 254);
  if (email && !emailPattern_.test(email))
    invalid_(400, "Check your household email address.");
  const phone = text("phone", 60);
  if (phone && (!/\d/.test(phone) || /[\r\n]/.test(phone)))
    invalid_(400, "Check your household phone number.");
  return { email, phone, mailingAddress: text("mailingAddress", 500) };
}

function validatedReply_(reply, savedContact) {
  if (
    !reply ||
    !Array.isArray(reply.guests) ||
    reply.guests.length < 1 ||
    reply.guests.length > 12
  ) {
    invalid_(400, "Include between 1 and 12 guests.");
  }
  const contact = validatedContact_(reply.contact, savedContact);
  const guests = reply.guests.map((guest, i) => {
    const label = `Guest ${i + 1}`;
    const name =
      guest && typeof guest.name === "string" ? guest.name.trim() : "";
    if (!name || name.length > 100)
      invalid_(400, `${label} needs a name of 1 to 100 characters.`);
    const { attendance, dietaryNotes } = guest;
    const meal = guest.meal === undefined ? "no-preference" : guest.meal;
    if (attendance !== "attending" && attendance !== "declining")
      invalid_(400, `Choose attendance for ${label}.`);
    if (
      !["no-preference", "vegetarian", "vegan"].includes(meal) ||
      typeof dietaryNotes !== "string" ||
      dietaryNotes.length > 500
    )
      invalid_(400, `Check the dietary details for ${label}.`);
    if (
      attendance === "declining" &&
      (meal !== "no-preference" || dietaryNotes !== "")
    ) {
      invalid_(400, `Clear the dietary details for ${label}.`);
    }
    return { name, attendance, meal, dietaryNotes };
  });
  return { contact, guests };
}

function literalCell_(value) {
  // The leading apostrophe keeps a phone number, address or formula-looking
  // guest name literal in Sheets. The snapshot preserves the original text.
  return value ? `'${value}` : "";
}

function appendRevision_(
  sheet,
  key,
  revision,
  requestId,
  reply,
  previousReply,
) {
  const { contact, guests } = reply;
  const names = (attendance) =>
    guests
      .filter((g) => g.attendance === attendance)
      .map((g) => g.name)
      .join("\n");
  const notes = guests
    .filter((g) => g.dietaryNotes || g.meal !== "no-preference")
    .map((g) => {
      const details = [
        g.meal === "no-preference" ? "" : g.meal,
        g.dietaryNotes,
      ].filter(Boolean);
      return `${g.name} — ${details.join(", ")}`;
    })
    .join("\n");
  const knownNames = new Set(
    (previousReply?.guests || []).map((guest) =>
      guest.name.trim().toLocaleLowerCase(),
    ),
  );
  const addedCount = previousReply
    ? Math.max(0, reply.guests.length - previousReply.guests.length)
    : reply.guests.length;
  // A corrected spelling or reordered existing household is still an edit.
  const newGuests = addedCount
    ? reply.guests
        .filter(
          (guest) => !knownNames.has(guest.name.trim().toLocaleLowerCase()),
        )
        .slice(-addedCount)
    : [];
  const values = [
    new Date().toISOString(),
    `h-${key}`,
    revision,
    `r-${requestId}`,
    literalCell_(names("attending")),
    literalCell_(names("declining")),
    literalCell_(notes),
    literalCell_(contact.email),
    literalCell_(contact.phone),
    literalCell_(contact.mailingAddress),
    JSON.stringify(reply),
    "Pending",
    "",
    newGuests.length ? "Pending" : "Not needed",
    "",
    JSON.stringify(newGuests),
  ];
  const row = sheet.getLastRow() + 1;
  sheet.appendRow(values);
  SpreadsheetApp.flush();
  return row;
}

function sendNotification_(sheet, row, revision) {
  const properties = PropertiesService.getScriptProperties();
  const to = properties.getProperty("notificationEmail");
  const cc = (properties.getProperty("notificationCc") || "")
    .split(",")
    .map((address) => address.trim())
    .filter(Boolean);
  if (
    !to ||
    !emailPattern_.test(to) ||
    cc.some((address) => !emailPattern_.test(address))
  )
    return false;
  const recipientCount = new Set(
    [to, ...cc].map((address) => address.toLowerCase()),
  ).size;
  if (MailApp.getRemainingDailyQuota() < recipientCount) return false;
  const kind = revision === 1 ? "New wedding RSVP" : "Updated wedding RSVP";
  const link =
    sheet.getParent().getUrl() +
    "#gid=" +
    sheet.getSheetId() +
    "&range=A" +
    row;
  MailApp.sendEmail({
    to,
    cc: cc.join(","),
    subject: kind,
    body:
      kind +
      " saved (revision " +
      revision +
      ").\n\nOpen the private RSVP history:\n" +
      link,
  });
  sheet
    .getRange(row, notificationColumn_, 1, 2)
    .setValues([["Sent", new Date().toISOString()]]);
  SpreadsheetApp.flush();
  return true;
}

function escapedHtml_(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}

function sendGuestSummary_(sheet, row) {
  const recipient = PropertiesService.getScriptProperties().getProperty(
    "guestNotificationEmail",
  );
  if (
    !recipient ||
    !emailPattern_.test(recipient) ||
    MailApp.getRemainingDailyQuota() < 1
  )
    return false;
  const guests = JSON.parse(sheet.getRange(row, 16).getValue() || "[]");
  if (!guests.length) return true;
  const choices = (guest) =>
    guest.attendance === "attending"
      ? "Joyfully attending"
      : "Unable to attend";
  const text = guests
    .map(
      (guest) =>
        guest.name +
        " · " +
        choices(guest) +
        (guest.dietaryNotes ? `\nDietary notes: ${guest.dietaryNotes}` : ""),
    )
    .join("\n\n");
  const cards = guests
    .map(
      (guest) =>
        '<tr><td style="padding:18px 0;border-bottom:1px solid #e0d7c5"><strong style="font:24px Georgia,serif;color:#542735">' +
        escapedHtml_(guest.name) +
        '</strong><br><span style="line-height:1.8;color:#626a46">' +
        choices(guest) +
        "</span>" +
        (guest.dietaryNotes
          ? '<br><span style="color:#5d544a">Dietary notes: ' +
            escapedHtml_(guest.dietaryNotes) +
            "</span>"
          : "") +
        "</td></tr>",
    )
    .join("");
  MailApp.sendEmail({
    to: recipient,
    name: "Friedman & Singhal",
    subject: "A new wedding RSVP",
    body:
      "A little wedding update\n\n" +
      text +
      "\n\nWith love,\nFriedman & Singhal",
    htmlBody:
      '<!doctype html><html><body style="margin:0;background:#faf7ee;padding:28px 16px;font:16px Arial,sans-serif"><main style="max-width:520px;margin:auto;background:#fffaf1;border:1px solid #d9d0bd;padding:28px"><p style="color:#626a46;font-size:12px;letter-spacing:2px">FRIEDMAN &amp; SINGHAL</p><h1 style="font:32px Georgia,serif;color:#542735">A little wedding update</h1><p style="color:#5d544a">Someone has replied to our invitation.</p><table role="presentation" style="width:100%;border-collapse:collapse">' +
      cards +
      '</table><p style="color:#626a46;margin-top:24px">With love,<br>Friedman &amp; Singhal</p></main></body></html>',
  });
  sheet.getRange(row, 14, 1, 2).setValues([["Sent", new Date().toISOString()]]);
  SpreadsheetApp.flush();
  return true;
}

function deliverNotifications_(sheet, row, revision) {
  if (sheet.getRange(row, notificationColumn_).getValue() === "Pending") {
    try {
      sendNotification_(sheet, row, revision);
    } catch (_) {
      /* Retried independently. */
    }
  }
  if (sheet.getRange(row, 14).getValue() === "Pending") {
    try {
      sendGuestSummary_(sheet, row);
    } catch (_) {
      /* Retried independently. */
    }
  }
}

function retryNotifications_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(4000)) return;
  try {
    const sheet = privateHistory_();
    const count = sheet.getLastRow() - 1;
    if (count === 0) return;
    const states = sheet.getRange(2, notificationColumn_, count, 3).getValues();
    let attempted = 0;
    for (let i = 0; i < states.length && attempted < 10; i++) {
      if (states[i][0] !== "Pending" && states[i][2] !== "Pending") continue;
      deliverNotifications_(sheet, i + 2, sheet.getRange(i + 2, 3).getValue());
      attempted++;
      if (MailApp.getRemainingDailyQuota() < 1) break;
    }
  } finally {
    lock.releaseLock();
  }
}

function handleReply_(input, saving) {
  const lock = LockService.getScriptLock();
  try {
    const key = editKey_(input?.token);
    if (
      saving &&
      (typeof input.requestId !== "string" ||
        !requestIdPattern_.test(input.requestId))
    ) {
      invalid_(400, "Reopen your reply and try saving again.");
    }
    lock.waitLock(20000);
    const sheet = privateHistory_();
    const current = latest_(sheet, key);
    const etag = etag_(key, current.revision);
    if (!saving) return { status: 200, reply: current.reply, etag };
    if (!input.etag) invalid_(428, "Load your current reply before saving.");
    if (input.etag !== etag) {
      // A browser may have missed the successful response. Only replay that
      // same write at the immediately following revision with identical data.
      if (
        current.requestId === input.requestId &&
        input.etag === etag_(key, current.revision - 1) &&
        JSON.stringify(validatedReply_(input.reply, current.reply.contact)) ===
          JSON.stringify(current.reply)
      ) {
        return { status: 200, reply: current.reply, etag };
      }
      invalid_(412, "Your saved reply changed. Load it before saving again.");
    }
    const reply = validatedReply_(input.reply, current.reply?.contact);
    const revision = current.revision + 1;
    const row = appendRevision_(
      sheet,
      key,
      revision,
      input.requestId,
      reply,
      current.reply,
    );
    deliverNotifications_(sheet, row, revision);
    return { status: 200, reply, etag: etag_(key, revision) };
  } catch (error) {
    return error.rsvpStatus
      ? { status: error.rsvpStatus, error: error.message }
      : {
          status: 503,
          error: "The RSVP service is unavailable. Please try again.",
        };
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function readReply(input) {
  return handleReply_(input, false);
}

function saveReply(input) {
  return handleReply_(input, true);
}
