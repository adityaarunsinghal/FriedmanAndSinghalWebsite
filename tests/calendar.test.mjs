import { test } from "bun:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderSiteView } from "../scripts/site-views.mjs";

test("Google Calendar and the download share the same celebration weekend", () => {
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
  assert.equal(field("DTSTART"), "20270903T160000Z");
  assert.equal(field("DTEND"), "20270905T160000Z");
  assert.equal(
    url.searchParams.get("dates"),
    `${field("DTSTART")}/${field("DTEND")}`,
  );
  assert.doesNotMatch(calendar, /^DURATION:/m);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    dateStyle: "full",
    timeStyle: "short",
  });
  assert.equal(
    format.format(new Date("2027-09-03T16:00:00Z")),
    "Friday, September 3, 2027 at 12:00 PM",
  );
  assert.equal(
    format.format(new Date("2027-09-05T16:00:00Z")),
    "Sunday, September 5, 2027 at 12:00 PM",
  );
  assert.match(
    html,
    /id="calendar-download-link"[\s\S]*?href="\/private\/wedding-weekend\.ics"/,
  );
});

test("the public response calendar matches the private calendar without exposing the tentative arrival time", () => {
  const source = readFileSync(
    new URL("../index.html", import.meta.url),
    "utf8",
  );
  const publicHtml = renderSiteView(source, "public");
  assert.doesNotMatch(publicHtml, /4:00|200000Z/);
  assert.match(publicHtml, /<template id="response-calendar-options"/);
  const privateHtml = renderSiteView(source, "private");
  assert.match(privateHtml, /4:00/);
  assert.match(privateHtml, /id="google-calendar-link"/);
  assert.match(privateHtml, /id="calendar-download-link"/);
  assert.doesNotMatch(privateHtml, /id="response-calendar-options"/);
  const publicUrl = publicHtml.match(
    /data-calendar-provider="google"[\s\S]*?href="([^"]+)"/,
  )?.[1];
  const privateUrl = privateHtml.match(
    /id="google-calendar-link"[\s\S]*?href="([^"]+)"/,
  )?.[1];
  assert.ok(publicUrl);
  assert.equal(publicUrl, privateUrl);
});
