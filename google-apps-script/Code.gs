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
  "Reply stage",
  "Unsure guests",
  "Hotel preferences",
  "Early availability",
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
    } else ensureHistoryHeaders_(sheet);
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

function ensureHistoryHeaders_(sheet) {
  const existing = sheet
    .getRange(1, 1, 1, historyHeaders_.length)
    .getValues()[0];
  // Extend only recognized historical layouts. Never rewrite saved rows or
  // move the first 16 columns used by the organizer's existing views.
  const length = [20, 19, 16, 13].find(
    (count) =>
      JSON.stringify(existing.slice(0, count)) ===
        JSON.stringify(historyHeaders_.slice(0, count)) &&
      existing.slice(count).every((value) => !value),
  );
  if (length === undefined)
    throw new Error(
      "Check the RSVP history column headings before continuing.",
    );
  if (length < historyHeaders_.length) {
    sheet
      .getRange(1, length + 1, 1, historyHeaders_.length - length)
      .setValues([historyHeaders_.slice(length)]);
    SpreadsheetApp.flush();
  }
}

function upgradeCurrentView_(book) {
  const current = book.getSheetByName("Current RSVPs");
  if (!current || current.getMaxColumns() < historyHeaders_.length) return;
  const formulaFor = (lastColumn) =>
    `=IFERROR(SORTN(SORT(FILTER('RSVP history'!A2:${lastColumn},'RSVP history'!B2:B<>""),1,FALSE),9^9,2,2,TRUE),"")`;
  const anchor = current.getRange("A2");
  const formula = anchor.getFormula();
  const width =
    formula === formulaFor("M") ? 13 : formula === formulaFor("P") ? 16 : 0;
  // This is an adapter for the previously installed view, not a general
  // spreadsheet migration. Custom formulas and user headings stay untouched.
  if (!width) return;
  const headers = current
    .getRange(1, 1, 1, historyHeaders_.length)
    .getValues()[0];
  const length = [20, 16, 13].find(
    (count) =>
      JSON.stringify(headers.slice(0, count)) ===
        JSON.stringify(historyHeaders_.slice(0, count)) &&
      headers.slice(count).every((value) => !value),
  );
  if (length === undefined) return;
  if (
    (length < historyHeaders_.length &&
      !current
        .getRange(1, length + 1, 1, historyHeaders_.length - length)
        .isBlank()) ||
    !current
      .getRange(
        2,
        width + 1,
        Math.max(1, current.getLastRow() - 1),
        historyHeaders_.length - width,
      )
      .isBlank()
  )
    return;
  if (length < historyHeaders_.length) {
    current
      .getRange(1, length + 1, 1, historyHeaders_.length - length)
      .setValues([historyHeaders_.slice(length)]);
  }
  // The only body cell changed is the original array-formula anchor.
  anchor.setFormula(formulaFor("T"));
  SpreadsheetApp.flush();
}

function privateHistory_() {
  const id =
    PropertiesService.getScriptProperties().getProperty("spreadsheetId");
  if (!id) throw new Error("Finish organizer setup.");
  const book = SpreadsheetApp.openById(id);
  const sheet = book.getSheetByName(historyName_);
  if (!sheet || sheet.getLastRow() === 0)
    throw new Error("Finish organizer setup.");
  ensureHistoryHeaders_(sheet);
  upgradeCurrentView_(book);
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

function validatedContact_(value, saved, required = false, strict = required) {
  const previous = saved || { email: "", phone: "", mailingAddress: "" };
  if (value === undefined && !required) return previous;
  if (value === undefined) value = {};
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid_(400, "Check your household contact details.");
  function text(name, limit) {
    const result = Object.hasOwn(value, name) ? value[name] : previous[name];
    if (typeof result !== "string" || result.length > limit)
      invalid_(400, "Check your household contact details.");
    return result.trim();
  }
  const email = text("email", 254);
  if ((required && !email) || (email && !emailPattern_.test(email)))
    invalid_(400, "Check your household email address.");
  const phone = text("phone", 60);
  if (phone && (!/\d/.test(phone) || /[\r\n]/.test(phone)))
    invalid_(400, "Check your household phone number.");
  if (required || (strict && phone)) {
    const mainDigits = phone
      .split(/ *(?:ext\.?|x|#) */i)[0]
      .replace(/^00/, "")
      .replace(/\D/g, "");
    if (
      !/^\+?[0-9() .-]+(?: *(?:ext\.?|x|#) *[0-9]{1,6})?$/i.test(phone) ||
      mainDigits.length < 3 ||
      mainDigits.length > 15
    )
      invalid_(400, "Enter a complete household phone number.");
  }
  let mailingAddress = text("mailingAddress", 500);
  const candidate =
    value.address === undefined ? previous.address : value.address;
  let address;
  const blankAddress =
    !required &&
    strict &&
    candidate &&
    typeof candidate === "object" &&
    !Array.isArray(candidate) &&
    (candidate.country === undefined ||
      typeof candidate.country === "string") &&
    ["street", "city", "region", "postalCode"].every(
      (key) =>
        candidate[key] === undefined ||
        (typeof candidate[key] === "string" && !candidate[key].trim()),
    );
  if ((required || candidate !== undefined) && !blankAddress) {
    try {
      address = normalizeAddress_(candidate);
      mailingAddress = formatAddress_(address);
    } catch (error) {
      invalid_(400, error.message);
    }
  }
  return { email, phone, mailingAddress, ...(address ? { address } : {}) };
}

function validatedReply_(reply, savedReply) {
  if (
    !reply ||
    !Array.isArray(reply.guests) ||
    reply.guests.length < 1 ||
    reply.guests.length > 12
  ) {
    invalid_(400, "Include between 1 and 12 guests.");
  }
  const stage =
    reply.stage === undefined && savedReply?.stage === "details"
      ? "details"
      : reply.stage;
  if (stage !== undefined && stage !== "details" && stage !== "rsvp")
    invalid_(400, "Choose a valid reply stage.");
  const schemaVersion =
    reply.schemaVersion === undefined
      ? savedReply?.schemaVersion
      : reply.schemaVersion;
  if (schemaVersion !== undefined && schemaVersion !== 2)
    invalid_(400, "Choose a valid reply schema version.");
  const details = stage === "details";
  const contact = validatedContact_(
    reply.contact,
    savedReply?.contact,
    details &&
      schemaVersion === 2 &&
      !reply.guests.every((guest) => guest?.attendance === "declining"),
    details && schemaVersion === 2,
  );
  const nameKey = (guest) =>
    typeof guest?.name === "string"
      ? guest.name.trim().toLocaleLowerCase()
      : undefined;
  const previousGuest = (name) => {
    const matches = (savedReply?.guests || []).filter(
      (guest) => nameKey(guest) === name,
    );
    return matches.length === 1 &&
      reply.guests.filter((guest) => nameKey(guest) === name).length === 1
      ? matches[0]
      : undefined;
  };
  const guests = reply.guests.map((guest, i) => {
    const label = `Guest ${i + 1}`;
    const name =
      guest && typeof guest.name === "string" ? guest.name.trim() : "";
    if (!name || name.length > 100)
      invalid_(400, `${label} needs a name of 1 to 100 characters.`);
    const saved = previousGuest(name.toLocaleLowerCase());
    const { attendance } = guest;
    const meal =
      guest.meal === undefined
        ? details
          ? (saved?.meal ?? "no-preference")
          : "no-preference"
        : guest.meal;
    const dietaryNotes =
      guest.dietaryNotes === undefined && details
        ? (saved?.dietaryNotes ?? "")
        : guest.dietaryNotes;
    const hotelNeeded =
      guest.hotelNeeded === undefined ? saved?.hotelNeeded : guest.hotelNeeded;
    if (
      attendance !== "attending" &&
      attendance !== "declining" &&
      !(details && attendance === "unsure")
    )
      invalid_(400, `Choose attendance for ${label}.`);
    if (
      hotelNeeded !== undefined &&
      !["yes", "no", "unsure"].includes(hotelNeeded)
    )
      invalid_(400, `Check the hotel preference for ${label}.`);
    if (
      !["no-preference", "vegetarian", "vegan"].includes(meal) ||
      typeof dietaryNotes !== "string" ||
      dietaryNotes.length > 500
    )
      invalid_(400, `Check the dietary details for ${label}.`);
    if (
      !details &&
      attendance === "declining" &&
      (meal !== "no-preference" || dietaryNotes !== "")
    ) {
      invalid_(400, `Clear the dietary details for ${label}.`);
    }
    return {
      name,
      attendance,
      meal,
      dietaryNotes,
      ...(hotelNeeded === undefined ? {} : { hotelNeeded }),
    };
  });
  return {
    ...(stage === undefined ? {} : { stage }),
    ...(schemaVersion === 2 ? { schemaVersion } : {}),
    contact,
    guests,
  };
}

function literalCell_(value) {
  // The leading apostrophe keeps a phone number, address or formula-looking
  // guest name literal in Sheets. The snapshot preserves the original text.
  return value ? `'${value}` : "";
}

function hotelPreferences_(guests) {
  const labels = { yes: "Yes", no: "No", unsure: "Not sure yet" };
  return guests
    .filter(
      (guest) =>
        ["attending", "unsure"].includes(guest.attendance) && guest.hotelNeeded,
    )
    .map((guest) => `${guest.name} — ${labels[guest.hotelNeeded]}`)
    .join("\n");
}

function availabilityLabel_(guest, details) {
  if (details) {
    return {
      attending: "Likely to attend",
      declining: "Not expecting to attend",
      unsure: "Not sure yet",
    }[guest.attendance];
  }
  return guest.attendance === "attending"
    ? "Joyfully attending"
    : "Unable to attend";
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
    reply.stage === "details" ? "" : literalCell_(names("attending")),
    reply.stage === "details" ? "" : literalCell_(names("declining")),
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
    reply.stage || "rsvp",
    literalCell_(names("unsure")),
    literalCell_(hotelPreferences_(guests)),
    reply.stage === "details"
      ? literalCell_(
          guests
            .map(
              (guest) => `${guest.name} — ${availabilityLabel_(guest, true)}`,
            )
            .join("\n"),
        )
      : "",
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
  const reply = JSON.parse(sheet.getRange(row, snapshotColumn_).getValue());
  const details = reply.stage === "details";
  const kind =
    (revision === 1 ? "New " : "Updated ") +
    (details ? "wedding guest details" : "wedding RSVP");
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
      ").\n\n" +
      (details
        ? "Early availability (not a formal RSVP):\n" +
          reply.guests
            .map(
              (guest) => `${guest.name} — ${availabilityLabel_(guest, true)}`,
            )
            .join("\n") +
          "\n\n"
        : "") +
      (hotelPreferences_(reply.guests)
        ? `Hotel preference:\n${hotelPreferences_(reply.guests)}\n\n`
        : "") +
      "Open the private response history:\n" +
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
  const reply = JSON.parse(sheet.getRange(row, snapshotColumn_).getValue());
  const details = reply.stage === "details";
  const choices = (guest) => availabilityLabel_(guest, details);
  const extraLines = (guest) =>
    [
      ["attending", "unsure"].includes(guest.attendance) && guest.hotelNeeded
        ? `Hotel preference: ${{ yes: "Yes", no: "No", unsure: "Not sure yet" }[guest.hotelNeeded]}`
        : "",
      !details && guest.dietaryNotes
        ? `Dietary notes: ${guest.dietaryNotes}`
        : "",
    ].filter(Boolean);
  const text = guests
    .map(
      (guest) =>
        guest.name +
        " · " +
        choices(guest) +
        extraLines(guest)
          .map((line) => `\n${line}`)
          .join(""),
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
        extraLines(guest)
          .map(
            (line) =>
              '<br><span style="color:#5d544a">' +
              escapedHtml_(line) +
              "</span>",
          )
          .join("") +
        "</td></tr>",
    )
    .join("");
  MailApp.sendEmail({
    to: recipient,
    name: "Friedman & Singhal",
    subject: details ? "New wedding guest details" : "A new wedding RSVP",
    body:
      "A little wedding update\n\n" +
      (details ? "Early availability (not a formal RSVP).\n\n" : "") +
      text +
      "\n\nWith love,\nFriedman & Singhal",
    htmlBody:
      '<!doctype html><html><body style="margin:0;background:#faf7ee;padding:28px 16px;font:16px Arial,sans-serif"><main style="max-width:520px;margin:auto;background:#fffaf1;border:1px solid #d9d0bd;padding:28px"><p style="color:#626a46;font-size:12px;letter-spacing:2px">FRIEDMAN &amp; SINGHAL</p><h1 style="font:32px Georgia,serif;color:#542735">A little wedding update</h1><p style="color:#5d544a">' +
      (details
        ? "Someone shared their guest details and early availability. This is not a formal RSVP."
        : "Someone has replied to our invitation.") +
      '</p><table role="presentation" style="width:100%;border-collapse:collapse">' +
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
        JSON.stringify(validatedReply_(input.reply, current.reply)) ===
          JSON.stringify(current.reply)
      ) {
        return { status: 200, reply: current.reply, etag };
      }
      invalid_(412, "Your saved reply changed. Load it before saving again.");
    }
    const reply = validatedReply_(input.reply, current.reply);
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
