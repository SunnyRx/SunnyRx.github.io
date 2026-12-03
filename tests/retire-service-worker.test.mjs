import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const script = await readFile(
  new URL("../public/sw.js", import.meta.url),
  "utf8",
);

async function activate(
  scope,
  names,
  {
    failOnKeys = false,
    failOnDelete = false,
    failOnUnregister = false,
    failOnMatchAll = false,
    clients = [],
  } = {},
) {
  const handlers = {};
  const deleted = [];
  const navigated = [];
  let unregistered = false;
  const self = {
    registration: {
      scope,
      unregister: async () => {
        if (failOnUnregister) throw new Error("unregister failed");
        unregistered = true;
      },
    },
    clients: {
      matchAll: async () => {
        if (failOnMatchAll) throw new Error("client lookup failed");
        return clients.map((client) => ({
          url: client.url,
          navigate: async (url) => {
            navigated.push(url);
            return client.navigate?.(url);
          },
        }));
      },
    },
    addEventListener: (name, handler) => {
      handlers[name] = handler;
    },
  };
  const caches = {
    keys: async () => {
      if (failOnKeys) throw new Error("cache storage unavailable");
      return names;
    },
    delete: async (name) => {
      deleted.push(name);
      if (failOnDelete) throw new Error("cache deletion failed");
    },
  };
  vm.runInNewContext(script, { self, caches, URL });
  let pending;
  handlers.activate({
    waitUntil: (promise) => {
      pending = promise;
    },
  });
  await pending;
  return { deleted: deleted.sort(), navigated, unregistered };
}

test("root worker removes only root-scoped and historical blog caches", async () => {
  const names = [
    "main-%2F-precache-v2",
    "main-%2F-runtime-v1",
    "main-precache-then-runtime",
    "main-precache-v1",
    "main-runtime",
    "main-%2Fother%2F-runtime-v2",
    "other-application",
    "main-foreign",
    "workbox-precache-v2",
  ];
  const result = await activate("https://example.com/", names);
  assert.deepEqual(result.deleted, [
    "main-%2F-precache-v2",
    "main-%2F-runtime-v1",
    "main-precache-then-runtime",
    "main-precache-v1",
    "main-runtime",
  ].sort());
  assert.equal(result.unregistered, true);
});

test("subpath worker preserves unscoped legacy and other scope caches", async () => {
  const names = [
    "main-%2Fblog%2F-runtime-v2",
    "main-%2F-precache-v2",
    "main-runtime",
    "other-application",
  ];
  const result = await activate("https://example.com/blog/", names);
  assert.deepEqual(result.deleted, ["main-%2Fblog%2F-runtime-v2"]);
  assert.equal(result.unregistered, true);
});

test("deletes exactly the current scope namespace and root-only legacy names across generated scopes", async () => {
  const legacyRootCaches = [
    "main-precache-then-runtime",
    "main-precache-v1",
    "main-runtime",
  ];
  const segments = [
    "blog",
    "blogger",
    "archive",
    "x-y",
    "with space",
    "日本語",
    "%2F",
  ];
  const paths = ["/"];

  for (let i = 0; i < 48; i++) {
    const depth = 1 + (i % 3);
    const parts = Array.from(
      { length: depth },
      (_, j) => segments[(i * 3 + j * 5) % segments.length],
    );
    paths.push(`/${parts.join("/")}/`);
  }

  for (const path of new Set(paths)) {
    const scope = `https://example.com${path}`;
    const scopePath = new URL(scope).pathname;
    const namespace = `main-${encodeURIComponent(scopePath)}-`;
    const adjacentPath = `${scopePath}adjacent/`;
    const names = [
      `${namespace}precache-v2`,
      `${namespace}runtime-v1`,
      namespace.slice(0, -1),
      `main-${encodeURIComponent(adjacentPath)}-runtime-v2`,
      "other-application",
      ...legacyRootCaches,
      "main-runtime-extra",
    ];
    const expected = names
      .filter(
        (name) =>
          name.startsWith(namespace) ||
          (scopePath === "/" && legacyRootCaches.includes(name)),
      )
      .sort();

    const result = await activate(scope, names);
    assert.deepEqual(result.deleted, expected, `unexpected cache deletion for ${scope}`);
    assert.equal(result.unregistered, true);
  }
});

test("unregisters after cache enumeration or deletion failures", async () => {
  const names = ["main-%2F-precache-v2"];
  const keysFailure = await activate("https://example.com/", names, {
    failOnKeys: true,
  });
  assert.deepEqual(keysFailure.deleted, []);
  assert.equal(keysFailure.unregistered, true);

  const deletionFailure = await activate("https://example.com/", names, {
    failOnDelete: true,
  });
  assert.deepEqual(deletionFailure.deleted, names);
  assert.equal(deletionFailure.unregistered, true);
});

test("continues navigating clients when unregister or one navigation fails", async () => {
  let slowNavigationFinished = false;
  const clients = [
    {
      url: "https://example.com/first/",
      navigate: async () => {
        await new Promise((resolve) => setImmediate(resolve));
        slowNavigationFinished = true;
      },
    },
    {
      url: "https://example.com/second/",
      navigate: async () => {
        throw new Error("navigation failed");
      },
    },
  ];
  const result = await activate("https://example.com/", [], {
    failOnUnregister: true,
    clients,
  });

  assert.equal(result.unregistered, false);
  assert.equal(slowNavigationFinished, true);
  assert.deepEqual(result.navigated, clients.map((client) => client.url));
});

test("client lookup failure does not reject activation", async () => {
  const result = await activate("https://example.com/", [], {
    failOnMatchAll: true,
  });
  assert.equal(result.unregistered, true);
  assert.deepEqual(result.navigated, []);
});
