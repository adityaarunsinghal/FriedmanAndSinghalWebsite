import { test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as vm from "node:vm";

test("Google RSVP revisions, isolation, browser origin and notification retry", () => {
  const root = process.cwd();
  const content = fs.readFileSync(`${root}/google-apps-script/Code.gs`, "utf8");
  const bridge = fs.readFileSync(
    `${root}/google-apps-script/Bridge.html`,
    "utf8",
  );
  JSON.parse(
    fs.readFileSync(`${root}/google-apps-script/appsscript.json`, "utf8"),
  );
  const properties = new Map(),
    rows = [],
    mails = [],
    triggers = [];
  let sheetName = "Sheet1",
    createCount = 0,
    failMail = false,
    remainingQuota = 99;
  let locked = false;
  let currentSheet = null;
  const sheet = {
    getName() {
      return sheetName;
    },
    setName(s) {
      sheetName = s;
      return this;
    },
    getLastRow() {
      return rows.length;
    },
    getParent() {
      return book;
    },
    getSheetId() {
      return 23;
    },
    setFrozenRows() {},
    appendRow(row) {
      rows.push(Array.from(row));
    },
    getRange(r, c, n = 1, m = 1) {
      return {
        getValue() {
          return rows[r - 1]?.[c - 1];
        },
        getValues() {
          return Array.from({ length: n }, (_, i) =>
            Array.from(
              { length: m },
              (_, j) => rows[r - 1 + i]?.[c - 1 + j] ?? "",
            ),
          );
        },
        setValues(v) {
          assert.equal(v.length, n);
          for (let i = 0; i < n; i++) {
            assert.equal(v[i].length, m);
            rows[r - 1 + i] ??= [];
            for (let j = 0; j < m; j++) rows[r - 1 + i][c - 1 + j] = v[i][j];
          }
          return this;
        },
        setFontWeight() {
          return this;
        },
      };
    },
  };
  const book = {
    getId() {
      return "test";
    },
    getUrl() {
      return "https://docs.google.com/spreadsheets/d/example/edit";
    },
    getSheets() {
      return [sheet];
    },
    getSheetByName(name) {
      if (name === "Current RSVPs") return currentSheet;
      return name === sheetName ? sheet : null;
    },
  };
  const globals = {
    SpreadsheetApp: {
      create() {
        createCount++;
        return book;
      },
      openById(id) {
        assert.equal(id, "test");
        return book;
      },
      flush() {},
    },
    Utilities: {
      DigestAlgorithm: { SHA_256: "sha256" },
      Charset: { UTF_8: "utf8" },
      computeDigest(a, v, e) {
        return Array.from(createHash(a).update(v, e).digest());
      },
    },
    PropertiesService: {
      getScriptProperties() {
        return {
          setProperty: (k, v) => properties.set(k, v),
          getProperty: (k) => properties.get(k) ?? null,
        };
      },
    },
    ScriptApp: {
      getProjectTriggers() {
        return triggers;
      },
      newTrigger(name) {
        return {
          timeBased() {
            return this;
          },
          everyMinutes(minutes) {
            assert.equal(minutes, 15);
            return this;
          },
          create() {
            triggers.push({ getHandlerFunction: () => name });
          },
        };
      },
    },
    Session: {
      getEffectiveUser: () => ({ getEmail: () => "ops@example.test" }),
    },
    LockService: {
      getScriptLock() {
        return {
          waitLock() {
            assert.equal(locked, false);
            locked = true;
          },
          hasLock() {
            return locked;
          },
          releaseLock() {
            locked = false;
          },
          tryLock() {
            if (locked) return false;
            locked = true;
            return true;
          },
        };
      },
    },
    MailApp: {
      getRemainingDailyQuota() {
        return remainingQuota;
      },
      sendEmail(m) {
        if (failMail) throw Error("mail temporarily unavailable");
        mails.push(m);
        remainingQuota--;
      },
    },
    HtmlService: {
      XFrameOptionsMode: { ALLOWALL: "allowed" },
      createHtmlOutput(s) {
        return { text: s };
      },
      createTemplateFromFile(name) {
        assert.equal(name, "Bridge");
        return {
          evaluate() {
            return {
              origin: this.origin,
              channel: this.channel,
              setTitle() {
                return this;
              },
              setXFrameOptionsMode() {
                return this;
              },
            };
          },
        };
      },
    },
  };
  const srv = vm.createContext(globals);
  vm.runInContext(
    fs.readFileSync(`${root}/google-apps-script/AddressRules.gs`, "utf8"),
    srv,
  );
  vm.runInContext(content, srv);
  const id1 = "1".repeat(32),
    id2 = "2".repeat(32),
    token = "ca".repeat(32),
    other = "ba".repeat(32),
    third = "08".repeat(32);
  assert.equal(srv.readReply({ token }).status, 503);
  assert.equal(srv.readReply({ token: "bad" }).status, 401);
  assert.equal(srv.setupRsvp_(), book.getUrl());
  srv.setupRsvp_();
  assert.equal(createCount, 1);
  assert.equal(triggers.length, 1);
  assert.equal(rows.length, 1);
  assert.equal(mails.length, 0);
  const base = srv.readReply({ token });
  assert.equal(base.status, 200);
  assert.equal(base.reply, null);
  assert.notEqual(base.etag, srv.readReply({ token: other }).etag);
  const reply = {
    contact: {
      email: "private@example.test",
      phone: "+1 (555) 1000",
      mailingAddress: "=2+2",
    },
    guests: [
      {
        name: "=SUM(1,2)",
        attendance: "attending",
        dietaryNotes: "@some-text",
        meal: "vegan",
      },
      { name: "Second guest", attendance: "declining", dietaryNotes: "" },
    ],
  };
  const original = { token, requestId: id1, etag: base.etag, reply };
  const first = srv.saveReply(original);
  assert.equal(first.status, 200);
  assert.equal(rows.length, 2);
  assert.equal(mails.length, 1);
  assert.equal(rows[1][11], "Sent");
  assert.equal(rows[1][4][0], "'");
  assert.equal(rows[1][9][0], "'");
  assert.equal(JSON.parse(rows[1][10]).contact.mailingAddress, "=2+2");
  assert.ok(!JSON.stringify(rows).includes(token));
  assert.ok(!mails[0].body.includes("private@example.test"));
  assert.equal(srv.saveReply(original).etag, first.etag);
  assert.equal(rows.length, 2);
  assert.equal(mails.length, 1);
  assert.equal(srv.saveReply({ ...original, requestId: id2 }).status, 412);
  assert.equal(
    srv.saveReply({ ...original, etag: first.etag, reply: { guests: [] } })
      .status,
    400,
  );
  failMail = true;
  const edited = srv.saveReply({
    token,
    requestId: id2,
    etag: first.etag,
    reply: { guests: [{ ...reply.guests[0], dietaryNotes: "revised" }] },
  });
  assert.equal(edited.status, 200);
  assert.equal(edited.reply.contact.email, "private@example.test");
  assert.equal(rows.length, 3);
  assert.equal(rows[2][11], "Pending");
  assert.equal(srv.readReply({ token }).etag, edited.etag);
  assert.equal(srv.readReply({ token: other }).reply, null);
  assert.equal(srv.saveReply(original).status, 412);
  assert.equal(JSON.parse(rows[1][10]).guests[0].dietaryNotes, "@some-text");
  failMail = false;
  remainingQuota = 0;
  srv.retryNotifications_();
  assert.equal(mails.length, 1);
  remainingQuota = 5;
  srv.retryNotifications_();
  srv.retryNotifications_();
  assert.equal(rows[2][11], "Sent");
  assert.equal(mails.length, 2);
  assert.equal(mails[1].subject, "Updated wedding RSVP");
  assert.equal(
    srv.saveReply({
      token: third,
      requestId: id1,
      etag: srv.readReply({ token: third }).etag,
      reply: { guests: reply.guests, contact: { email: "bad" } },
    }).status,
    400,
  );
  const publicOrigin = "https://friedmanandsinghal.com";
  assert.equal(
    srv.doGet({ parameter: { origin: publicOrigin, channel: id1 } }).origin,
    publicOrigin,
  );
  assert.ok(
    !srv.doGet({ parameter: { origin: "https://outsider.test", channel: id1 } })
      .origin,
  );
  assert.ok(
    !srv.doGet({
      parameter: { origin: "http://localhost.attacker.test", channel: id1 },
    }).origin,
  );
  assert.ok(
    srv.doGet({ parameter: { origin: "http://127.0.0.1:4173", channel: id1 } })
      .origin,
  );
  let listener;
  const sent = [];
  const wedding = {
      postMessage(data, origin) {
        sent.push({ data, origin });
      },
    },
    win = {
      top: wedding,
      addEventListener(k, fn) {
        assert.equal(k, "message");
        listener = fn;
      },
    };
  const runner = {
    withSuccessHandler(fn) {
      this.fn = fn;
      return this;
    },
    withFailureHandler(fn) {
      this.fail = fn;
      return this;
    },
    readReply(o) {
      this.fn(srv.readReply(o));
    },
    saveReply(o) {
      this.fn(srv.saveReply(o));
    },
  };
  vm.runInNewContext(bridge.match(/<script>([\s\S]+?)<\/script>/)[1], {
    window: win,
    document: { body: { dataset: { origin: publicOrigin, channel: id1 } } },
    google: { script: { run: runner } },
  });
  assert.equal(sent[0].data.type, "rsvp-ready");
  assert.equal(sent[0].origin, publicOrigin);
  const request = { type: "rsvp-read", channel: id1, requestId: id2, token };
  listener({ source: {}, origin: publicOrigin, data: request });
  listener({ source: wedding, origin: "https://other.test", data: request });
  listener({
    source: wedding,
    origin: publicOrigin,
    data: { ...request, channel: id2 },
  });
  assert.equal(sent.length, 1);
  listener({ source: wedding, origin: publicOrigin, data: request });
  assert.equal(sent[1].data.type, "rsvp-result");
  assert.equal(sent[1].data.status, 200);
  assert.equal(sent[1].data.reply.guests[0].dietaryNotes, "revised");

  const cleared = srv.saveReply({
    token,
    requestId: "03".repeat(16),
    etag: edited.etag,
    reply: { guests: edited.reply.guests, contact: { email: "" } },
  });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.reply.contact.email, "");
  assert.equal(cleared.reply.contact.phone, reply.contact.phone);
  assert.equal(JSON.parse(rows[2][10]).contact.email, "private@example.test");

  properties.set("notificationCc", "first@example.test,second@example.test");
  const mailCount = mails.length;
  remainingQuota = 2;
  const ccSave = srv.saveReply({
    token,
    requestId: "04".repeat(16),
    etag: cleared.etag,
    reply: cleared.reply,
  });
  assert.equal(ccSave.status, 200);
  assert.equal(mails.length, mailCount);
  assert.equal(rows.at(-1)[11], "Pending");
  remainingQuota = 3;
  srv.retryNotifications_();
  assert.equal(mails.length, mailCount + 1);
  assert.equal(mails.at(-1).cc, "first@example.test,second@example.test");
  assert.equal(rows.at(-1)[11], "Sent");
  // Ingrid receives new names only; organizer updates retain the full audit trail.
  rows.splice(1);
  mails.length = 0;
  remainingQuota = 99;
  properties.set("notificationCc", "personal@example.test");
  properties.set("guestNotificationEmail", "ingrid@example.test");
  const sharedToken = "dc".repeat(32);
  const newReply = {
    guests: [
      { name: "<Mina>", attendance: "attending", dietaryNotes: "No peanuts" },
    ],
    contact: { email: "", phone: "", mailingAddress: "" },
  };
  const created = srv.saveReply({
    token: sharedToken,
    requestId: "05".repeat(16),
    etag: srv.readReply({ token: sharedToken }).etag,
    reply: newReply,
  });
  assert.equal(created.status, 200);
  assert.equal(mails.length, 2);
  assert.equal(mails[0].cc, "personal@example.test");
  assert.equal(mails[1].to, "ingrid@example.test");
  assert.ok(mails[1].htmlBody.includes("&lt;Mina&gt;"));
  assert.ok(!mails[1].htmlBody.includes("<Mina>"));
  assert.ok(!mails[1].body.includes("revision"));
  const revised = srv.saveReply({
    token: sharedToken,
    requestId: "06".repeat(16),
    etag: created.etag,
    reply: {
      ...newReply,
      guests: [{ ...newReply.guests[0], dietaryNotes: "No peanuts or soy" }],
    },
  });
  assert.equal(revised.status, 200);
  assert.equal(mails.length, 3);
  assert.equal(rows.at(-1)[13], "Not needed");
  const added = srv.saveReply({
    token: sharedToken,
    requestId: "07".repeat(16),
    etag: revised.etag,
    reply: {
      ...newReply,
      guests: [
        ...newReply.guests,
        { name: "Leo", attendance: "declining", dietaryNotes: "" },
      ],
    },
  });
  assert.equal(added.status, 200);
  assert.equal(mails.length, 5);
  assert.ok(mails.at(-1).body.includes("Leo"));
  assert.ok(!mails.at(-1).body.includes("Mina"));

  // Upgrade old 16-column history by appending headers only, including on a
  // normal read after deployment, without setup or configuration changes.
  const snapshots = JSON.stringify(rows.slice(1));
  const oldHeaders = rows[0].slice(0, 16);
  rows[0] = [...oldHeaders];
  const priorProperties = [...properties];
  assert.equal(srv.readReply({ token: sharedToken }).status, 200);
  assert.deepEqual(rows[0].slice(0, 16), oldHeaders);
  assert.deepEqual(rows[0].slice(16), [
    "Reply stage",
    "Unsure guests",
    "Hotel preferences",
    "Early availability",
  ]);
  assert.equal(JSON.stringify(rows.slice(1)), snapshots);
  assert.deepEqual([...properties], priorProperties);
  rows[0][16] = "Unrecognized column";
  assert.equal(srv.readReply({ token: sharedToken }).status, 503);
  assert.equal(rows[0][16], "Unrecognized column");
  rows[0][16] = "Reply stage";
  // The short-lived 19-column schema can also append the readable summary.
  rows[0] = rows[0].slice(0, 19);
  assert.equal(srv.readReply({ token: sharedToken }).status, 200);
  assert.equal(rows[0][19], "Early availability");
  assert.equal(JSON.stringify(rows.slice(1)), snapshots);
  // The older 13-column layout remains supported as well.
  rows[0] = rows[0].slice(0, 13);
  assert.equal(srv.readReply({ token: sharedToken }).status, 200);
  assert.equal(rows[0].length, 20);
  assert.equal(JSON.stringify(rows.slice(1)), snapshots);

  const detailsToken = "de".repeat(32);
  const detailsBase = srv.readReply({ token: detailsToken });
  const detailsReply = {
    stage: "details",
    schemaVersion: 2,
    contact: {
      email: "details@example.test",
      phone: "+1 (202) 555-0134 ext. 12",
      mailingAddress: "123 Test Lane, Apt 2\nAlbany, NY 12207",
      address: {
        country: "US",
        street: "123 Test Lane, Apt 2",
        city: "Albany",
        region: "NY",
        postalCode: "12207",
      },
    },
    guests: [
      {
        name: "<Early guest>",
        attendance: "attending",
        hotelNeeded: "yes",
        meal: "vegan",
        dietaryNotes: "Previously saved notes",
      },
      { name: "Unsure guest", attendance: "unsure", hotelNeeded: "yes" },
      { name: "Unavailable guest", attendance: "declining", hotelNeeded: "no" },
    ],
  };
  const detailsRequest = {
    token: detailsToken,
    requestId: "08".repeat(16),
    etag: detailsBase.etag,
    reply: detailsReply,
  };
  const beforeDetailsMail = mails.length;
  assert.equal(
    srv.saveReply({
      ...detailsRequest,
      reply: { guests: detailsReply.guests },
    }).status,
    400,
  );
  const early = srv.saveReply(detailsRequest);
  assert.equal(early.status, 200);
  assert.equal(early.reply.schemaVersion, 2);
  assert.equal(mails.length, beforeDetailsMail + 2);
  const earlyRow = rows.at(-1);
  assert.equal(earlyRow.length, 20);
  assert.equal(earlyRow[4], "");
  assert.equal(earlyRow[5], "");
  assert.equal(earlyRow[16], "details");
  assert.equal(earlyRow[17], "'Unsure guest");
  assert.equal(
    early.reply.contact.mailingAddress,
    "123 Test Lane, Apt 2\nAlbany, NY 12207\nUnited States",
  );
  assert.equal(earlyRow[18], "'<Early guest> — Yes\nUnsure guest — Yes");
  assert.equal(
    earlyRow[19],
    "'<Early guest> — Likely to attend\nUnsure guest — Not sure yet\nUnavailable guest — Not expecting to attend",
  );
  assert.ok(mails.at(-2).subject.includes("guest details"));
  assert.ok(mails.at(-2).body.includes("Early availability"));
  assert.ok(mails.at(-1).subject.includes("guest details"));
  assert.ok(mails.at(-1).body.includes("not a formal RSVP"));
  assert.ok(mails.at(-1).body.includes("Not sure yet"));
  assert.ok(mails.at(-1).body.includes("Hotel preference: Yes"));
  assert.ok(
    mails
      .at(-1)
      .body.includes("Unsure guest · Not sure yet\nHotel preference: Yes"),
  );
  assert.ok(mails.at(-1).htmlBody.includes("Hotel preference: Yes"));
  assert.ok(mails.at(-2).body.includes("Unsure guest — Yes"));
  assert.ok(!mails.at(-2).body.includes("Unavailable guest — No\n"));
  assert.ok(!mails.at(-1).body.includes("Hotel preference: No"));
  assert.ok(!mails.at(-1).body.includes("Previously saved notes"));
  assert.ok(mails.at(-1).htmlBody.includes("&lt;Early guest&gt;"));
  assert.equal(srv.saveReply(detailsRequest).etag, early.etag);
  assert.equal(mails.length, beforeDetailsMail + 2);
  assert.equal(
    srv.saveReply({ ...detailsRequest, requestId: "09".repeat(16) }).status,
    412,
  );
  const earlyEditRequest = {
    ...detailsRequest,
    requestId: "0a".repeat(16),
    etag: early.etag,
    reply: {
      stage: "details",
      schemaVersion: 2,
      guests: detailsReply.guests.map(({ name }) => ({
        name,
        attendance: "declining",
      })),
    },
  };
  const earlyEdit = srv.saveReply(earlyEditRequest);
  assert.equal(earlyEdit.status, 200);
  assert.equal(
    earlyEdit.reply.guests[0].dietaryNotes,
    "Previously saved notes",
  );
  assert.equal(earlyEdit.reply.guests[0].meal, "vegan");
  assert.deepEqual(
    Array.from(earlyEdit.reply.guests, (guest) => guest.hotelNeeded),
    ["yes", "yes", "no"],
  );
  assert.equal(rows.at(-1)[18], "");
  assert.ok(!mails.at(-1).body.includes("Hotel preference:"));
  assert.equal(rows.at(-1)[13], "Not needed");
  assert.equal(srv.saveReply(earlyEditRequest).etag, earlyEdit.etag);
  const unchangedRows = rows.length;
  for (const invalid of [
    { ...detailsReply, stage: "invalid" },
    { ...detailsReply, stage: "rsvp" },
    { ...detailsReply, stage: null },
    ...[
      { attendance: "invalid" },
      { hotelNeeded: "maybe" },
      { hotelNeeded: null },
      { hotelNeeded: true },
      { meal: "invalid" },
      { dietaryNotes: 42 },
      { dietaryNotes: "x".repeat(501) },
      { name: 42 },
    ].map((changes) => ({
      stage: "details",
      schemaVersion: 2,
      guests: [{ ...detailsReply.guests[0], ...changes }],
    })),
    {
      stage: "rsvp",
      guests: [{ ...detailsReply.guests[0], attendance: "declining" }],
    },
  ]) {
    assert.equal(
      srv.saveReply({
        ...earlyEditRequest,
        etag: earlyEdit.etag,
        reply: invalid,
      }).status,
      400,
    );
  }
  assert.equal(rows.length, unchangedRows);
  const cachedRequest = {
    ...earlyEditRequest,
    requestId: "0b".repeat(16),
    etag: earlyEdit.etag,
    reply: {
      guests: detailsReply.guests.toReversed().map(({ name }) => ({
        name,
        attendance: "attending",
        dietaryNotes: "",
      })),
    },
  };
  const cachedReply = srv.saveReply(cachedRequest);
  assert.equal(cachedReply.status, 200);
  assert.equal(cachedReply.reply.stage, "details");
  assert.equal(cachedReply.reply.schemaVersion, 2);
  assert.deepEqual(
    Array.from(cachedReply.reply.guests, (guest) => guest.hotelNeeded),
    ["no", "yes", "yes"],
  );
  assert.equal(rows.at(-1)[16], "details");
  assert.equal(mails.at(-1).subject, "Updated wedding guest details");
  assert.equal(rows.at(-1)[4], "");
  assert.ok(rows.at(-1)[19].includes("Unavailable guest — Likely to attend"));
  const afterCachedMail = mails.length;
  const afterCachedRows = rows.length;
  assert.equal(srv.saveReply(cachedRequest).etag, cachedReply.etag);
  assert.equal(rows.length, afterCachedRows);
  assert.equal(mails.length, afterCachedMail);
  const formalReply = srv.saveReply({
    ...earlyEditRequest,
    requestId: "0d".repeat(16),
    etag: cachedReply.etag,
    reply: { ...cachedReply.reply, stage: "rsvp" },
  });
  assert.equal(formalReply.status, 200);
  assert.equal(formalReply.reply.stage, "rsvp");
  assert.equal(rows.at(-1)[16], "rsvp");
  assert.equal(rows.at(-1)[19], "");
  assert.equal(mails.at(-1).subject, "Updated wedding RSVP");
  assert.ok(rows.at(-1)[4].includes("Unavailable guest"));
  assert.equal(JSON.parse(earlyRow[10]).guests[0].meal, "vegan");
  const duplicateReply = srv.saveReply({
    ...earlyEditRequest,
    requestId: "0c".repeat(16),
    etag: formalReply.etag,
    reply: {
      stage: "details",
      schemaVersion: 2,
      contact: detailsReply.contact,
      guests: [
        { name: "<Early guest>", attendance: "attending" },
        { name: "<Early guest>", attendance: "unsure" },
      ],
    },
  });
  assert.equal(duplicateReply.status, 200);
  assert.ok(
    duplicateReply.reply.guests.every(
      (guest) => guest.hotelNeeded === undefined,
    ),
  );

  const viewFormula = (lastColumn) =>
    `=IFERROR(SORTN(SORT(FILTER('RSVP history'!A2:${lastColumn},'RSVP history'!B2:B<>""),1,FALSE),9^9,2,2,TRUE),"")`;
  function currentView(width) {
    const values = [
      rows[0].slice(0, width),
      ["Saved timestamp", "Existing household"],
      ["Older timestamp", "Another household"],
    ];
    const formulas = new Map([["2:1", viewFormula(width === 13 ? "M" : "P")]]);
    const writes = [];
    return {
      values,
      formulas,
      writes,
      getMaxColumns: () => 26,
      getLastRow: () => values.length,
      getRange(r, c, n = 1, m = 1) {
        if (r === "A2") {
          r = 2;
          c = 1;
        }
        return {
          getFormula: () => formulas.get(`${r}:${c}`) || "",
          getValues: () =>
            Array.from({ length: n }, (_, i) =>
              Array.from(
                { length: m },
                (_, j) => values[r - 1 + i]?.[c - 1 + j] || "",
              ),
            ),
          isBlank: () =>
            Array.from({ length: n }, (_, i) =>
              Array.from(
                { length: m },
                (_, j) =>
                  !values[r - 1 + i]?.[c - 1 + j] &&
                  !formulas.has(`${r + i}:${c + j}`),
              ).every(Boolean),
            ).every(Boolean),
          setValues(next) {
            writes.push({ r, c, n, m });
            for (let i = 0; i < n; i++)
              for (let j = 0; j < m; j++)
                values[r - 1 + i][c - 1 + j] = next[i][j];
          },
          setFormula(next) {
            writes.push({ r, c, formula: next });
            formulas.set(`${r}:${c}`, next);
          },
        };
      },
    };
  }
  const beforeViewHistory = JSON.stringify(rows);
  const beforeViewProperties = [...properties];
  for (const width of [13, 16]) {
    currentSheet = currentView(width);
    const beforeBody = JSON.stringify(currentSheet.values.slice(1));
    const beforeHeaders = [...currentSheet.values[0]];
    assert.equal(srv.readReply({ token: detailsToken }).status, 200);
    assert.equal(currentSheet.formulas.get("2:1"), viewFormula("T"));
    assert.deepEqual(currentSheet.values[0], rows[0]);
    assert.deepEqual(currentSheet.values[0].slice(0, width), beforeHeaders);
    assert.equal(JSON.stringify(currentSheet.values.slice(1)), beforeBody);
    assert.deepEqual(currentSheet.writes, [
      { r: 1, c: width + 1, n: 1, m: 20 - width },
      { r: 2, c: 1, formula: viewFormula("T") },
    ]);
    // A second normal read must not touch the upgraded view.
    currentSheet.writes.length = 0;
    assert.equal(srv.readReply({ token: detailsToken }).status, 200);
    assert.deepEqual(currentSheet.writes, []);
  }
  // Retry after a partial header-only update does not overwrite those headers.
  currentSheet = currentView(16);
  currentSheet.values[0] = [...rows[0]];
  assert.equal(srv.readReply({ token: detailsToken }).status, 200);
  assert.deepEqual(currentSheet.writes, [
    { r: 2, c: 1, formula: viewFormula("T") },
  ]);
  const guardedCases = [
    (view) => view.formulas.set("2:1", "=CUSTOM_ORGANIZER_VIEW()"),
    (view) => {
      view.values[0][1] = "Organizer's custom heading";
    },
    (view) => {
      view.values[0][18] = "Organizer notes";
    },
    (view) => view.formulas.set("1:18", '=""'),
    (view) => {
      view.values[2][19] = "Organizer body note";
    },
    (view) => view.formulas.set("3:20", '=""'),
    (view) => {
      view.getMaxColumns = () => 16;
    },
  ];
  for (const customize of guardedCases) {
    currentSheet = currentView(13);
    customize(currentSheet);
    const beforeValues = JSON.stringify(currentSheet.values);
    const beforeFormulas = [...currentSheet.formulas];
    assert.equal(srv.readReply({ token: detailsToken }).status, 200);
    assert.deepEqual(currentSheet.writes, []);
    assert.equal(JSON.stringify(currentSheet.values), beforeValues);
    assert.deepEqual([...currentSheet.formulas], beforeFormulas);
  }
  assert.equal(JSON.stringify(rows), beforeViewHistory);
  assert.deepEqual([...properties], beforeViewProperties);

  // Older saved "unsure" hotel answers remain valid, readable, and preserved
  // by a current client that omits the field; only new UI choices are binary.
  const legacyHotelToken = "ef".repeat(32);
  const legacyHotel = srv.saveReply({
    token: legacyHotelToken,
    requestId: "ee".repeat(16),
    etag: srv.readReply({ token: legacyHotelToken }).etag,
    reply: {
      stage: "details",
      schemaVersion: 2,
      contact: detailsReply.contact,
      guests: [
        {
          name: "Legacy hotel guest",
          attendance: "unsure",
          hotelNeeded: "unsure",
        },
      ],
    },
  });
  assert.equal(legacyHotel.status, 200);
  assert.equal(rows.at(-1)[18], "'Legacy hotel guest — Not sure yet");
  assert.ok(mails.at(-2).body.includes("Legacy hotel guest — Not sure yet"));
  assert.ok(mails.at(-1).body.includes("Hotel preference: Not sure yet"));
  const retainedHotel = srv.saveReply({
    token: legacyHotelToken,
    requestId: "ef".repeat(16),
    etag: legacyHotel.etag,
    reply: { guests: [{ name: "Legacy hotel guest", attendance: "unsure" }] },
  });
  assert.equal(retainedHotel.status, 200);
  assert.equal(retainedHotel.reply.guests[0].hotelNeeded, "unsure");

  const contactToken = "10".repeat(32);
  let contactBase = srv.readReply({ token: contactToken });
  const contactReply = {
    stage: "details",
    schemaVersion: 2,
    contact: detailsReply.contact,
    guests: [{ name: "Contact guest", attendance: "unsure" }],
  };
  const saveContact = (contact, index) =>
    srv.saveReply({
      token: contactToken,
      requestId: index.toString(16).padStart(32, "0"),
      etag: contactBase.etag,
      reply: { ...contactReply, contact },
    });
  for (const contact of [
    undefined,
    {},
    { ...detailsReply.contact, email: "" },
    { ...detailsReply.contact, email: "not-an-email" },
    { ...detailsReply.contact, phone: "" },
    { ...detailsReply.contact, phone: "12" },
    { ...detailsReply.contact, phone: "1234567890123456" },
    { ...detailsReply.contact, phone: "+44 CALL ME" },
    { ...detailsReply.contact, phone: "1234+56789" },
    { ...detailsReply.contact, phone: "020\n79460958" },
    ...[
      undefined,
      null,
      [],
      "123 Unstructured Lane",
      { ...detailsReply.contact.address, country: "XX" },
      { ...detailsReply.contact.address, street: "" },
      { ...detailsReply.contact.address, city: "" },
      { ...detailsReply.contact.address, region: "" },
      { ...detailsReply.contact.address, postalCode: "" },
      { ...detailsReply.contact.address, postalCode: "ABCDE" },
      { ...detailsReply.contact.address, city: "Albany\nInjected" },
      { ...detailsReply.contact.address, street: 123 },
    ].map((address) => ({ ...detailsReply.contact, address })),
  ]) {
    assert.equal(saveContact(contact, 100).status, 400);
  }
  const addressCases = [
    detailsReply.contact.address,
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
  for (const [index, address] of addressCases.entries()) {
    const result = saveContact(
      {
        ...detailsReply.contact,
        address,
        mailingAddress: "UNTRUSTED ADDRESS STRING",
      },
      101 + index,
    );
    assert.equal(result.status, 200);
    assert.equal(
      result.reply.contact.address.postalCode,
      address.postalCode.toUpperCase(),
    );
    assert.ok(result.reply.contact.mailingAddress.includes(address.street));
    assert.ok(!result.reply.contact.mailingAddress.includes("UNTRUSTED"));
    assert.equal(
      JSON.parse(rows.at(-1)[10]).contact.mailingAddress,
      result.reply.contact.mailingAddress,
    );
    contactBase = result;
  }
  for (const [index, phone] of [
    "+44 20 7946 0958",
    "020 7946 0958",
    "0044 20 7946 0958",
    "+91 98765 43210",
    "+1 (202) 555-0134 ext. 12",
    "8888",
  ].entries()) {
    const result = saveContact(
      {
        ...detailsReply.contact,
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
            : detailsReply.contact.address,
      },
      110 + index,
    );
    assert.equal(result.status, 200);
    assert.equal(result.reply.contact.phone, phone);
    if (phone === "8888")
      assert.equal(result.reply.contact.address.country, "NU");
    contactBase = result;
  }

  // Old details snapshots remain readable; only a new write must complete
  // required contact. The old row is retained byte-for-byte in history.
  const incompleteToken = "11".repeat(32);
  const incompleteReply = {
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
  const incompleteKey = createHash("sha256")
    .update(incompleteToken)
    .digest("hex");
  srv.appendRevision_(
    sheet,
    incompleteKey,
    1,
    "12".repeat(16),
    incompleteReply,
    null,
  );
  const originalRow = JSON.stringify(rows.at(-1));
  const originalRowIndex = rows.length - 1;
  const incompleteBase = srv.readReply({ token: incompleteToken });
  assert.deepEqual(
    JSON.parse(JSON.stringify(incompleteBase.reply)),
    incompleteReply,
  );
  assert.equal(
    srv.saveReply({
      token: incompleteToken,
      requestId: "13".repeat(16),
      etag: incompleteBase.etag,
      reply: { ...incompleteReply, schemaVersion: 2 },
    }).status,
    400,
  );
  const completed = srv.saveReply({
    token: incompleteToken,
    requestId: "13".repeat(16),
    etag: incompleteBase.etag,
    reply: {
      ...incompleteReply,
      schemaVersion: 2,
      contact: detailsReply.contact,
    },
  });
  assert.equal(completed.status, 200);
  assert.equal(JSON.stringify(rows[originalRowIndex]), originalRow);

  const legacyClientToken = "14".repeat(32);
  let legacyClientBase = srv.readReply({ token: legacyClientToken });
  const legacyClientReply = {
    stage: "details",
    guests: [{ name: "Cached guest", attendance: "unsure", dietaryNotes: "" }],
  };
  let requestNumber = 200;
  const saveLegacyClient = (reply) =>
    srv.saveReply({
      token: legacyClientToken,
      etag: legacyClientBase.etag,
      requestId: (requestNumber++).toString(16).padStart(32, "0"),
      reply,
    });
  legacyClientBase = saveLegacyClient(legacyClientReply);
  assert.equal(legacyClientBase.status, 200);
  assert.equal(legacyClientBase.reply.schemaVersion, undefined);
  assert.equal(legacyClientBase.reply.contact.mailingAddress, "");
  for (const schemaVersion of [null, 0, 1, 3, "2"])
    assert.equal(
      saveLegacyClient({ ...legacyClientReply, schemaVersion }).status,
      400,
    );
  assert.equal(
    saveLegacyClient({ ...legacyClientReply, schemaVersion: 2 }).status,
    400,
  );
  legacyClientBase = saveLegacyClient({
    ...legacyClientReply,
    schemaVersion: 2,
    contact: detailsReply.contact,
  });
  assert.equal(legacyClientBase.status, 200);
  assert.equal(legacyClientBase.reply.schemaVersion, 2);
  assert.equal(
    saveLegacyClient({ ...legacyClientReply, contact: { email: "" } }).status,
    400,
  );
  legacyClientBase = saveLegacyClient(legacyClientReply);
  assert.equal(legacyClientBase.status, 200);
  assert.equal(legacyClientBase.reply.schemaVersion, 2);
  assert.equal(legacyClientBase.reply.contact.address.country, "US");
  const privateToken = "15".repeat(32);
  const privateReply = srv.saveReply({
    token: privateToken,
    etag: srv.readReply({ token: privateToken }).etag,
    requestId: "16".repeat(16),
    reply: {
      stage: "rsvp",
      schemaVersion: 2,
      guests: [
        { name: "Private guest", attendance: "attending", dietaryNotes: "" },
      ],
    },
  });
  assert.equal(privateReply.status, 200);
  assert.equal(privateReply.reply.schemaVersion, 2);
  assert.equal(privateReply.reply.contact.email, "");
  assert.equal(privateReply.reply.contact.phone, "");
  assert.equal(privateReply.reply.contact.mailingAddress, "");

  const decliningToken = "17".repeat(32);
  let decliningBase = srv.readReply({ token: decliningToken });
  const allDecline = {
    stage: "details",
    schemaVersion: 2,
    guests: [
      { name: "Declining guest", attendance: "declining", dietaryNotes: "" },
      { name: "Second guest", attendance: "declining", dietaryNotes: "" },
    ],
  };
  const saveDeclining = (reply) =>
    srv.saveReply({
      token: decliningToken,
      etag: decliningBase.etag,
      requestId: (requestNumber++).toString(16).padStart(32, "0"),
      reply,
    });
  decliningBase = saveDeclining(allDecline);
  assert.equal(decliningBase.status, 200);
  decliningBase = saveDeclining({
    ...allDecline,
    contact: {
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
    },
  });
  assert.equal(decliningBase.status, 200);
  assert.equal(decliningBase.reply.contact.address, undefined);
  assert.equal(decliningBase.reply.contact.email, "");
  const countryOnly = {
    country: "US",
    street: "",
    city: "",
    region: "",
    postalCode: "",
  };
  decliningBase = saveDeclining({
    ...allDecline,
    contact: { email: "", phone: "", mailingAddress: "", address: countryOnly },
  });
  assert.equal(decliningBase.status, 200);
  assert.equal(decliningBase.reply.contact.address, undefined);
  for (const contact of [
    { email: "invalid" },
    { phone: "12" },
    { phone: "+44 CALL ME" },
    { address: { country: "US", street: "Incomplete address" } },
    { address: { country: 123 } },
  ]) {
    assert.equal(saveDeclining({ ...allDecline, contact }).status, 400);
  }
  for (const attendance of ["attending", "unsure"]) {
    assert.equal(
      saveDeclining({
        ...allDecline,
        guests: [{ ...allDecline.guests[0], attendance }],
        contact: { ...detailsReply.contact, address: countryOnly },
      }).status,
      400,
    );
    assert.equal(
      saveDeclining({
        guests: [{ ...allDecline.guests[0], attendance }, allDecline.guests[1]],
      }).status,
      400,
    );
  }
  decliningBase = saveDeclining({
    ...allDecline,
    contact: detailsReply.contact,
  });
  assert.equal(decliningBase.status, 200);
  decliningBase = saveDeclining({ guests: allDecline.guests });
  assert.equal(decliningBase.status, 200);
  assert.equal(decliningBase.reply.contact.address.country, "US");
});
