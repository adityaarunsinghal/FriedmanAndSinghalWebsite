import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, preview } from "vite";

const configFile = fileURLToPath(
  new URL("../vite.config.mjs", import.meta.url),
);
const reply = {
  contact: {
    email: "test@example.org",
    phone: "+1 (202) 555-0134 ext. 12",
    mailingAddress: "123 Test Lane, Apt 2\nAlbany, NY 12207",
  },
  guests: [
    {
      name: "Test guest",
      attendance: "attending",
      meal: "no-preference",
      dietaryNotes: "Test notes",
    },
    {
      name: "Second guest",
      attendance: "declining",
      meal: "no-preference",
      dietaryNotes: "",
    },
  ],
};
const detailsContact = {
  ...reply.contact,
  address: {
    country: "US",
    street: "123 Test Lane, Apt 2",
    city: "Albany",
    region: "NY",
    postalCode: "12207",
  },
};

function apiUrl(server) {
  const address = server.httpServer.address();
  assert.equal(address.address, "127.0.0.1");
  return `http://${address.address}:${address.port}/api/rsvp`;
}

async function load(url, cookie) {
  const response = await fetch(url, cookie ? { headers: { cookie } } : {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const etag = response.headers.get("etag");
  assert.ok(etag);
  const setCookie = response.headers.get("set-cookie");
  if (!cookie) {
    assert.match(setCookie, /; HttpOnly/);
    assert.match(setCookie, /; SameSite=Strict/);
  }
  return {
    cookie: cookie ?? setCookie.split(";", 1)[0],
    etag,
    reply: (await response.json()).reply,
  };
}

function save(url, session, newReply, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    Origin: new URL(url).origin,
    ...options.headers,
  };
  if (session.cookie) headers.Cookie = session.cookie;
  if (session.etag) headers["If-Match"] = session.etag;
  return fetch(url, {
    method: "PUT",
    headers,
    body: options.body ?? JSON.stringify({ reply: newReply }),
    duplex: "half",
  });
}

function readHistory(root, cookie) {
  const key = createHash("sha256").update(cookie.split("=")[1]).digest("hex");
  const db = new Database(join(root, ".local/rsvp/rsvp.sqlite"), {
    readonly: true,
  });
  try {
    const rows = db
      .prepare(`
      SELECT revision, saved_at_utc, imported, reply FROM reply_history
      WHERE edit_key = ? ORDER BY revision
    `)
      .all(key);
    return rows.map((row) => {
      if (!row.imported) {
        assert.equal(
          new Date(row.saved_at_utc).toISOString(),
          row.saved_at_utc,
        );
      }
      return { ...row, reply: JSON.parse(row.reply) };
    });
  } finally {
    db.close();
  }
}

describe("local RSVP API through the Vite development and preview servers", () => {
  let root, options, dev, built, devUrl, previewUrl;
  const priorStore = process.env.FAS_RSVP_STORE;
  const servers = new Set();
  afterEach(async () => {
    for (const server of servers) await server.close();
    servers.clear();
    if (priorStore !== undefined) process.env.FAS_RSVP_STORE = priorStore;
    if (root) await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "fas-rsvp-test-"));
    delete process.env.FAS_RSVP_STORE;
    options = {
      root,
      configFile,
      logLevel: "silent",
      server: { port: 0, hmr: false, watch: null },
      preview: { port: 0 },
      optimizeDeps: { noDiscovery: true },
    };
    for (const dir of [root, join(root, "dist")]) {
      await mkdir(join(dir, ".local"), { recursive: true });
      await writeFile(
        join(dir, "index.html"),
        "<!doctype html><title>Site</title>",
      );
      await writeFile(join(dir, ".local", "private.txt"), "private fixture");
    }
    dev = await createServer(options);
    servers.add(dev);
    await dev.listen();
    devUrl = apiUrl(dev);
    built = await preview(options);
    servers.add(built);
    previewUrl = apiUrl(built);
  });

  test("stores a normalized household, with browser isolation and stale-edit protection", async () => {
    const session = await load(devUrl);
    assert.equal(session.reply, null);
    const second = await load(previewUrl);
    assert.notEqual(second.cookie, session.cookie);
    assert.notEqual(second.etag, session.etag);
    const padded = structuredClone(reply);
    padded.guests[0].name = " Test guest ";
    for (const guest of padded.guests) delete guest.meal;
    padded.contact.email = " test@example.org ";
    padded.contact.mailingAddress += "\n";
    const response = await save(devUrl, session, padded);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { reply });
    const current = await load(previewUrl, session.cookie);
    assert.equal(current.etag, response.headers.get("etag"));
    assert.deepEqual(current.reply, reply);
    assert.equal((await load(devUrl, second.cookie)).reply, null);
    assert.equal((await save(devUrl, session, reply)).status, 412);
    assert.equal(
      (await save(devUrl, { ...second, etag: current.etag }, reply)).status,
      412,
    );
    if (process.platform !== "win32") {
      assert.equal((await stat(join(root, ".local/rsvp"))).mode & 0o777, 0o700);
      assert.equal(
        (await stat(join(root, ".local/rsvp/rsvp.sqlite"))).mode & 0o777,
        0o600,
      );
    }
  });

  test("opens a previously stored reply and preserves contact across old and new forms", async () => {
    const token = "a".repeat(64);
    const cookie = `fas_rsvp_edit=${token}`;
    const legacyGuest = { ...reply.guests[0], meal: "vegetarian" };
    const legacy = { guests: [legacyGuest] };
    const key = createHash("sha256").update(token).digest("hex");
    await mkdir(join(root, ".local/rsvp"), { mode: 0o700 });
    const db = new Database(join(root, ".local/rsvp/rsvp.sqlite"));
    try {
      db.exec(
        "CREATE TABLE replies (edit_key TEXT PRIMARY KEY, revision INTEGER NOT NULL, reply TEXT NOT NULL) STRICT",
      );
      db.prepare(
        "INSERT INTO replies (edit_key, revision, reply) VALUES (?, 7, ?)",
      ).run(key, JSON.stringify(legacy));
    } finally {
      db.close();
    }
    let current = await load(previewUrl, cookie);
    const emptyContact = { email: "", phone: "", mailingAddress: "" };
    assert.deepEqual(current.reply, { ...legacy, contact: emptyContact });
    assert.match(current.etag, /-7"$/);
    const imported = {
      revision: 7,
      saved_at_utc: null,
      imported: 1,
      reply: structuredClone(legacy),
    };
    assert.deepEqual(readHistory(root, cookie), [imported]);
    const addContact = await save(devUrl, current, {
      ...legacy,
      contact: reply.contact,
    });
    assert.equal(addContact.status, 200);
    current = await load(previewUrl, cookie);
    // A cached older form can update the same guests without blanking the new fields.
    legacyGuest.dietaryNotes = "Updated allergy";
    assert.equal((await save(devUrl, current, legacy)).status, 200);
    current = await load(previewUrl, cookie);
    assert.deepEqual(current.reply, { ...legacy, contact: reply.contact });
    const changePhone = await save(devUrl, current, {
      ...legacy,
      contact: { phone: "+44 20 7946 0154" },
    });
    assert.equal(changePhone.status, 200);
    current = await load(previewUrl, cookie);
    assert.deepEqual(current.reply.contact, {
      ...reply.contact,
      phone: "+44 20 7946 0154",
    });
    assert.equal(
      (await save(devUrl, current, { ...legacy, contact: emptyContact }))
        .status,
      200,
    );
    assert.deepEqual((await load(devUrl, cookie)).reply, {
      ...legacy,
      contact: emptyContact,
    });
    const history = readHistory(root, cookie);
    assert.deepEqual(
      history.map((row) => row.revision),
      [7, 8, 9, 10, 11],
    );
    assert.deepEqual(history[0], imported);
    assert.deepEqual(
      history.slice(1).map((row) => row.imported),
      [0, 0, 0, 0],
    );
    assert.equal(history[1].reply.guests[0].dietaryNotes, "Test notes");
    assert.equal(history[2].reply.guests[0].dietaryNotes, "Updated allergy");
    assert.deepEqual(history[3].reply.contact, {
      ...reply.contact,
      phone: "+44 20 7946 0154",
    });
    assert.deepEqual(history[4].reply.contact, emptyContact);
  });

  test("rejects invalid data without replacing the saved reply", async () => {
    const session = await load(devUrl);
    assert.equal((await save(devUrl, session, reply)).status, 200);
    const current = await load(devUrl, session.cookie);
    const guest = reply.guests[0];
    const invalid = [
      null,
      { guests: [] },
      { guests: Array(13).fill(guest) },
      ...[
        null,
        [],
        "someone@example.org",
        { email: 12 },
        { email: "guest@example.org\ncc@example.org" },
        { email: "example.org" },
        { email: `${"a".repeat(251)}@org` },
        { phone: {} },
        { phone: "no phone" },
        { phone: "1\n212" },
        { phone: "1".repeat(61) },
        { mailingAddress: 4 },
        { mailingAddress: "x".repeat(501) },
      ].map((contact) => ({ ...reply, contact })),
      ...[
        { name: "   " },
        { name: "x".repeat(101) },
        { attendance: "unknown" },
        { meal: "unknown" },
        { dietaryNotes: "x".repeat(501) },
        { attendance: "declining" },
      ].map((changes) => ({ guests: [{ ...guest, ...changes }] })),
    ];
    for (const value of invalid)
      assert.equal((await save(devUrl, current, value)).status, 400);
    assert.equal(
      (await save(devUrl, current, reply, { body: "{" })).status,
      400,
    );
    assert.equal(
      (
        await save(devUrl, current, reply, {
          headers: { "Content-Type": "text/plain" },
        })
      ).status,
      415,
    );
    assert.equal(
      (await save(devUrl, current, reply, { body: "x".repeat(70_000) })).status,
      413,
    );
    async function* largeBody() {
      yield "x".repeat(40_000);
      yield "x".repeat(40_000);
    }
    assert.equal(
      (await save(devUrl, current, reply, { body: largeBody() })).status,
      413,
    );
    assert.equal(
      (await save(devUrl, { cookie: current.cookie }, reply)).status,
      428,
    );
    assert.equal(
      (await save(devUrl, { etag: current.etag }, reply)).status,
      401,
    );
    assert.deepEqual(await load(devUrl, session.cookie), current);
    assert.deepEqual(
      readHistory(root, session.cookie).map((row) => row.reply),
      [reply],
    );
  });

  test("preserves hidden details and hotel choices across modes and cached clients", async () => {
    const session = await load(devUrl);
    assert.equal((await save(devUrl, session, reply)).status, 200);
    let current = await load(previewUrl, session.cookie);
    const details = {
      stage: "details",
      schemaVersion: 2,
      contact: detailsContact,
      guests: [
        { name: "Test guest", attendance: "declining", hotelNeeded: "yes" },
        { name: "Second guest", attendance: "unsure", hotelNeeded: "no" },
        { name: "Third guest", attendance: "attending", hotelNeeded: "unsure" },
      ],
    };
    assert.equal((await save(devUrl, current, details)).status, 200);
    const saved = await load(previewUrl, session.cookie);
    assert.equal(saved.reply.stage, "details");
    assert.equal(saved.reply.schemaVersion, 2);
    assert.equal(saved.reply.guests[0].dietaryNotes, "Test notes");
    assert.equal(saved.reply.guests[0].meal, "no-preference");
    assert.equal(saved.reply.guests[1].dietaryNotes, "");
    assert.equal(saved.reply.guests[2].dietaryNotes, "");
    assert.deepEqual(
      saved.reply.guests.map((guest) => guest.hotelNeeded),
      ["yes", "no", "unsure"],
    );
    assert.deepEqual(saved.reply.contact.address, detailsContact.address);
    assert.equal(saved.reply.contact.email, detailsContact.email);
    assert.equal((await save(devUrl, current, details)).status, 412);
    current = saved;
    // An older form reorders the household and omits stage/hotel. Match names,
    // never positions. Missing stage must not promote early availability to
    // formal RSVPs when a cached older form edits a details-mode response.
    const legacy = {
      guests: current.reply.guests.toReversed().map(({ name }) => ({
        name,
        attendance: "attending",
        dietaryNotes: "",
      })),
    };
    assert.equal((await save(devUrl, current, legacy)).status, 200);
    current = await load(devUrl, session.cookie);
    assert.equal(current.reply.stage, "details");
    assert.equal(current.reply.schemaVersion, 2);
    assert.deepEqual(
      current.reply.guests.map((guest) => guest.hotelNeeded),
      ["unsure", "no", "yes"],
    );
    // An explicit formal stage, unlike an omitted one, switches the contract.
    assert.equal(
      (await save(devUrl, current, { ...legacy, stage: "rsvp" })).status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.equal(current.reply.stage, "rsvp");
    // Ambiguous duplicate names cannot inherit someone else's hotel answer.
    const duplicates = {
      stage: "details",
      schemaVersion: 2,
      guests: [
        { name: "Test guest", attendance: "attending" },
        { name: "Test guest", attendance: "unsure" },
      ],
    };
    assert.equal((await save(devUrl, current, duplicates)).status, 200);
    current = await load(devUrl, session.cookie);
    assert.ok(
      current.reply.guests.every((guest) => guest.hotelNeeded === undefined),
    );
    assert.deepEqual(
      readHistory(root, session.cookie).map((entry) => entry.reply.stage),
      [undefined, "details", "details", "rsvp", "details"],
    );
  });

  test("validates details fields strictly and keeps RSVP validation unchanged", async () => {
    const session = await load(devUrl);
    const guest = {
      name: "Details guest",
      attendance: "unsure",
      hotelNeeded: "unsure",
      dietaryNotes: "",
    };
    const details = {
      stage: "details",
      schemaVersion: 2,
      contact: detailsContact,
      guests: [guest],
    };
    assert.equal(
      (await save(devUrl, session, { guests: [guest] })).status,
      400,
    );
    assert.equal((await save(devUrl, session, details)).status, 200);
    const current = await load(devUrl, session.cookie);
    for (const invalid of [
      { ...details, stage: "unknown" },
      { ...details, stage: null },
      { ...details, stage: "rsvp" },
      ...[
        { attendance: "unknown" },
        { hotelNeeded: null },
        { hotelNeeded: true },
        { hotelNeeded: "maybe" },
        { meal: "unknown" },
        { dietaryNotes: 42 },
        { dietaryNotes: "x".repeat(501) },
        { name: 42 },
      ].map((changes) => ({
        ...details,
        guests: [{ ...guest, ...changes }],
      })),
      {
        stage: "rsvp",
        guests: [
          { ...guest, attendance: "declining", dietaryNotes: "Saved allergy" },
        ],
      },
    ]) {
      assert.equal((await save(devUrl, current, invalid)).status, 400);
    }
    assert.deepEqual(await load(devUrl, session.cookie), current);
    assert.equal(readHistory(root, session.cookie).length, 1);
  });

  test("requires complete public contact while accepting international phone formats", async () => {
    const session = await load(devUrl);
    const details = {
      stage: "details",
      schemaVersion: 2,
      contact: detailsContact,
      guests: [
        { name: "Contact guest", attendance: "unsure", dietaryNotes: "" },
      ],
    };
    for (const contact of [
      undefined,
      {},
      { ...detailsContact, email: "" },
      { ...detailsContact, email: "not-an-email" },
      { ...detailsContact, phone: "" },
      { ...detailsContact, phone: "12" },
      { ...detailsContact, phone: "1234567890123456" },
      { ...detailsContact, phone: "+44 CALL ME" },
      { ...detailsContact, phone: "1234+56789" },
      { ...detailsContact, phone: "020\n79460958" },
    ]) {
      assert.equal(
        (await save(devUrl, session, { ...details, contact })).status,
        400,
      );
    }
    assert.equal(readHistory(root, session.cookie).length, 0);
    let current = session;
    for (const phone of [
      "+44 20 7946 0958",
      "020 7946 0958",
      "0044 20 7946 0958",
      "+91 98765 43210",
      "+1 (202) 555-0134 ext. 12",
      "8888",
    ]) {
      assert.equal(
        (
          await save(devUrl, current, {
            ...details,
            contact: {
              ...detailsContact,
              phone,
              address:
                phone === "8888"
                  ? {
                      country: "NU",
                      street: "1 Main Road",
                      city: "Alofi",
                      region: "",
                      postalCode: "",
                    }
                  : detailsContact.address,
            },
          })
        ).status,
        200,
      );
      current = await load(previewUrl, session.cookie);
      assert.equal(current.reply.contact.phone, phone);
      if (phone === "8888")
        assert.equal(current.reply.contact.address.country, "NU");
    }
    assert.equal(
      (await save(devUrl, current, { ...details, contact: { email: "" } }))
        .status,
      400,
    );
    assert.deepEqual(await load(devUrl, session.cookie), current);
  });

  test("validates country-specific address fields and stores the canonical address", async () => {
    const session = await load(devUrl);
    const details = {
      stage: "details",
      schemaVersion: 2,
      contact: detailsContact,
      guests: [
        { name: "Address guest", attendance: "attending", dietaryNotes: "" },
      ],
    };
    for (const address of [
      undefined,
      null,
      [],
      "123 Unstructured Lane",
      { ...detailsContact.address, country: "XX" },
      { ...detailsContact.address, street: "" },
      { ...detailsContact.address, city: "" },
      { ...detailsContact.address, region: "" },
      { ...detailsContact.address, postalCode: "" },
      { ...detailsContact.address, postalCode: "ABCDE" },
      { ...detailsContact.address, city: "Albany\nInjected" },
      { ...detailsContact.address, street: 123 },
    ]) {
      assert.equal(
        (
          await save(devUrl, session, {
            ...details,
            contact: { ...detailsContact, address },
          })
        ).status,
        400,
      );
    }
    let current = session;
    const countries = [
      detailsContact.address,
      {
        country: "CA",
        street: "111 Wellington St",
        city: "Ottawa",
        region: "ON",
        postalCode: "k1a 0a9",
      },
      {
        country: "GB",
        street: "10 Downing Street",
        city: "London",
        region: "",
        postalCode: "SW1A 2AA",
      },
      {
        country: "IN",
        street: "1 Parliament Street",
        city: "New Delhi",
        region: "Delhi",
        postalCode: "110001",
      },
      {
        country: "HK",
        street: "1 Nathan Road",
        city: "Hong Kong",
        region: "Kowloon",
        postalCode: "",
      },
    ];
    for (const address of countries) {
      assert.equal(
        (
          await save(devUrl, current, {
            ...details,
            contact: {
              ...detailsContact,
              address,
              mailingAddress: "UNTRUSTED ADDRESS STRING",
            },
          })
        ).status,
        200,
      );
      current = await load(previewUrl, session.cookie);
      assert.equal(current.reply.contact.address.country, address.country);
      assert.equal(
        current.reply.contact.address.postalCode,
        address.postalCode.toUpperCase(),
      );
      assert.ok(current.reply.contact.mailingAddress.includes(address.street));
      assert.ok(!current.reply.contact.mailingAddress.includes("UNTRUSTED"));
      if (address.country === "US")
        assert.equal(
          current.reply.contact.mailingAddress,
          "123 Test Lane, Apt 2\nAlbany, NY 12207\nUnited States",
        );
    }
    const preserved = current.reply.contact.address;
    assert.equal(
      (
        await save(devUrl, current, {
          guests: details.guests,
          contact: {
            email: "updated@example.org",
            mailingAddress: "Old cached text",
          },
        })
      ).status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.deepEqual(current.reply.contact.address, preserved);
    assert.ok(
      !current.reply.contact.mailingAddress.includes("Old cached text"),
    );
  });

  test("reads incomplete old details without rewriting them, but requires completion for version 2", async () => {
    const token = "b".repeat(64);
    const cookie = `fas_rsvp_edit=${token}`;
    const key = createHash("sha256").update(token).digest("hex");
    const original = {
      stage: "details",
      contact: {
        email: "",
        phone: "",
        mailingAddress: "Original handwritten address",
      },
      guests: [
        {
          name: "Old details guest",
          attendance: "unsure",
          meal: "no-preference",
          dietaryNotes: "",
        },
      ],
    };
    await mkdir(join(root, ".local/rsvp"), { mode: 0o700 });
    const db = new Database(join(root, ".local/rsvp/rsvp.sqlite"));
    try {
      db.exec(
        "CREATE TABLE replies (edit_key TEXT PRIMARY KEY, revision INTEGER NOT NULL, reply TEXT NOT NULL) STRICT",
      );
      db.prepare(
        "INSERT INTO replies (edit_key, revision, reply) VALUES (?, 3, ?)",
      ).run(key, JSON.stringify(original));
    } finally {
      db.close();
    }
    const current = await load(previewUrl, cookie);
    assert.deepEqual(current.reply, original);
    assert.equal(
      (await save(devUrl, current, { ...original, schemaVersion: 2 })).status,
      400,
    );
    assert.deepEqual((await load(devUrl, cookie)).reply, original);
    assert.equal(
      (
        await save(devUrl, current, {
          ...original,
          schemaVersion: 2,
          contact: detailsContact,
        })
      ).status,
      200,
    );
    const saved = await load(devUrl, cookie);
    assert.deepEqual(saved.reply.contact.address, detailsContact.address);
    const history = readHistory(root, cookie);
    assert.equal(history.length, 2);
    assert.deepEqual(history[0].reply, original);
  });

  test("gates required contact by client version while preserving cached upgrades", async () => {
    const session = await load(devUrl);
    const legacyDetails = {
      stage: "details",
      guests: [
        { name: "Cached guest", attendance: "unsure", dietaryNotes: "" },
      ],
    };
    assert.equal((await save(devUrl, session, legacyDetails)).status, 200);
    let current = await load(devUrl, session.cookie);
    assert.equal(current.reply.schemaVersion, undefined);
    assert.deepEqual(current.reply.contact, {
      email: "",
      phone: "",
      mailingAddress: "",
    });
    for (const schemaVersion of [null, 0, 1, 3, "2"]) {
      assert.equal(
        (await save(devUrl, current, { ...legacyDetails, schemaVersion }))
          .status,
        400,
      );
    }
    assert.equal(
      (await save(devUrl, current, { ...legacyDetails, schemaVersion: 2 }))
        .status,
      400,
    );
    assert.equal(
      (
        await save(devUrl, current, {
          ...legacyDetails,
          schemaVersion: 2,
          contact: detailsContact,
        })
      ).status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.equal(current.reply.schemaVersion, 2);
    assert.equal(
      (
        await save(devUrl, current, {
          ...legacyDetails,
          contact: { email: "" },
        })
      ).status,
      400,
    );
    assert.equal((await save(devUrl, current, legacyDetails)).status, 200);
    current = await load(devUrl, session.cookie);
    assert.equal(current.reply.schemaVersion, 2);
    assert.deepEqual(current.reply.contact.address, detailsContact.address);
    const privateSession = await load(devUrl);
    assert.equal(
      (
        await save(devUrl, privateSession, {
          stage: "rsvp",
          schemaVersion: 2,
          guests: [
            {
              name: "Private guest",
              attendance: "attending",
              dietaryNotes: "",
            },
          ],
        })
      ).status,
      200,
    );
    assert.deepEqual(
      (await load(devUrl, privateSession.cookie)).reply.contact,
      {
        email: "",
        phone: "",
        mailingAddress: "",
      },
    );
  });

  test("allows blank contact only when every version-2 details guest declines", async () => {
    const session = await load(devUrl);
    const allDecline = {
      stage: "details",
      schemaVersion: 2,
      guests: [
        { name: "Declining guest", attendance: "declining", dietaryNotes: "" },
        { name: "Second guest", attendance: "declining", dietaryNotes: "" },
      ],
    };
    assert.equal((await save(devUrl, session, allDecline)).status, 200);
    let current = await load(devUrl, session.cookie);
    const blankContact = {
      email: "",
      phone: "",
      mailingAddress: "",
      address: {
        country: "",
        street: "",
        city: "",
        region: "",
        postalCode: "",
      },
    };
    assert.equal(
      (await save(devUrl, current, { ...allDecline, contact: blankContact }))
        .status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.deepEqual(current.reply.contact, {
      email: "",
      phone: "",
      mailingAddress: "",
    });
    const countryOnly = { ...blankContact.address, country: "US" };
    assert.equal(
      (
        await save(devUrl, current, {
          ...allDecline,
          contact: { ...blankContact, address: countryOnly },
        })
      ).status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.equal(current.reply.contact.address, undefined);
    for (const contact of [
      { email: "invalid" },
      { phone: "12" },
      { phone: "+44 CALL ME" },
      { address: { country: "US", street: "Incomplete address" } },
      { address: { country: 123 } },
    ]) {
      assert.equal(
        (await save(devUrl, current, { ...allDecline, contact })).status,
        400,
      );
    }
    for (const attendance of ["attending", "unsure"]) {
      assert.equal(
        (
          await save(devUrl, current, {
            ...allDecline,
            guests: [{ ...allDecline.guests[0], attendance }],
            contact: { ...detailsContact, address: countryOnly },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await save(devUrl, current, {
            guests: [
              { ...allDecline.guests[0], attendance },
              allDecline.guests[1],
            ],
          })
        ).status,
        400,
      );
    }
    assert.equal(
      (await save(devUrl, current, { ...allDecline, contact: detailsContact }))
        .status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.equal(
      (await save(devUrl, current, { guests: allDecline.guests })).status,
      200,
    );
    current = await load(devUrl, session.cookie);
    assert.deepEqual(current.reply.contact.address, detailsContact.address);
  });

  test("refuses cross-origin access and keeps private files out of both servers", async () => {
    const session = await load(devUrl);
    for (const url of [devUrl, previewUrl]) {
      assert.equal(
        (
          await save(url, session, reply, {
            headers: { Origin: "http://localhost:9999" },
          })
        ).status,
        403,
      );
      for (const headers of [
        { Origin: "https://example.invalid" },
        { "Sec-Fetch-Site": "cross-site" },
        { "X-Forwarded-For": "192.0.2.1" },
      ]) {
        assert.equal((await fetch(url, { headers })).status, 403);
      }
      const base = new URL(url).origin;
      for (const path of [
        "/.local/private.txt",
        "/.local/rsvp/rsvp.sqlite",
        `/@fs${root}/.local/rsvp/rsvp.sqlite`,
      ]) {
        const response = await fetch(`${base}${path}`);
        assert.equal(response.status, 403);
        assert.deepEqual(await response.json(), { error: "Private file." });
      }
      assert.equal((await fetch(base)).status, 200);
    }
  });

  test("keeps one winning update and holds it across a full server restart", async () => {
    const session = await load(devUrl);
    assert.equal((await save(devUrl, session, reply)).status, 200);
    const current = await load(devUrl, session.cookie);
    const firstEdit = { guests: [reply.guests[0]], contact: reply.contact };
    const secondEdit = {
      guests: [reply.guests[1]],
      contact: { ...reply.contact, email: "updated@example.org" },
    };
    const writes = await Promise.all([
      save(devUrl, current, firstEdit),
      save(previewUrl, current, secondEdit),
    ]);
    assert.deepEqual(
      writes.map((response) => response.status).sort(),
      [200, 412],
    );
    const expected = writes[0].status === 200 ? firstEdit : secondEdit;
    await dev.close();
    servers.delete(dev);
    await built.close();
    servers.delete(built);
    const reopened = await preview(options);
    servers.add(reopened);
    const now = await load(apiUrl(reopened), session.cookie);
    assert.deepEqual(now.reply, expected);
    assert.notEqual(now.etag, current.etag);
    assert.equal(
      now.etag,
      writes.find((item) => item.status === 200).headers.get("etag"),
    );
    const history = readHistory(root, session.cookie);
    assert.deepEqual(
      history.map((row) => row.revision),
      [1, 2],
    );
    assert.deepEqual(
      history.map((row) => row.imported),
      [0, 0],
    );
    assert.deepEqual(
      history.map((row) => row.reply),
      [reply, expected],
    );
  });

  test("rolls back the household when a history write fails, then accepts one retry", async () => {
    const session = await load(devUrl);
    const db = new Database(join(root, ".local/rsvp/rsvp.sqlite"));
    const failAppend = `
      CREATE TRIGGER fail_fixture_history BEFORE INSERT ON reply_history BEGIN
        SELECT RAISE(ABORT, 'Test history write failure');
      END;
    `;
    try {
      db.exec(failAppend);
      assert.equal((await save(devUrl, session, reply)).status, 503);
      assert.deepEqual(await load(devUrl, session.cookie), session);
      assert.deepEqual(readHistory(root, session.cookie), []);
      db.exec("DROP TRIGGER fail_fixture_history");
      assert.equal((await save(devUrl, session, reply)).status, 200);
      const saved = await load(devUrl, session.cookie);
      const edited = { ...reply, guests: [reply.guests[0]] };
      db.exec(failAppend);
      assert.equal((await save(devUrl, saved, edited)).status, 503);
      assert.deepEqual(await load(devUrl, session.cookie), saved);
      assert.deepEqual(
        readHistory(root, session.cookie).map((row) => row.reply),
        [reply],
      );
      db.exec("DROP TRIGGER fail_fixture_history");
      assert.equal((await save(devUrl, saved, edited)).status, 200);
      assert.equal((await save(devUrl, saved, edited)).status, 412);
      assert.throws(() => db.exec("UPDATE reply_history SET imported = 1"));
      assert.throws(() => db.exec("DELETE FROM reply_history"));
      assert.deepEqual(
        readHistory(root, session.cookie).map((row) => row.reply),
        [reply, edited],
      );
    } finally {
      db.close();
    }
  });
});
