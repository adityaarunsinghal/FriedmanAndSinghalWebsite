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
});
