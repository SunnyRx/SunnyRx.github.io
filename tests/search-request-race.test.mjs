import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parse } from "svelte/compiler";
import { createLatestSearch } from "../src/utils/latest-search.mjs";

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

test("desktop and mobile inputs dispatch empty terms after initialization", () => {
	const ast = parse(searchComponent, { filename: "Search.svelte" });
	const reactiveStatements = ast.instance.content.body.filter(
		(statement) =>
			statement.type === "LabeledStatement" && statement.label.name === "$",
	);
	const hasSearchCall = (node, keyword, isDesktop) => {
		if (!node || typeof node !== "object") return false;
		if (
			node.type === "CallExpression" &&
			node.callee?.type === "Identifier" &&
			node.callee.name === "search" &&
			node.arguments[0]?.name === keyword &&
			node.arguments[1]?.value === isDesktop
		) {
			return true;
		}
		return Object.values(node).some((value) =>
			Array.isArray(value)
				? value.some((child) => hasSearchCall(child, keyword, isDesktop))
				: hasSearchCall(value, keyword, isDesktop),
		);
	};

	for (const [keyword, isDesktop] of [
		["keywordDesktop", true],
		["keywordMobile", false],
	]) {
		const reactive = reactiveStatements.find((statement) =>
			hasSearchCall(statement.body, keyword, isDesktop),
		);
		assert.ok(reactive, `expected ${keyword} to invoke search`);
		assert.equal(reactive.body.type, "IfStatement");
		assert.equal(reactive.body.test.type, "Identifier");
		assert.equal(reactive.body.test.name, "initialized");
	}
});
