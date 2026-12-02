import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderSiteView } from "../scripts/site-views.mjs";

test("Google Calendar and the download share the same arrival event", () => {
  const html = renderSiteView(
    readFileSync(new URL("../index.html", import.meta.url), "utf8"),
    "private",
  );
  const calendar = readFileSync(
    new URL("../public/private/wedding-weekend.ics", import.meta.url),
    "utf8",
  ).replace(/\r?\n[ \t]/g, "");
  const field = (name) => {
    const match = calendar.match(new RegExp(`^${name}:(.+)$`, "m"));
    assert.ok(match, `Calendar is missing ${name}`);
    return match[1].trim().replaceAll("\\,", ",").replaceAll("\\n", "\n");
  };
  const googleLink = html.match(
    /id="google-calendar-link"[\s\S]*?href="([^"]+)"/,
  );
  assert.ok(googleLink);
  const url = new URL(googleLink[1].replaceAll("&amp;", "&"));
  assert.equal(url.origin, "https://calendar.google.com");
  assert.equal(url.pathname, "/calendar/render");
  assert.equal(url.searchParams.get("action"), "TEMPLATE");
  assert.equal(url.searchParams.get("text"), field("SUMMARY"));
  assert.equal(url.searchParams.get("location"), field("LOCATION"));
  assert.equal(url.searchParams.get("details"), field("DESCRIPTION"));
  assert.equal(url.searchParams.get("ctz"), "America/New_York");
  // An arrival reminder, not an invented end time for the celebration.
  assert.equal(field("DTSTART"), "20270904T200000Z");
  assert.equal(
    url.searchParams.get("dates"),
    `${field("DTSTART")}/${field("DTSTART")}`,
  );
  assert.doesNotMatch(calendar, /^DTEND:|^DURATION:/m);
  assert.equal(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      dateStyle: "full",
      timeStyle: "short",
    }).format(new Date("2027-09-04T20:00:00Z")),
    "Saturday, September 4, 2027 at 4:00 PM",
  );
  assert.match(
    html,
    /id="calendar-download-link"[\s\S]*?href="\/private\/wedding-weekend\.ics"/,
  );
});

test("the tentative arrival time and calendars stay in the planning view", () => {
  const source = readFileSync(
    new URL("../index.html", import.meta.url),
    "utf8",
  );
  const publicHtml = renderSiteView(source, "public");
  assert.doesNotMatch(
    publicHtml,
    /4:00|200000Z|google-calendar-link|calendar-download-link|wedding-weekend\.ics/,
  );
  const privateHtml = renderSiteView(source, "private");
  assert.match(privateHtml, /4:00/);
  assert.match(privateHtml, /id="google-calendar-link"/);
  assert.match(privateHtml, /id="calendar-download-link"/);
});
