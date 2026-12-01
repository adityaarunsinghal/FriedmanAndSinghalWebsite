import { test } from "bun:test";
import assert from "node:assert/strict";
import { replyCache } from "../src/rsvp-cache.ts";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("warming and opening share one read and retain the confirmed result", async () => {
  const response = deferred();
  let reads = 0;
  const cache = replyCache(() => {
    reads++;
    return response.promise;
  });
  const warm = cache.refresh();
  const open = cache.refresh();
  assert.equal(warm, open);
  assert.equal(reads, 1);
  const result = { etag: '"1"', reply: { name: "Confirmed guest" } };
  response.resolve(result);
  assert.equal(await open, result);
  assert.equal(cache.current, result);
  assert.equal(cache.fresh, true);
});

test("an older read cannot replace a later successful save", async () => {
  const response = deferred();
  const cache = replyCache(() => response.promise);
  const abandoned = cache.refresh();
  cache.invalidateRead();
  const saved = { etag: '"2"', reply: { name: "Saved guest" } };
  cache.confirm(saved);
  response.resolve({ etag: '"1"', reply: { name: "Old guest" } });
  assert.equal(await abandoned, undefined);
  assert.equal(cache.current, saved);
});

test("failure preserves confirmed cache and the next read can retry", async () => {
  let reads = 0;
  const cache = replyCache(async () => {
    if (++reads === 1) throw new Error("Connection lost");
    return { etag: '"2"', reply: null };
  }, 0);
  const previous = { etag: '"1"', reply: null };
  cache.confirm(previous);
  assert.equal(cache.fresh, false);
  await assert.rejects(cache.refresh(), /Connection lost/);
  assert.equal(cache.current, previous);
  assert.deepEqual(await cache.refresh(), { etag: '"2"', reply: null });
});

test("a fresh read after save supersedes an abandoned read independently", async () => {
  const oldResponse = deferred();
  const newResponse = deferred();
  let reads = 0;
  const cache = replyCache(() =>
    ++reads === 1 ? oldResponse.promise : newResponse.promise,
  );
  const oldRead = cache.refresh();
  cache.invalidateRead();
  const newRead = cache.refresh();
  oldResponse.resolve({ etag: '"1"', reply: null });
  assert.equal(await oldRead, undefined);
  assert.equal(cache.refresh(), newRead);
  const latest = { etag: '"3"', reply: null };
  newResponse.resolve(latest);
  assert.equal(await newRead, latest);
  assert.equal(cache.current, latest);
});
