import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
	createLatestSearch,
	createSearchSession,
} from "../src/utils/latest-search.mjs";

const searchComponent = await readFile(
	new URL("../src/components/Search.svelte", import.meta.url),
	"utf8",
);

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}

function flushMicrotasks() {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

function createFakeDocument() {
	const listeners = new Map();
	const body = { id: "body" };
	const doc = {
		body,
		activeElement: body,
		addEventListener(type, listener) {
			if (!listeners.has(type)) listeners.set(type, new Set());
			listeners.get(type).add(listener);
		},
		removeEventListener(type, listener) {
			listeners.get(type)?.delete(listener);
		},
		dispatch(type, event = {}) {
			for (const listener of [...(listeners.get(type) ?? [])]) {
				listener(event);
			}
		},
		listenerCount(type) {
			return listeners.get(type)?.size ?? 0;
		},
	};
	return doc;
}

function createFakeElement(
	initialClasses = [],
	{ doc = null, tagName = "DIV", onFocus } = {},
) {
	const classes = new Set(initialClasses);
	const children = new Set();
	const observers = new Set();
	const attributes = new Map();
	const notifyClassChange = () => {
		for (const callback of observers) callback();
	};
	const el = {
		tagName,
		inert: false,
		classList: {
			add(name) {
				const had = classes.has(name);
				classes.add(name);
				if (!had) notifyClassChange();
			},
			remove(name) {
				const had = classes.has(name);
				classes.delete(name);
				if (had) notifyClassChange();
			},
			contains(name) {
				return classes.has(name);
			},
		},
		setAttribute(name, value) {
			attributes.set(name, String(value));
			if (name === "inert") el.inert = true;
		},
		removeAttribute(name) {
			attributes.delete(name);
			if (name === "inert") el.inert = false;
		},
		hasAttribute(name) {
			return attributes.has(name);
		},
		focus() {
			if (doc) doc.activeElement = el;
			onFocus?.();
		},
		querySelector(selector) {
			if (selector === "input") {
				for (const child of children) {
					if (child?.tagName === "INPUT") return child;
				}
			}
			return null;
		},
		contains(node) {
			return children.has(node);
		},
		addChild(node) {
			children.add(node);
		},
		_registerObserver(callback) {
			observers.add(callback);
		},
		_unregisterObserver(callback) {
			observers.delete(callback);
		},
		observerCount() {
			return observers.size;
		},
	};
	return el;
}

function createFakeMutationObserverClass({ asyncDelivery = false } = {}) {
	return class FakeMutationObserver {
		constructor(callback) {
			this.callback = callback;
			this.target = null;
			this.disconnected = false;
			this.pending = false;
			this.listener = () => {
				if (!asyncDelivery) {
					this.callback();
					return;
				}
				if (this.pending) return;
				this.pending = true;
				queueMicrotask(() => {
					this.pending = false;
					if (!this.disconnected) this.callback();
				});
			};
		}
		observe(target) {
			this.target = target;
			this.disconnected = false;
			target._registerObserver(this.listener);
		}
		disconnect() {
			this.disconnected = true;
			this.target?._unregisterObserver(this.listener);
			this.target = null;
		}
	};
}

function createFakeMediaQueryList(initialMatches = true) {
	const listeners = new Set();
	const mql = {
		media: "(min-width: 1024px)",
		matches: initialMatches,
		addEventListener(type, listener) {
			if (type === "change") listeners.add(listener);
		},
		removeEventListener(type, listener) {
			if (type === "change") listeners.delete(listener);
		},
		listenerCount() {
			return listeners.size;
		},
		setMatches(nextMatches) {
			mql.matches = nextMatches;
			for (const listener of [...listeners]) {
				listener({ matches: nextMatches, media: mql.media });
			}
		},
	};
	return mql;
}

function createHarness({
	isProd = true,
	isDev = false,
	pagefind,
	initialDesktopViewport = true,
	asyncMutationObserver = false,
} = {}) {
	const doc = createFakeDocument();
	const panel = createFakeElement(["float-panel", "float-panel-closed"], {
		doc,
	});
	const searchBar = createFakeElement([], { doc });
	const searchSwitch = createFakeElement([], { doc, tagName: "BUTTON" });
	let sessionRef = null;
	const desktopInput = createFakeElement([], {
		doc,
		tagName: "INPUT",
		onFocus: () => {
			void sessionRef?.handleDesktopFocus();
		},
	});
	const mobileInput = createFakeElement([], { doc, tagName: "INPUT" });
	searchBar.addChild(desktopInput);
	panel.addChild(mobileInput);

	const timers = new Map();
	let nextTimerId = 1;
	const setTimeoutFn = (fn) => {
		const id = nextTimerId++;
		timers.set(id, fn);
		return id;
	};
	const clearTimeoutFn = (id) => {
		timers.delete(id);
	};

	let currentPagefind = pagefind;
	const state = {
		results: [],
		isSearching: false,
		errors: [],
		warnings: [],
		logs: [],
	};

	const session = createSearchSession({
		isProd,
		isDev,
		devResults: [{ url: "/", meta: { title: "Dev" }, excerpt: "dev" }],
		getPagefind: () => currentPagefind,
		onResults: (results) => {
			state.results = results;
		},
		onSearching: (searching) => {
			state.isSearching = searching;
		},
		onError: (error) => {
			state.errors.push(error);
		},
		onWarn: (message) => {
			state.warnings.push(message);
		},
		onLog: (...args) => {
			state.logs.push(args);
		},
	});

	sessionRef = session;
	const mediaQueryList = createFakeMediaQueryList(initialDesktopViewport);
	const unmount = session.mount({
		doc,
		panel,
		searchBar,
		searchSwitch,
		MutationObserverCtor: createFakeMutationObserverClass({
			asyncDelivery: asyncMutationObserver,
		}),
		setTimeoutFn,
		clearTimeoutFn,
		matchMediaFn: () => mediaQueryList,
	});

	return {
		doc,
		panel,
		searchBar,
		searchSwitch,
		desktopInput,
		mobileInput,
		timers,
		state,
		session,
		mediaQueryList,
		unmount,
		setPagefind(nextPagefind) {
			currentPagefind = nextPagefind;
		},
		setDesktopViewport(matches) {
			mediaQueryList.setMatches(matches);
		},
		isPanelOpen() {
			return !panel.classList.contains("float-panel-closed");
		},
	};
}

function createState() {
	return {
		results: [],
		isSearching: false,
		panelOpen: false,
		error: null,
	};
}

function runSearch(runner, state, keyword, performSearch) {
	return runner(keyword, performSearch, {
		onResults(results) {
			state.results = results;
			state.panelOpen = results.length > 0;
		},
		onError(error) {
			state.error = error;
		},
		onSearching(isSearching) {
			state.isSearching = isSearching;
		},
	});
}

test("an older successful request cannot overwrite the latest results", async () => {
	const runner = createLatestSearch();
	const state = createState();
	const oldRequest = deferred();
	const newRequest = deferred();

	const oldSearch = runSearch(runner, state, "old", () => oldRequest.promise);
	const newSearch = runSearch(runner, state, "new", () => newRequest.promise);
	newRequest.resolve(["new result"]);
	await newSearch;
	oldRequest.resolve(["old result"]);
	await oldSearch;

	assert.deepEqual(state.results, ["new result"]);
	assert.equal(state.panelOpen, true);
	assert.equal(state.isSearching, false);
});

test("clearing the keyword clears state and invalidates an in-flight request", async () => {
	const runner = createLatestSearch();
	const state = createState();
	const oldRequest = deferred();
	const oldSearch = runSearch(runner, state, "old", () => oldRequest.promise);
	let clearedSearchWasCalled = false;

	await runSearch(runner, state, "", async () => {
		clearedSearchWasCalled = true;
		return ["should not run"];
	});
	assert.deepEqual(state.results, []);
	assert.equal(state.panelOpen, false);
	assert.equal(state.isSearching, false);
	assert.equal(clearedSearchWasCalled, false);

	oldRequest.resolve(["stale result"]);
	await oldSearch;
	assert.deepEqual(state.results, []);
	assert.equal(state.panelOpen, false);
	assert.equal(state.isSearching, false);
});

test("an older rejected request cannot clear a newer result", async () => {
	const runner = createLatestSearch();
	const state = createState();
	const oldRequest = deferred();
	const newRequest = deferred();

	const oldSearch = runSearch(runner, state, "old", () => oldRequest.promise);
	const newSearch = runSearch(runner, state, "new", () => newRequest.promise);
	newRequest.resolve(["new result"]);
	await newSearch;
	oldRequest.reject(new Error("stale failure"));
	await oldSearch;

	assert.deepEqual(state.results, ["new result"]);
	assert.equal(state.panelOpen, true);
	assert.equal(state.error, null);
	assert.equal(state.isSearching, false);
});

test("Search.svelte wires DOM refs, input/focus/toggle handlers, and mount cleanup without dual reactive blocks", async () => {
	assert.match(searchComponent, /createSearchSession<SearchResult>\(/);
	assert.match(searchComponent, /id="search-bar"\s+bind:this=\{searchBarEl\}/);
	assert.match(
		searchComponent,
		/bind:this=\{searchSwitchEl\}[\s\S]*?id="search-switch"/,
	);
	assert.match(searchComponent, /id="search-panel"\s+bind:this=\{panelEl\}/);
	assert.match(
		searchComponent,
		/bind:value=\{keywordDesktop\}[\s\S]*?on:input=\{\(event\) => session\.handleInput\(event\.currentTarget\.value, true\)\}[\s\S]*?on:focus=\{\(\) => session\.handleDesktopFocus\(\)\}/,
	);
	assert.match(
		searchComponent,
		/bind:value=\{keywordMobile\}[\s\S]*?on:input=\{\(event\) => session\.handleInput\(event\.currentTarget\.value, false\)\}/,
	);
	assert.match(searchComponent, /onMount\(\(\) =>\s*session\.mount\(\{/);
	assert.doesNotMatch(searchComponent, /^\$:/m);

	try {
		const { parse } = await import("svelte/compiler");
		const ast = parse(searchComponent, { filename: "Search.svelte" });
		const reactiveStatements = ast.instance.content.body.filter(
			(statement) =>
				statement.type === "LabeledStatement" && statement.label.name === "$",
		);
		assert.equal(reactiveStatements.length, 0);
	} catch (error) {
		if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
	}
});

test("pre-initialization desktop input runs on pagefindready without being cancelled by empty mobile input", async () => {
	const searchCalls = [];
	const req = deferred();
	const harness = createHarness();

	await harness.session.handleInput("astro", true);
	assert.deepEqual(searchCalls, []);
	assert.equal(harness.state.isSearching, false);

	harness.setPagefind({
		search(query) {
			searchCalls.push(query);
			return req.promise;
		},
	});
	harness.doc.dispatch("pagefindready");
	assert.deepEqual(searchCalls, ["astro"]);
	assert.equal(harness.state.isSearching, true);

	req.resolve({
		results: [
			{
				data: async () => ({
					url: "/astro",
					meta: { title: "Astro" },
					excerpt: "ok",
				}),
			},
		],
	});
	await flushMicrotasks();

	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/astro");
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.isSearching, false);
	harness.unmount();
});

test("initialization with both desktop and mobile inputs empty triggers no search and keeps panel closed", async () => {
	const searchCalls = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				searchCalls.push(query);
				return Promise.resolve({ results: [] });
			},
		},
	});

	harness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(searchCalls, []);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.state.isSearching, false);
	harness.unmount();
});

test("desktop click-outside while in-flight prevents late results from reopening panel, and refocusing searches again", async () => {
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Start search while panel is still closed, then click outside before response arrives.
	const firstSearch = harness.session.handleInput("astro", true);
	assert.equal(harness.state.isSearching, true);
	harness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(harness.state.isSearching, false);
	assert.equal(harness.isPanelOpen(), false);

	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/stale",
					meta: { title: "Stale" },
					excerpt: "stale",
				}),
			},
		],
	});
	await firstSearch;
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);

	// Refocusing desktop input runs a fresh search and opens the panel.
	const secondSearch = harness.session.handleDesktopFocus();
	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/fresh",
					meta: { title: "Fresh" },
					excerpt: "fresh",
				}),
			},
		],
	});
	await secondSearch;
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/fresh");
	assert.equal(harness.isPanelOpen(), true);
	harness.unmount();
});

for (const navigationEvent of [
	"swup:visit:start",
	"swup:link:self",
	"swup:link:anchor",
	"site:language-navigation",
]) {
	test(`${navigationEvent} dismisses desktop and mobile search results`, async () => {
		for (const isDesktop of [true, false]) {
			const result = { url: "/post/", meta: { title: "Post" }, excerpt: "" };
			const harness = createHarness({
				pagefind: {
					search: async () => ({ results: [{ data: async () => result }] }),
				},
			});
			harness.doc.dispatch("pagefindready");
			if (!isDesktop) harness.session.togglePanel();
			await harness.session.handleInput("astro", isDesktop);
			assert.deepEqual(harness.state.results, [result]);
			assert.equal(harness.isPanelOpen(), true);

			harness.doc.dispatch(navigationEvent);
			assert.equal(harness.isPanelOpen(), false);
			assert.deepEqual(harness.state.results, []);
			harness.unmount();
			assert.equal(harness.doc.listenerCount(navigationEvent), 0);
		}
	});
}

test("mobile close invalidates in-flight search and reopening refreshes results", async () => {
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Open mobile panel and type a query.
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), true);
	const firstSearch = harness.session.handleInput("fuwari", false);
	assert.equal(harness.state.isSearching, true);

	// Close mobile panel before response arrives.
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.state.isSearching, false);

	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/stale-mobile",
					meta: { title: "Stale" },
					excerpt: "s",
				}),
			},
		],
	});
	await firstSearch;
	assert.deepEqual(harness.state.results, []);

	// Reopening mobile panel triggers a fresh search for the retained mobile keyword.
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(requests.length, 2);
	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/fresh-mobile",
					meta: { title: "Fresh" },
					excerpt: "f",
				}),
			},
		],
	});
	await flushMicrotasks();
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/fresh-mobile");
	harness.unmount();
});

test("clearing active desktop or mobile input immediately clears results and ignores late responses", async () => {
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Desktop clear while in-flight
	const desktopPending = harness.session.handleInput("hello", true);
	await harness.session.handleInput("", true);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.state.isSearching, false);

	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/late-desktop",
					meta: { title: "Late" },
					excerpt: "l",
				}),
			},
		],
	});
	await desktopPending;
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);

	// Mobile clear while in-flight
	harness.session.togglePanel();
	const mobilePending = harness.session.handleInput("world", false);
	await harness.session.handleInput("", false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.state.isSearching, false);

	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/late-mobile",
					meta: { title: "Late" },
					excerpt: "l",
				}),
			},
		],
	});
	await mobilePending;
	assert.deepEqual(harness.state.results, []);
	harness.unmount();
});

test("external panel close via class mutation invalidates in-flight search", async () => {
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Open panel first, start search, then close externally without click event.
	harness.panel.classList.remove("float-panel-closed");
	const pending = harness.session.handleInput("blog", true);
	harness.panel.classList.add("float-panel-closed");
	assert.equal(harness.state.isSearching, false);

	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/late",
					meta: { title: "Late" },
					excerpt: "l",
				}),
			},
		],
	});
	await pending;
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);
	harness.unmount();
});

test("Pagefind load error and search failure are handled cleanly", async () => {
	const loadErrHarness = createHarness();
	loadErrHarness.doc.dispatch("pagefindloaderror");
	await loadErrHarness.session.handleInput("anything", true);
	assert.deepEqual(loadErrHarness.state.results, []);
	assert.equal(loadErrHarness.isPanelOpen(), false);
	assert.equal(loadErrHarness.state.errors.length, 1);
	loadErrHarness.unmount();

	const searchErrHarness = createHarness({
		pagefind: {
			search() {
				return Promise.reject(new Error("boom"));
			},
		},
	});
	searchErrHarness.doc.dispatch("pagefindready");
	await searchErrHarness.session.handleInput("anything", true);
	assert.deepEqual(searchErrHarness.state.results, []);
	assert.equal(searchErrHarness.isPanelOpen(), false);
	assert.equal(searchErrHarness.state.isSearching, false);
	assert.equal(searchErrHarness.state.errors.length, 1);
	searchErrHarness.unmount();
});

test("unmounting cleans up listeners, timers, observers, and prevents old instance from affecting a new instance", async () => {
	const oldReq = deferred();
	const first = createHarness({
		pagefind: {
			search() {
				return oldReq.promise;
			},
		},
	});
	first.doc.dispatch("pagefindready");
	assert.equal(first.doc.listenerCount("click"), 1);
	assert.equal(first.panel.observerCount(), 1);
	assert.equal(first.timers.size, 1);

	const pending = first.session.handleInput("old-instance", true);
	first.unmount();

	assert.equal(first.doc.listenerCount("click"), 0);
	assert.equal(first.doc.listenerCount("pagefindready"), 0);
	assert.equal(first.doc.listenerCount("pagefindloaderror"), 0);
	assert.equal(first.panel.observerCount(), 0);
	assert.equal(first.timers.size, 0);

	// Mount a second independent instance while the old request resolves later.
	const second = createHarness({
		pagefind: {
			search() {
				return Promise.resolve({ results: [] });
			},
		},
	});
	second.doc.dispatch("pagefindready");

	oldReq.resolve({
		results: [
			{
				data: async () => ({
					url: "/ghost",
					meta: { title: "Ghost" },
					excerpt: "g",
				}),
			},
		],
	});
	await pending;

	assert.deepEqual(first.state.results, []);
	assert.equal(first.isPanelOpen(), false);
	assert.deepEqual(second.state.results, []);
	assert.equal(second.isPanelOpen(), false);
	second.unmount();
});

test("late pagefindready after fallback timeout refreshes pagefindLoaded and restores search", async () => {
	const searchCalls = [];
	const harness = createHarness();

	// Trigger 2s fallback timeout while window.pagefind is still undefined.
	assert.equal(harness.timers.size, 1);
	const [fallbackFn] = harness.timers.values();
	fallbackFn();

	await harness.session.handleInput("before-ready", true);
	assert.deepEqual(searchCalls, []);
	assert.deepEqual(harness.state.results, []);

	// Pagefind finishes loading later and dispatches pagefindready.
	harness.setPagefind({
		search(query) {
			searchCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: `/found/${query}`,
							meta: { title: query },
							excerpt: query,
						}),
					},
				],
			});
		},
	});
	harness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(searchCalls, ["before-ready"]);
	await harness.session.handleInput("after-ready", true);
	assert.deepEqual(searchCalls, ["before-ready", "after-ready"]);
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/found/after-ready");
	assert.equal(harness.isPanelOpen(), true);
	harness.unmount();
});

test("dismissing pre-init desktop input suppresses auto-search on late pagefindready until user refocuses", async () => {
	const searchCalls = [];
	const harness = createHarness();

	await harness.session.handleInput("astro", true);
	// User clicks outside before pagefindready arrives.
	harness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(harness.isPanelOpen(), false);

	harness.setPagefind({
		search(query) {
			searchCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: "/astro",
							meta: { title: "Astro" },
							excerpt: "astro",
						}),
					},
				],
			});
		},
	});
	harness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	// Late ready must not auto-search or reopen the dismissed panel.
	assert.deepEqual(searchCalls, []);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);

	// Refocusing desktop input runs the search normally and opens the panel.
	await harness.session.handleDesktopFocus();
	assert.deepEqual(searchCalls, ["astro"]);
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/astro");
	assert.equal(harness.isPanelOpen(), true);
	harness.unmount();
});

test("pre-init input survives 2s fallback timeout and auto-runs when pagefindready arrives", async () => {
	const searchCalls = [];
	const harness = createHarness();

	await harness.session.handleInput("slow-query", true);
	assert.deepEqual(searchCalls, []);

	// 2s fallback fires while Pagefind is still unavailable.
	const [fallbackFn] = harness.timers.values();
	fallbackFn();
	await flushMicrotasks();
	assert.deepEqual(searchCalls, []);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), false);

	// Real pagefindready arrives later; pending query runs automatically.
	harness.setPagefind({
		search(query) {
			searchCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: `/slow/${query}`,
							meta: { title: query },
							excerpt: query,
						}),
					},
				],
			});
		},
	});
	harness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(searchCalls, ["slow-query"]);
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/slow/slow-query");
	assert.equal(harness.isPanelOpen(), true);
	harness.unmount();
});

test("closing or clearing during slow load after fallback prevents late pagefindready from reopening panel", async () => {
	// Case 1: click outside after fallback, before pagefindready
	const closeCalls = [];
	const closeHarness = createHarness();
	await closeHarness.session.handleInput("dismissed-slow", true);
	const [closeFallback] = closeHarness.timers.values();
	closeFallback();
	await flushMicrotasks();

	closeHarness.doc.dispatch("click", { target: { id: "outside" } });
	closeHarness.setPagefind({
		search(query) {
			closeCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: "/no",
							meta: { title: "No" },
							excerpt: "no",
						}),
					},
				],
			});
		},
	});
	closeHarness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(closeCalls, []);
	assert.deepEqual(closeHarness.state.results, []);
	assert.equal(closeHarness.isPanelOpen(), false);
	closeHarness.unmount();

	// Case 2: clear input after fallback, before pagefindready
	const clearCalls = [];
	const clearHarness = createHarness();
	await clearHarness.session.handleInput("cleared-slow", true);
	const [clearFallback] = clearHarness.timers.values();
	clearFallback();
	await flushMicrotasks();

	await clearHarness.session.handleInput("", true);
	clearHarness.setPagefind({
		search(query) {
			clearCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: "/no",
							meta: { title: "No" },
							excerpt: "no",
						}),
					},
				],
			});
		},
	});
	clearHarness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(clearCalls, []);
	assert.deepEqual(clearHarness.state.results, []);
	assert.equal(clearHarness.isPanelOpen(), false);
	clearHarness.unmount();
});

test("closing desktop results and opening mobile search with empty query does not show stale desktop results", async () => {
	// Dev mode reproduction: desktop "astro" -> click outside -> open mobile with empty input
	const devHarness = createHarness({ isProd: false, isDev: true });
	await devHarness.session.handleInput("astro", true);
	assert.equal(devHarness.state.results.length, 1);
	assert.equal(devHarness.isPanelOpen(), true);

	devHarness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(devHarness.isPanelOpen(), false);
	assert.deepEqual(devHarness.state.results, []);

	devHarness.session.togglePanel();
	assert.equal(devHarness.isPanelOpen(), true);
	assert.deepEqual(devHarness.state.results, []);
	devHarness.unmount();

	// Prod mode reproduction: desktop "astro" -> external close -> open mobile with empty input
	const prodHarness = createHarness({
		pagefind: {
			search(query) {
				return Promise.resolve({
					results: [
						{
							data: async () => ({
								url: `/q/${query}`,
								meta: { title: query },
								excerpt: query,
							}),
						},
					],
				});
			},
		},
	});
	prodHarness.doc.dispatch("pagefindready");
	await prodHarness.session.handleInput("astro", true);
	assert.equal(prodHarness.state.results.length, 1);
	assert.equal(prodHarness.isPanelOpen(), true);

	prodHarness.panel.classList.add("float-panel-closed");
	assert.equal(prodHarness.isPanelOpen(), false);
	assert.deepEqual(prodHarness.state.results, []);

	prodHarness.session.togglePanel();
	assert.equal(prodHarness.isPanelOpen(), true);
	assert.deepEqual(prodHarness.state.results, []);
	prodHarness.unmount();
});

test("changing query immediately clears previous results so stale results cannot be clicked while in-flight", async () => {
	// Direct runner check
	const runner = createLatestSearch();
	const state = createState();
	const firstReq = deferred();
	const secondReq = deferred();

	const firstRun = runSearch(runner, state, "astro", () => firstReq.promise);
	firstReq.resolve(["astro-result"]);
	await firstRun;
	assert.deepEqual(state.results, ["astro-result"]);

	const secondRun = runSearch(runner, state, "svelte", () => secondReq.promise);
	assert.deepEqual(state.results, []);
	assert.equal(state.isSearching, true);
	secondReq.resolve(["svelte-result"]);
	await secondRun;
	assert.deepEqual(state.results, ["svelte-result"]);

	// Session check for both desktop and mobile
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Desktop query change
	const d1 = harness.session.handleInput("astro", true);
	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/astro",
					meta: { title: "astro" },
					excerpt: "astro",
				}),
			},
		],
	});
	await d1;
	assert.equal(harness.state.results[0].url, "/q/astro");
	assert.equal(harness.isPanelOpen(), true);

	const d2 = harness.session.handleInput("svelte", true);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.state.isSearching, true);

	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/svelte",
					meta: { title: "svelte" },
					excerpt: "svelte",
				}),
			},
		],
	});
	await d2;
	assert.equal(harness.state.results[0].url, "/q/svelte");
	assert.equal(harness.isPanelOpen(), true);

	// Close desktop, open mobile, search "fuwari", then change to "blog"
	harness.doc.dispatch("click", { target: { id: "outside" } });
	harness.session.togglePanel();
	const m1 = harness.session.handleInput("fuwari", false);
	requests[2].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/fuwari",
					meta: { title: "fuwari" },
					excerpt: "fuwari",
				}),
			},
		],
	});
	await m1;
	assert.equal(harness.state.results[0].url, "/q/fuwari");
	assert.equal(harness.isPanelOpen(), true);

	const m2 = harness.session.handleInput("blog", false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.isSearching, true);

	requests[3].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/blog",
					meta: { title: "blog" },
					excerpt: "blog",
				}),
			},
		],
	});
	await m2;
	assert.equal(harness.state.results[0].url, "/q/blog");
	harness.unmount();
});

test("opening mobile panel cancels in-flight desktop search and pending pre-init desktop query", async () => {
	// Case 1: in-flight desktop search cannot land after opening empty mobile panel
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	const pendingDesktop = harness.session.handleInput("astro", true);
	assert.equal(harness.isPanelOpen(), false);
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.isSearching, false);

	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/astro",
					meta: { title: "astro" },
					excerpt: "astro",
				}),
			},
		],
	});
	await pendingDesktop;
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.isPanelOpen(), true);
	harness.unmount();

	// Case 2: pre-init desktop input cannot auto-run into newly opened empty mobile panel on pagefindready
	const searchCalls = [];
	const preInitHarness = createHarness();
	await preInitHarness.session.handleInput("astro", true);
	preInitHarness.session.togglePanel();
	assert.equal(preInitHarness.isPanelOpen(), true);

	preInitHarness.setPagefind({
		search(query) {
			searchCalls.push(query);
			return Promise.resolve({
				results: [
					{
						data: async () => ({
							url: `/q/${query}`,
							meta: { title: query },
							excerpt: query,
						}),
					},
				],
			});
		},
	});
	preInitHarness.doc.dispatch("pagefindready");
	await flushMicrotasks();

	assert.deepEqual(searchCalls, []);
	assert.deepEqual(preInitHarness.state.results, []);
	assert.equal(preInitHarness.isPanelOpen(), true);
	preInitHarness.unmount();
});

test("whitespace-only query clears stale results and triggers no search", async () => {
	const devHarness = createHarness({ isProd: false, isDev: true });
	await devHarness.session.handleInput("astro", true);
	assert.equal(devHarness.state.results.length, 1);

	await devHarness.session.handleInput("   ", true);
	assert.deepEqual(devHarness.state.results, []);
	assert.equal(devHarness.isPanelOpen(), false);
	assert.equal(devHarness.state.isSearching, false);
	devHarness.unmount();
});

function createMulberry32(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

test("property: search invariants hold across deterministic desktop/mobile interleavings, out-of-order responses, close/reopen, and init timing", async () => {
	const keywords = ["", "   ", "astro", "fuwari", "svelte", "blog", "pagefind"];
	const totalSeeds = 120;
	const stepsPerSeed = 35;

	for (let seed = 1; seed <= totalSeeds; seed += 1) {
		const rand = createMulberry32(seed * 2654435761);
		const isDev = seed % 4 === 0;
		const isProd = !isDev;
		const pending = [];
		let pagefindInstalled = false;

		const makePagefind = () => ({
			search(query) {
				const searchDeferred = deferred();
				const dataDeferred = deferred();
				pending.push({ query, searchDeferred, dataDeferred });
				return searchDeferred.promise;
			},
		});

		const harness = createHarness({ isProd, isDev });
		let keywordDesktop = "";
		let keywordMobile = "";
		let activeSource = null;

		const assertInvariants = (stepInfo) => {
			const panelOpen = harness.isPanelOpen();
			const results = harness.state.results;

			if (!panelOpen) {
				assert.deepEqual(
					results,
					[],
					`seed=${seed} ${stepInfo}: closed panel must not retain results`,
				);
			}

			if (harness.state.isSearching && results.length > 0) {
				assert.equal(
					panelOpen,
					true,
					`seed=${seed} ${stepInfo}: in-flight visible results require open panel`,
				);
			}

			const activeKeyword =
				activeSource === "desktop"
					? keywordDesktop
					: activeSource === "mobile"
						? keywordMobile
						: "";
			const activeTrimmed = activeKeyword.trim();

			if (!activeTrimmed) {
				assert.deepEqual(
					results,
					[],
					`seed=${seed} ${stepInfo}: empty active query must not show results`,
				);
			}

			if (results.length > 0) {
				assert.equal(
					panelOpen,
					true,
					`seed=${seed} ${stepInfo}: non-empty results require open panel`,
				);
				assert.ok(
					activeSource === "desktop" || activeSource === "mobile",
					`seed=${seed} ${stepInfo}: non-empty results require active input source`,
				);
				if (isProd) {
					for (const item of results) {
						assert.equal(
							item.url,
							`/q/${activeKeyword}`,
							`seed=${seed} ${stepInfo}: visible result ${item.url} must match active query ${activeKeyword}`,
						);
					}
				}
			}
		};

		const settleOnePending = async (mode) => {
			if (pending.length === 0) return;
			const idx = Math.floor(rand() * pending.length);
			const [entry] = pending.splice(idx, 1);
			if (mode === "reject-search") {
				entry.searchDeferred.reject(new Error("search-fail"));
			} else if (mode === "reject-data") {
				entry.searchDeferred.resolve({
					results: [{ data: () => entry.dataDeferred.promise }],
				});
				await flushMicrotasks();
				entry.dataDeferred.reject(new Error("data-fail"));
			} else if (mode === "empty") {
				entry.searchDeferred.resolve({ results: [] });
			} else {
				entry.searchDeferred.resolve({
					results: [{ data: () => entry.dataDeferred.promise }],
				});
				await flushMicrotasks();
				entry.dataDeferred.resolve({
					url: `/q/${entry.query}`,
					meta: { title: entry.query },
					excerpt: entry.query,
				});
			}
			await flushMicrotasks();
		};

		for (let step = 0; step < stepsPerSeed; step += 1) {
			const roll = rand();
			let action = "";

			if (roll < 0.22) {
				const kw = keywords[Math.floor(rand() * keywords.length)];
				keywordDesktop = kw;
				activeSource = kw.trim() ? "desktop" : null;
				action = `desktopInput(${JSON.stringify(kw)})`;
				void harness.session.handleInput(kw, true);
				await flushMicrotasks();
			} else if (roll < 0.3) {
				activeSource = keywordDesktop.trim() ? "desktop" : null;
				action = "desktopFocus";
				void harness.session.handleDesktopFocus();
				await flushMicrotasks();
			} else if (roll < 0.46) {
				const wasOpen = harness.isPanelOpen();
				action = `togglePanel(wasOpen=${wasOpen})`;
				harness.session.togglePanel();
				activeSource = wasOpen ? null : "mobile";
				await flushMicrotasks();
			} else if (roll < 0.62 && harness.isPanelOpen()) {
				const kw = keywords[Math.floor(rand() * keywords.length)];
				keywordMobile = kw;
				activeSource = "mobile";
				action = `mobileInput(${JSON.stringify(kw)})`;
				void harness.session.handleInput(kw, false);
				await flushMicrotasks();
			} else if (roll < 0.7) {
				action = "clickOutside";
				harness.doc.dispatch("click", { target: { id: "outside" } });
				activeSource = null;
				await flushMicrotasks();
			} else if (roll < 0.74) {
				action = "externalClose";
				if (harness.isPanelOpen()) {
					harness.panel.classList.add("float-panel-closed");
					activeSource = null;
				}
				await flushMicrotasks();
			} else if (roll < 0.78) {
				const nextDesktop = !harness.mediaQueryList.matches;
				action = `viewportSwitch(desktop=${nextDesktop})`;
				harness.setDesktopViewport(nextDesktop);
				activeSource = null;
				await flushMicrotasks();
			} else if (roll < 0.88 && pending.length > 0) {
				const modes = [
					"resolve",
					"resolve",
					"empty",
					"reject-search",
					"reject-data",
				];
				const mode = modes[Math.floor(rand() * modes.length)];
				action = `settlePending(${mode})`;
				await settleOnePending(mode);
			} else if (isProd && roll < 0.93 && !pagefindInstalled) {
				action = "pagefindready";
				pagefindInstalled = true;
				harness.setPagefind(makePagefind());
				harness.doc.dispatch("pagefindready");
				await flushMicrotasks();
			} else if (isProd && roll < 0.96 && harness.timers.size > 0) {
				action = "fallbackTimeout";
				const [timerId, fn] = harness.timers.entries().next().value;
				harness.timers.delete(timerId);
				fn();
				await flushMicrotasks();
			} else if (isProd && !pagefindInstalled) {
				action = "pagefindloaderror";
				harness.doc.dispatch("pagefindloaderror");
				await flushMicrotasks();
			} else if (pending.length > 0) {
				action = "settlePending(resolve)";
				await settleOnePending("resolve");
			} else {
				action = "noop";
			}

			assertInvariants(`step=${step} action=${action}`);
		}

		// Drain remaining pending requests and verify liveness with a fresh search
		while (pending.length > 0) {
			await settleOnePending("resolve");
			assertInvariants("drain");
		}

		if (isProd && !pagefindInstalled) {
			harness.setPagefind(makePagefind());
			harness.doc.dispatch("pagefindready");
			await flushMicrotasks();
		}

		const finalQuery = `live-${seed}`;
		keywordDesktop = finalQuery;
		activeSource = "desktop";
		const livePromise = harness.session.handleInput(finalQuery, true);
		if (isProd) {
			while (pending.length > 0) {
				await settleOnePending("resolve");
			}
		}
		await livePromise;
		assert.equal(
			harness.isPanelOpen(),
			true,
			`seed=${seed}: liveness panel open`,
		);
		assert.equal(
			harness.state.results.length,
			1,
			`seed=${seed}: liveness result count`,
		);
		if (isProd) {
			assert.equal(harness.state.results[0].url, `/q/${finalQuery}`);
		}

		harness.unmount();
	}
});

test("refocusing desktop input with the same displayed query keeps current results accessible while refresh is in-flight", async () => {
	const requests = [];
	const harness = createHarness({
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Initial desktop search for "old"
	const initial = harness.session.handleInput("old", true);
	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/old",
					meta: { title: "Old" },
					excerpt: "old",
				}),
			},
		],
	});
	await initial;
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/q/old");

	// Simulate Tab to result link then Shift+Tab back to desktop input while query is still "old"
	const refocus = harness.session.handleDesktopFocus();
	assert.equal(harness.state.isSearching, true);
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results.length, 1);
	assert.equal(harness.state.results[0].url, "/q/old");

	// Delayed refresh resolves cleanly
	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/old",
					meta: { title: "Old Fresh" },
					excerpt: "old",
				}),
			},
		],
	});
	await refocus;
	assert.equal(harness.state.results[0].meta.title, "Old Fresh");
	assert.equal(harness.state.isSearching, false);

	// Changing to a different query must STILL clear old results immediately while in-flight
	const changed = harness.session.handleInput("new", true);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.state.isSearching, true);
	requests[2].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/new",
					meta: { title: "New" },
					excerpt: "new",
				}),
			},
		],
	});
	await changed;
	assert.equal(harness.state.results[0].url, "/q/new");

	// After closing panel, refocusing desktop input still refreshes and reopens panel
	harness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);

	const reopened = harness.session.handleDesktopFocus();
	assert.deepEqual(harness.state.results, []);
	requests[3].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/new",
					meta: { title: "New Reopened" },
					excerpt: "new",
				}),
			},
		],
	});
	await reopened;
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results[0].meta.title, "New Reopened");
	harness.unmount();
});

test("viewport breakpoint switch between desktop and mobile closes panel, clears wrong-source results, cancels in-flight search, preserves inputs, and cleans up on unmount", async () => {
	const requests = [];
	const harness = createHarness({
		initialDesktopViewport: true,
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");
	assert.equal(harness.mediaQueryList.listenerCount(), 1);

	// Desktop -> Mobile: open desktop results for "old", then shrink viewport to 390px without clicking toggle
	const deskReq = harness.session.handleInput("old", true);
	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/old",
					meta: { title: "Old" },
					excerpt: "old",
				}),
			},
		],
	});
	await deskReq;
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results[0].url, "/q/old");

	// Also start an in-flight desktop refresh before shrinking
	const pendingDesk = harness.session.handleInput("old2", true);
	harness.setDesktopViewport(false);
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.state.isSearching, false);

	// Late desktop response must be ignored on mobile
	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/old2",
					meta: { title: "Old2" },
					excerpt: "old2",
				}),
			},
		],
	});
	await pendingDesk;
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);

	// Opening mobile search with empty mobile input shows 0 results
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), true);
	assert.deepEqual(harness.state.results, []);

	// Mobile -> Desktop: search "mob" on mobile, then expand viewport to 1280px
	const mobReq = harness.session.handleInput("mob", false);
	requests[2].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/mob",
					meta: { title: "Mob" },
					excerpt: "mob",
				}),
			},
		],
	});
	await mobReq;
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results[0].url, "/q/mob");

	const pendingMob = harness.session.handleInput("mob2", false);
	harness.setDesktopViewport(true);
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.state.isSearching, false);

	// Late mobile response must be ignored on desktop
	requests[3].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/mob2",
					meta: { title: "Mob2" },
					excerpt: "mob2",
				}),
			},
		],
	});
	await pendingMob;
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);

	// Desktop input value ("old2") was preserved and can be searched again on focus
	const refocusDesk = harness.session.handleDesktopFocus();
	assert.equal(requests[4].query, "old2");
	requests[4].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/old2",
					meta: { title: "Old2" },
					excerpt: "old2",
				}),
			},
		],
	});
	await refocusDesk;
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.state.results[0].url, "/q/old2");

	// Unmount cleans up mediaQuery listener
	harness.unmount();
	assert.equal(harness.mediaQueryList.listenerCount(), 0);

	// SSR-like environment without window or doc.defaultView does not throw
	const ssrSession = createSearchSession({
		isProd: true,
		isDev: false,
		getPagefind: () => undefined,
		onResults: () => {},
		onSearching: () => {},
		onLog: () => {},
	});
	const ssrUnmount = ssrSession.mount({
		doc: null,
		panel: null,
		searchBar: null,
		searchSwitch: null,
	});
	ssrUnmount();
});

test("async MutationObserver external close cancels in-flight search and clears results without interfering with internal panel open", async () => {
	const requests = [];
	const harness = createHarness({
		asyncMutationObserver: true,
		pagefind: {
			search(query) {
				const d = deferred();
				requests.push({ query, d });
				return d.promise;
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Internal open via togglePanel followed by microtask flush must NOT cancel mobile search
	harness.session.togglePanel();
	const mobReq = harness.session.handleInput("astro", false);
	await flushMicrotasks();
	assert.equal(harness.state.isSearching, true);
	requests[0].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/astro",
					meta: { title: "Astro" },
					excerpt: "astro",
				}),
			},
		],
	});
	await mobReq;
	assert.equal(harness.state.results[0].url, "/q/astro");

	// Start another search, then close externally; async observer microtask cancels & clears
	const secondReq = harness.session.handleInput("svelte", false);
	harness.panel.classList.add("float-panel-closed");
	await flushMicrotasks();
	assert.equal(harness.state.isSearching, false);
	assert.deepEqual(harness.state.results, []);

	requests[1].d.resolve({
		results: [
			{
				data: async () => ({
					url: "/q/svelte",
					meta: { title: "Svelte" },
					excerpt: "svelte",
				}),
			},
		],
	});
	await secondReq;
	assert.deepEqual(harness.state.results, []);
	harness.unmount();
});

test("closed search panel is inert in SSR markup and stays synchronized across internal toggles and external class mutations", async () => {
	// SSR markup check: #search-panel starts inert alongside float-panel-closed
	assert.match(
		searchComponent,
		/id="search-panel"\s+bind:this=\{panelEl\}\s+inert\b/,
	);

	// Internal open/close + async external class mutation
	const harness = createHarness({
		isProd: false,
		isDev: true,
		asyncMutationObserver: true,
	});
	assert.equal(harness.panel.inert, true);
	assert.equal(harness.panel.hasAttribute("inert"), true);

	// Opening mobile panel removes inert
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.panel.inert, false);
	assert.equal(harness.panel.hasAttribute("inert"), false);

	// Closing mobile panel restores inert
	harness.session.togglePanel();
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.panel.inert, true);
	assert.equal(harness.panel.hasAttribute("inert"), true);

	// Desktop search opens panel (removes inert), click outside closes (restores inert)
	await harness.session.handleInput("astro", true);
	assert.equal(harness.isPanelOpen(), true);
	assert.equal(harness.panel.inert, false);

	harness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.panel.inert, true);

	// External class open removes inert after async MutationObserver microtask
	harness.panel.classList.remove("float-panel-closed");
	await flushMicrotasks();
	assert.equal(harness.panel.inert, false);
	assert.equal(harness.panel.hasAttribute("inert"), false);

	// External class close restores inert after async MutationObserver microtask
	harness.panel.classList.add("float-panel-closed");
	await flushMicrotasks();
	assert.equal(harness.panel.inert, true);
	assert.equal(harness.panel.hasAttribute("inert"), true);
	harness.unmount();
});

test("breakpoint switch restores focus only when focus was inside search, preserves inputs, and avoids unwanted search or panel reopen", async () => {
	const searchCalls = [];
	const harness = createHarness({
		initialDesktopViewport: false,
		pagefind: {
			search(query) {
				searchCalls.push(query);
				return Promise.resolve({
					results: [
						{
							data: async () => ({
								url: `/q/${query}`,
								meta: { title: query },
								excerpt: query,
							}),
						},
					],
				});
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// Seed desktop input value first, then switch to mobile
	await harness.session.handleInput("desk-saved", true);
	harness.doc.dispatch("click", { target: { id: "outside" } });
	assert.equal(searchCalls.length, 1);

	// 1. Mobile -> Desktop with focus on a result link inside panel
	harness.session.togglePanel();
	await harness.session.handleInput("mob-q", false);
	assert.equal(searchCalls.length, 2);
	const resultLink = createFakeElement([], { doc: harness.doc, tagName: "A" });
	harness.panel.addChild(resultLink);
	resultLink.focus();
	assert.equal(harness.doc.activeElement, resultLink);

	harness.setDesktopViewport(true);
	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.doc.activeElement, harness.desktopInput);
	// Programmatic focus must NOT trigger a search or reopen panel even though keywordDesktop="desk-saved"
	assert.equal(searchCalls.length, 2);

	// 2. Desktop -> Mobile with focus on desktop input moves focus to #search-switch without opening panel
	harness.setDesktopViewport(false);
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.doc.activeElement, harness.searchSwitch);
	assert.equal(searchCalls.length, 2);

	// 3. Mobile -> Desktop with focus on mobile input moves focus to desktop input without triggering search
	harness.session.togglePanel();
	await flushMicrotasks();
	assert.equal(searchCalls.length, 3); // reopening mobile refreshed "mob-q"
	harness.mobileInput.focus();
	harness.setDesktopViewport(true);
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.doc.activeElement, harness.desktopInput);
	assert.equal(searchCalls.length, 3);

	// 4. Desktop -> Mobile with focus on desktop result link moves focus to #search-switch
	await harness.session.handleDesktopFocus();
	assert.equal(searchCalls.length, 4);
	assert.equal(searchCalls[3], "desk-saved");
	assert.equal(harness.isPanelOpen(), true);
	resultLink.focus();
	harness.setDesktopViewport(false);
	assert.equal(harness.isPanelOpen(), false);
	assert.equal(harness.doc.activeElement, harness.searchSwitch);
	assert.equal(searchCalls.length, 4);

	// 5. External focus must NEVER be stolen on either breakpoint transition
	const outsideBtn = createFakeElement([], {
		doc: harness.doc,
		tagName: "BUTTON",
	});
	outsideBtn.focus();
	harness.setDesktopViewport(true);
	assert.equal(harness.doc.activeElement, outsideBtn);
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, outsideBtn);
	assert.equal(searchCalls.length, 4);

	harness.unmount();
});

test("asymmetric matchMedia polyfill unregisters using the exact paired listener API used during mount", () => {
	const calls = [];
	const legacyListeners = new Set();
	const asymmetricMql = {
		matches: true,
		addListener(listener) {
			calls.push("addListener");
			legacyListeners.add(listener);
		},
		removeListener(listener) {
			calls.push("removeListener");
			legacyListeners.delete(listener);
		},
		removeEventListener() {
			calls.push("removeEventListener");
		},
	};

	const session = createSearchSession({
		isProd: false,
		isDev: true,
		getPagefind: () => undefined,
		onResults: () => {},
		onSearching: () => {},
		onLog: () => {},
	});
	const unmount = session.mount({
		doc: createFakeDocument(),
		panel: createFakeElement(["float-panel", "float-panel-closed"]),
		searchBar: createFakeElement(),
		searchSwitch: createFakeElement(),
		matchMediaFn: () => asymmetricMql,
	});

	assert.equal(legacyListeners.size, 1);
	unmount();
	assert.equal(legacyListeners.size, 0);
	assert.deepEqual(calls, ["addListener", "removeListener"]);
});

test("breakpoint switch recovers focus when focusout precedes matchMedia change in both desktop->mobile and mobile->desktop directions", async () => {
	const searchCalls = [];
	const harness = createHarness({
		initialDesktopViewport: true,
		pagefind: {
			search(query) {
				searchCalls.push(query);
				return Promise.resolve({
					results: [
						{
							data: async () => ({
								url: `/q/${query}`,
								meta: { title: query },
								excerpt: query,
							}),
						},
					],
				});
			},
		},
	});
	harness.doc.dispatch("pagefindready");

	// 1. Desktop -> Mobile: focus on desktopInput, CSS hides #search-bar before mql change
	await harness.session.handleInput("desk-q", true);
	harness.desktopInput.focus();
	assert.equal(harness.doc.activeElement, harness.desktopInput);
	const callsBeforeResize = searchCalls.length;

	// Real browser order: mql.matches already false + focusout(target=desktopInput, relatedTarget=null) + activeElement=body -> mql change
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	harness.setDesktopViewport(false);

	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.doc.activeElement, harness.searchSwitch);
	assert.equal(searchCalls.length, callsBeforeResize);

	// 2. Mobile -> Desktop: focus on mobileInput, CSS hides #search-bar-inside before mql change
	harness.session.togglePanel();
	await harness.session.handleInput("mob-q", false);
	harness.mobileInput.focus();
	assert.equal(harness.doc.activeElement, harness.mobileInput);
	const callsBeforeExpand = searchCalls.length;

	harness.mediaQueryList.matches = true;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.mobileInput,
		relatedTarget: null,
	});
	harness.setDesktopViewport(true);

	assert.equal(harness.isPanelOpen(), false);
	assert.deepEqual(harness.state.results, []);
	assert.equal(harness.doc.activeElement, harness.desktopInput);
	// Programmatic focus must not trigger a search or reopen panel
	assert.equal(searchCalls.length, callsBeforeExpand);

	// Confirm listeners and timers clean up on unmount
	harness.unmount();
	assert.equal(harness.doc.listenerCount("focusout"), 0);
	assert.equal(harness.doc.listenerCount("focusin"), 0);
	assert.equal(harness.timers.size, 0);
});

test("breakpoint focusout tracking never steals focus on external focusin, ordinary blur, non-null relatedTarget, or stale cross-task flags", async () => {
	const harness = createHarness({
		isProd: false,
		isDev: true,
		initialDesktopViewport: true,
	});
	const outsideBtn = createFakeElement([], {
		doc: harness.doc,
		tagName: "BUTTON",
	});

	// Case A: external element receives focus between focusout and matchMedia change
	harness.desktopInput.focus();
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	outsideBtn.focus();
	harness.doc.dispatch("focusin", { target: outsideBtn });
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, outsideBtn);

	// Reset back to desktop with external focus still untouched
	harness.setDesktopViewport(true);
	assert.equal(harness.doc.activeElement, outsideBtn);

	// Case B: ordinary blur at same breakpoint (matches === isDesktopViewport) followed later by resize
	harness.desktopInput.focus();
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.doc.body);

	// Reset back to desktop
	harness.setDesktopViewport(true);

	// Case C: stale flag cleared across tasks when matchMedia change never fires
	harness.desktopInput.focus();
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	assert.ok(
		harness.timers.size >= 1,
		"expected a cleanup timer to prevent cross-task stale focus-loss flag",
	);
	// Simulate viewport bouncing back without firing change, and the cleanup timer elapsing
	harness.mediaQueryList.matches = true;
	for (const [id, fn] of [...harness.timers.entries()]) {
		harness.timers.delete(id);
		fn();
	}
	// Later resize while on body must NOT steal focus
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.doc.body);

	// Reset back to desktop
	harness.setDesktopViewport(true);

	// Case D: focusout with non-null relatedTarget does not arm breakpoint focus recovery
	harness.desktopInput.focus();
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: outsideBtn,
	});
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.doc.body);

	harness.unmount();
	assert.equal(harness.doc.listenerCount("focusout"), 0);
	assert.equal(harness.doc.listenerCount("focusin"), 0);
	assert.equal(harness.timers.size, 0);
});

test("external pointerdown interleaving with breakpoint focusout and matchMedia change never steals focus back to search", () => {
	const harness = createHarness({
		isProd: false,
		isDev: true,
		initialDesktopViewport: true,
	});
	const outsideArea = createFakeElement([], {
		doc: harness.doc,
		tagName: "MAIN",
	});

	// 1. pointerdown on non-focusable outside area -> mql.matches flips + focusout(relatedTarget=null) -> mql change (before click)
	harness.desktopInput.focus();
	harness.doc.dispatch("pointerdown", { target: outsideArea });
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.doc.body);
	harness.doc.dispatch("pointerup", { target: outsideArea });
	harness.doc.dispatch("click", { target: outsideArea });
	assert.equal(harness.doc.activeElement, harness.doc.body);

	// Reset back to desktop
	harness.setDesktopViewport(true);

	// 2. focusout during resize -> external pointerdown arrives before matchMedia change
	harness.desktopInput.focus();
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	harness.doc.dispatch("pointerdown", { target: outsideArea });
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.doc.body);
	harness.doc.dispatch("pointercancel", { target: outsideArea });

	// Reset back to desktop
	harness.setDesktopViewport(true);

	// 3. Even if pointerup/pointercancel is missed (e.g. dragged out of window), refocusing search clears externalPointerActive so later resize still recovers
	harness.doc.dispatch("pointerdown", { target: outsideArea });
	harness.desktopInput.focus();
	harness.doc.dispatch("focusin", { target: harness.desktopInput });
	harness.mediaQueryList.matches = false;
	harness.doc.activeElement = harness.doc.body;
	harness.doc.dispatch("focusout", {
		target: harness.desktopInput,
		relatedTarget: null,
	});
	harness.setDesktopViewport(false);
	assert.equal(harness.doc.activeElement, harness.searchSwitch);

	harness.unmount();
	assert.equal(harness.doc.listenerCount("pointerdown"), 0);
	assert.equal(harness.doc.listenerCount("pointerup"), 0);
	assert.equal(harness.doc.listenerCount("pointercancel"), 0);
	assert.equal(harness.timers.size, 0);
});


test("an outside pointerdown suppresses resize focus restoration even before blur", () => {
	const harness = createHarness({
		isProd: false,
		isDev: true,
		initialDesktopViewport: true,
	});
	const outsideArea = createFakeElement([], { doc: harness.doc, tagName: "MAIN" });
	harness.desktopInput.focus();
	harness.doc.dispatch("pointerdown", { target: outsideArea });
	harness.setDesktopViewport(false);
	assert.notEqual(harness.doc.activeElement, harness.searchSwitch);
	harness.unmount();
});
