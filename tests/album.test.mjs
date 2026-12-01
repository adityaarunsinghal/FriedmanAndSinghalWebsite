import { test } from "bun:test";
import assert from "node:assert/strict";
import { createAlbumNavigation } from "../src/album.ts";

function album() {
  const loads = [];
  const shown = [];
  const failed = [];
  const navigation = createAlbumNavigation({
    length: 30,
    load(index) {
      return new Promise((resolve, reject) => {
        loads.push({ index, resolve, reject });
      });
    },
    show(index, image) {
      shown.push({ index, image });
    },
    pending() {},
    failed(index) {
      failed.push(index);
    },
  });
  return { navigation, loads, shown, failed };
}

test("keeps the current photo and metadata until the requested image is ready", async () => {
  const { navigation, loads, shown } = album();
  const next = navigation.turn(1);
  assert.deepEqual(shown, []);
  loads[0].resolve("decoded image");
  await next;
  assert.deepEqual(shown, [{ index: 1, image: "decoded image" }]);
});

test("rapid next and previous use the latest intended page and ignore stale loads", async () => {
  const { navigation, loads, shown, failed } = album();
  const first = navigation.turn(1);
  const second = navigation.turn(1);
  const third = navigation.turn(-1);
  assert.deepEqual(
    loads.map((load) => load.index),
    [1, 2, 1],
  );
  loads[2].resolve("latest");
  await third;
  loads[0].resolve("stale");
  loads[1].reject(new Error("stale failure"));
  await Promise.all([first, second]);
  assert.deepEqual(shown, [{ index: 1, image: "latest" }]);
  assert.deepEqual(failed, []);
});

test("a failed photo retains the displayed page and can be retried", async () => {
  const { navigation, loads, shown, failed } = album();
  const initial = navigation.select(4);
  loads[0].resolve("current");
  await initial;
  const next = navigation.turn(1);
  loads[1].reject(new Error("offline"));
  await next;
  assert.deepEqual(shown, [{ index: 4, image: "current" }]);
  assert.deepEqual(failed, [5]);
  const retry = navigation.select(5);
  loads[2].resolve("retried");
  await retry;
  assert.deepEqual(shown.at(-1), { index: 5, image: "retried" });
});

test("picker selection replaces pending navigation and previous wraps around", async () => {
  const { navigation, loads, shown } = album();
  const previous = navigation.turn(-1);
  const picker = navigation.select(12);
  assert.deepEqual(
    loads.map((load) => load.index),
    [29, 12],
  );
  loads[1].resolve("picked");
  await picker;
  loads[0].resolve("stale");
  await previous;
  assert.deepEqual(shown, [{ index: 12, image: "picked" }]);
});
