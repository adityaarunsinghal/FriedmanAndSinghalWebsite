import { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { formatAddress_, normalizeAddress_ } from "../src/address.ts";

const cookieName = "fas_rsvp_edit";
const maxBodyBytes = 64 * 1024;
const localHosts = new Set(["127.0.0.1", "::1", "localhost"]);
const allowedMeals = new Set(["no-preference", "vegetarian", "vegan"]);
const emptyContact = { email: "", phone: "", mailingAddress: "" };
// Match the HTML email input, including local domains, without assuming a country.
const emailPattern =
  /^[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?(?:\.[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?)*$/i;
const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const privatePaths =
  /(?:^|\/)(?:\.local|\.git|\.env(?:\.[^/]*)?|\.npmrc|\.yarnrc\.yml|\.DS_Store)(?:\/|$)|\.(?:sqlite(?:-wal|-shm|-journal)?|crt|pem|key|p12|pfx|cer|der)$/i;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, value, etag) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (etag) res.setHeader("ETag", etag);
  res.writeHead(status).end(JSON.stringify(value));
}

function validateLocalRequest(req) {
  const { host, origin } = req.headers;
  const fetchSite = req.headers["sec-fetch-site"];
  const protocol = req.socket.encrypted ? "https" : "http";
  if (
    !loopbackAddresses.has(req.socket.remoteAddress) ||
    !host ||
    !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host) ||
    (origin !== undefined && origin !== `${protocol}://${host}`) ||
    (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") ||
    req.headers.forwarded !== undefined ||
    req.headers["x-forwarded-for"] !== undefined ||
    req.headers["x-forwarded-host"] !== undefined
  ) {
    throw new RequestError(403, "Open the RSVP page on this local server.");
  }
}

function getEditKey(req, res) {
  const cookie = req.headers.cookie
    ?.split(/;\s*/)
    .find((part) => part.startsWith(`${cookieName}=`));
  let token = cookie?.slice(cookieName.length + 1);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    if (req.method !== "GET") {
      throw new RequestError(
        401,
        "Reopen the RSVP page to start an edit session.",
      );
    }
    token = randomBytes(32).toString("hex");
    res.setHeader(
      "Set-Cookie",
      `${cookieName}=${token}; Path=/api/rsvp; Max-Age=31536000; HttpOnly; SameSite=Strict`,
    );
  }
  // Only the browser holds the bearer token used to retrieve this reply.
  return createHash("sha256").update(token).digest("hex");
}

function openStore(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = join(directory, "rsvp.sqlite");
  closeSync(openSync(filename, "a", 0o600));
  const db = new Database(filename, { strict: true });
  try {
    db.exec("PRAGMA busy_timeout = 3000");
    // Serialize installation across dev/preview, including the legacy backfill.
    db.transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS replies (
          edit_key TEXT PRIMARY KEY,
          revision INTEGER NOT NULL,
          reply TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS reply_history (
          edit_key TEXT NOT NULL,
          revision INTEGER NOT NULL,
          saved_at_utc TEXT,
          imported INTEGER NOT NULL CHECK (
            (imported = 1 AND saved_at_utc IS NULL) OR
            (imported = 0 AND saved_at_utc IS NOT NULL)
          ),
          reply TEXT NOT NULL,
          PRIMARY KEY (edit_key, revision)
        ) STRICT;

        INSERT INTO reply_history (edit_key, revision, saved_at_utc, imported, reply)
        SELECT r.edit_key, r.revision, NULL, 1, r.reply FROM replies AS r
        WHERE NOT EXISTS (
          SELECT 1 FROM reply_history AS h
          WHERE h.edit_key = r.edit_key AND h.revision = r.revision
        );

        CREATE TRIGGER IF NOT EXISTS save_initial_reply
        AFTER INSERT ON replies BEGIN
          INSERT INTO reply_history (edit_key, revision, saved_at_utc, imported, reply)
          VALUES (NEW.edit_key, NEW.revision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 0, NEW.reply);
        END;
        CREATE TRIGGER IF NOT EXISTS save_edited_reply
        AFTER UPDATE ON replies BEGIN
          INSERT INTO reply_history (edit_key, revision, saved_at_utc, imported, reply)
          VALUES (NEW.edit_key, NEW.revision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 0, NEW.reply);
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_reply_history_update
        BEFORE UPDATE ON reply_history BEGIN
          SELECT RAISE(ABORT, 'Reply history is append-only');
        END;
        CREATE TRIGGER IF NOT EXISTS prevent_reply_history_delete
        BEFORE DELETE ON reply_history BEGIN
          SELECT RAISE(ABORT, 'Reply history is append-only');
        END;
      `);
    }).immediate();
    return {
      db,
      read: db.prepare(
        "SELECT revision, reply FROM replies WHERE edit_key = ?",
      ),
      create: db.prepare(
        "INSERT INTO replies (edit_key, revision, reply) VALUES (?, 1, ?) ON CONFLICT(edit_key) DO NOTHING",
      ),
      update: db.prepare(
        "UPDATE replies SET reply = ?, revision = revision + 1 WHERE edit_key = ? AND revision = ?",
      ),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

async function readBody(req) {
  const mediaType = req.headers["content-type"]
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (mediaType !== "application/json") {
    throw new RequestError(415, "Send an application/json reply.");
  }
  const tooLarge = () =>
    new RequestError(413, "The reply exceeds the size limit.");
  if (Number(req.headers["content-length"]) > maxBodyBytes) {
    req.resume();
    throw tooLarge();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyBytes) {
      req.resume();
      throw tooLarge();
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)),
    );
  } catch {
    throw new RequestError(400, "The reply must contain valid JSON.");
  }
}

function validateContact(
  contact,
  saved = emptyContact,
  required = false,
  strict = required,
) {
  // An older form sends no contact fields. Only explicit empty strings clear them.
  if (contact === undefined && !required) return saved;
  if (contact === undefined) contact = {};
  if (!contact || typeof contact !== "object" || Array.isArray(contact)) {
    throw new RequestError(400, "Check your household contact details.");
  }
  function field(key, label, maxLength) {
    const value = Object.hasOwn(contact, key) ? contact[key] : saved[key];
    if (typeof value !== "string" || value.length > maxLength) {
      throw new RequestError(
        400,
        `Enter a ${label} of up to ${maxLength} characters.`,
      );
    }
    return value.trim();
  }
  const email = field("email", "valid email address", 254);
  if ((required && !email) || (email && !emailPattern.test(email))) {
    throw new RequestError(400, "Check your household email address.");
  }
  const phone = field("phone", "phone number", 60);
  if (phone && (!/\d/.test(phone) || /[\r\n]/.test(phone))) {
    throw new RequestError(400, "Check your household phone number.");
  }
  if (required || (strict && phone)) {
    const mainDigits = phone
      .split(/ *(?:ext\.?|x|#) */i)[0]
      .replace(/^00/, "")
      .replace(/\D/g, "");
    if (
      !/^\+?[0-9() .-]+(?: *(?:ext\.?|x|#) *[0-9]{1,6})?$/i.test(phone) ||
      mainDigits.length < 3 ||
      mainDigits.length > 15
    ) {
      throw new RequestError(400, "Enter a complete household phone number.");
    }
  }
  let mailingAddress = field("mailingAddress", "mailing address", 500);
  const candidate =
    contact.address === undefined ? saved.address : contact.address;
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
      throw new RequestError(400, error.message);
    }
  }
  return { email, phone, mailingAddress, ...(address ? { address } : {}) };
}

function validateReply(body, savedReply) {
  const guests = body?.reply?.guests;
  if (!Array.isArray(guests) || guests.length < 1 || guests.length > 12) {
    throw new RequestError(400, "Include between 1 and 12 guests.");
  }
  const stage =
    body.reply.stage === undefined && savedReply?.stage === "details"
      ? "details"
      : body.reply.stage;
  if (stage !== undefined && stage !== "details" && stage !== "rsvp") {
    throw new RequestError(400, "Choose a valid reply stage.");
  }
  const schemaVersion =
    body.reply.schemaVersion === undefined
      ? savedReply?.schemaVersion
      : body.reply.schemaVersion;
  if (schemaVersion !== undefined && schemaVersion !== 2) {
    throw new RequestError(400, "Choose a valid reply schema version.");
  }
  const details = stage === "details";
  const nameKey = (guest) =>
    typeof guest?.name === "string"
      ? guest.name.trim().toLocaleLowerCase()
      : undefined;
  const previousGuest = (name) => {
    const matches = (savedReply?.guests || []).filter(
      (guest) => nameKey(guest) === name,
    );
    return matches.length === 1 &&
      guests.filter((guest) => nameKey(guest) === name).length === 1
      ? matches[0]
      : undefined;
  };
  return {
    ...(stage === undefined ? {} : { stage }),
    ...(schemaVersion === 2 ? { schemaVersion } : {}),
    contact: validateContact(
      body.reply.contact,
      savedReply?.contact,
      details &&
        schemaVersion === 2 &&
        !guests.every((guest) => guest?.attendance === "declining"),
      details && schemaVersion === 2,
    ),
    guests: guests.map((guest, index) => {
      const label = `Guest ${index + 1}`;
      const name = typeof guest?.name === "string" ? guest.name.trim() : "";
      if (!name || name.length > 100) {
        throw new RequestError(
          400,
          `${label} needs a name of 1 to 100 characters.`,
        );
      }
      const saved = previousGuest(name.toLocaleLowerCase());
      const { attendance } = guest;
      const meal =
        guest.meal === undefined && details
          ? (saved?.meal ?? "no-preference")
          : guest.meal;
      const dietaryNotes =
        guest.dietaryNotes === undefined && details
          ? (saved?.dietaryNotes ?? "")
          : guest.dietaryNotes;
      const hotelNeeded =
        guest.hotelNeeded === undefined
          ? saved?.hotelNeeded
          : guest.hotelNeeded;
      if (
        attendance !== "attending" &&
        attendance !== "declining" &&
        !(details && attendance === "unsure")
      ) {
        throw new RequestError(400, `Choose attendance for ${label}.`);
      }
      if (
        hotelNeeded !== undefined &&
        !["yes", "no", "unsure"].includes(hotelNeeded)
      ) {
        throw new RequestError(400, `Check the hotel preference for ${label}.`);
      }
      if (
        (meal !== undefined && !allowedMeals.has(meal)) ||
        typeof dietaryNotes !== "string" ||
        dietaryNotes.length > 500
      ) {
        throw new RequestError(400, `Check the dietary details for ${label}.`);
      }
      if (
        !details &&
        attendance === "declining" &&
        ((meal !== undefined && meal !== "no-preference") ||
          dietaryNotes !== "")
      ) {
        throw new RequestError(400, `Clear the dietary details for ${label}.`);
      }
      // Cached versions of the form still read and submit this field.
      return {
        name,
        attendance,
        meal: meal ?? "no-preference",
        dietaryNotes,
        ...(hotelNeeded === undefined ? {} : { hotelNeeded }),
      };
    }),
  };
}

function tag(editKey, revision) {
  // Binding the initial ETag to the browser also detects a changed edit cookie.
  return `"${editKey.slice(0, 24)}-${revision}"`;
}

async function handleReply(req, res, getStore) {
  validateLocalRequest(req);
  if (req.method !== "GET" && req.method !== "PUT") {
    res.setHeader("Allow", "GET, PUT");
    throw new RequestError(405, "Use GET or PUT for a reply.");
  }
  const key = getEditKey(req, res);
  const store = getStore();
  if (req.method === "GET") {
    const row = store.read.get(key);
    const reply = row ? JSON.parse(row.reply) : null;
    if (reply) reply.contact ??= emptyContact;
    sendJson(res, 200, { reply }, tag(key, row?.revision ?? 0));
    return;
  }
  const expected = req.headers["if-match"];
  if (expected === undefined) {
    throw new RequestError(428, "Load your current reply before saving.");
  }
  const body = await readBody(req);
  const row = store.read.get(key);
  const revision = row?.revision ?? 0;
  const conflict = () =>
    new RequestError(
      412,
      "Your saved reply changed. Load it before saving again.",
    );
  if (expected !== tag(key, revision)) throw conflict();
  const reply = validateReply(body, row ? JSON.parse(row.reply) : undefined);
  const json = JSON.stringify(reply);
  // Compare again in the write itself: dev and preview can share a database.
  const result =
    revision === 0
      ? store.create.run(key, json)
      : store.update.run(json, key, revision);
  if (result.changes !== 1) throw conflict();
  sendJson(res, 200, { reply }, tag(key, revision + 1));
}

function attachCollector(server, host) {
  if (!localHosts.has(host)) {
    throw new Error(
      "Start the local RSVP server on 127.0.0.1, localhost, or ::1.",
    );
  }
  let directory = join(server.config.root, ".local", "rsvp");
  if (process.env.FAS_RSVP_STORE) {
    directory = process.env.FAS_RSVP_STORE;
    const fromRoot = relative(server.config.root, directory);
    if (
      !isAbsolute(directory) ||
      !(
        fromRoot.startsWith(`..${sep}`) ||
        fromRoot === ".." ||
        isAbsolute(fromRoot)
      )
    ) {
      throw new Error(
        "Set FAS_RSVP_STORE to a private absolute directory outside the project.",
      );
    }
  }
  let store;
  const getStore = () => (store ??= openStore(directory));
  server.httpServer?.once("close", () => store?.db.close());
  server.middlewares.use((req, res, next) => {
    let path;
    try {
      path = decodeURIComponent((req.url ?? "/").split("?", 1)[0]).replaceAll(
        "\\",
        "/",
      );
    } catch {
      sendJson(res, 400, { error: "Invalid request path." });
      return;
    }
    if (privatePaths.test(path)) {
      sendJson(res, 403, { error: "Private file." });
      return;
    }
    if (path !== "/api/rsvp") return next();
    handleReply(req, res, getStore).catch((error) => {
      const expected = error instanceof RequestError;
      sendJson(res, expected ? error.status : 503, {
        error: expected
          ? error.message
          : "The local RSVP store is unavailable. Try saving again.",
      });
    });
  });
}

export function localRsvp() {
  return {
    name: "local-rsvp",
    configureServer(server) {
      attachCollector(server, server.config.server.host);
    },
    configurePreviewServer(server) {
      attachCollector(server, server.config.preview.host);
    },
  };
}
