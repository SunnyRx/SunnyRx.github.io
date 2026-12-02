import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const script = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");

async function activate(scope, names) {
  const handlers = {};
  const deleted = [];
  let unregistered = false;
  const self = {
    registration: { scope, unregister: async () => { unregistered = true; } },
    clients: { matchAll: async () => [] },
    addEventListener: (name, handler) => { handlers[name] = handler; },
  };
  const caches = {
    keys: async () => names,
    delete: async (name) => { deleted.push(name); },
  };
  vm.runInNewContext(script, { self, caches, URL });
  let pending;
  handlers.activate({ waitUntil: (promise) => { pending = promise; } });
  await pending;
  assert.equal(unregistered, true);
  return deleted.sort();
}

test("root worker removes only root-scoped and historical blog caches", async () => {
  const names = [
    "main-%2F-precache-v2", "main-%2F-runtime-v1", "main-precache-then-runtime",
    "main-precache-v1", "main-runtime", "main-%2Fother%2F-runtime-v2",
    "other-application", "main-foreign", "workbox-precache-v2",
  ];
  assert.deepEqual(await activate("https://example.com/", names), [
    "main-%2F-precache-v2", "main-%2F-runtime-v1", "main-precache-then-runtime",
    "main-precache-v1", "main-runtime",
  ].sort());
});

test("subpath worker preserves unscoped legacy and other scope caches", async () => {
  const names = ["main-%2Fblog%2F-runtime-v2", "main-%2F-precache-v2", "main-runtime", "other-application"];
  assert.deepEqual(await activate("https://example.com/blog/", names), ["main-%2Fblog%2F-runtime-v2"]);
});
