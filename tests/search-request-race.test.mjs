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
	return {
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
}

function createFakeElement(initialClasses = []) {
	const classes = new Set(initialClasses);
	const children = new Set();
	const observers = new Set();
	const notifyClassChange = () => {
		for (const callback of observers) callback();
	};
	return {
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
}

function createFakeMutationObserverClass() {
	return class FakeMutationObserver {
		constructor(callback) {
			this.callback = callback;
			this.target = null;
		}
		observe(target) {
			this.target = target;
			target._registerObserver(this.callback);
		}
		disconnect() {
			this.target?._unregisterObserver(this.callback);
			this.target = null;
		}
	};
}

function createHarness({ isProd = true, isDev = false, pagefind } = {}) {
	const doc = createFakeDocument();
	const panel = createFakeElement(["float-panel", "float-panel-closed"]);
	const searchBar = createFakeElement();
	const searchSwitch = createFakeElement();
	const desktopInput = {};
	const mobileInput = {};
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

	const unmount = session.mount({
		doc,
		panel,
		searchBar,
		searchSwitch,
		MutationObserverCtor: createFakeMutationObserverClass(),
		setTimeoutFn,
		clearTimeoutFn,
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
		unmount,
		setPagefind(nextPagefind) {
			currentPagefind = nextPagefind;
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
