import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const component = await readFile(
	new URL("../src/components/widget/TOC.astro", import.meta.url),
	"utf8",
);
const inlineScript = component.match(/<script>([\s\S]*?)<\/script>/)?.[1];
assert.ok(
	inlineScript,
	"expected the TOC component to contain a client script",
);

function loadTableOfContents({ anchorHashes = [], headingIds = [] } = {}) {
	const callbacks = [];
	const definitions = new Map();
	const observers = [];

	class HTMLElementMock {
		constructor(id = "") {
			this.id = id;
			this.children = [];
			this.parentElement = null;
			this.isConnected = true;
			this.classList = {
				add() {},
				remove() {},
			};
		}

		getAttribute(name) {
			return name === "id" ? this.id : null;
		}

		getBoundingClientRect() {
			return { top: 1200, bottom: 1260 };
		}

		setAttribute() {}
	}

	class HTMLAnchorElementMock extends HTMLElementMock {
		constructor(hash) {
			super();
			this.hash = hash;
		}
	}

	class IntersectionObserverMock {
		constructor(callback) {
			this.callback = callback;
			this.observed = [];
			this.unobserved = [];
			this.disconnectCount = 0;
			observers.push(this);
		}

		observe(element) {
			this.observed.push(element);
		}

		unobserve(element) {
			this.unobserved.push(element);
		}

		disconnect() {
			this.disconnectCount += 1;
		}
	}

	const anchors = anchorHashes.map((hash) => new HTMLAnchorElementMock(hash));
	const headings = new Map();
	for (const id of headingIds) {
		const heading = new HTMLElementMock(id);
		const section = new HTMLElementMock();
		heading.parentElement = section;
		section.children = [heading];
		headings.set(id, heading);
	}

	const listeners = new Map();
	const tocEl = new HTMLElementMock("toc-inner-wrapper");
	tocEl.clientHeight = 500;
	tocEl.scrollTop = 0;
	tocEl.addEventListener = (name, callback, options) =>
		listeners.set(name, {
			callback,
			capture: options === true || options?.capture === true,
		});
	tocEl.removeEventListener = (name, callback, options) => {
		const listener = listeners.get(name);
		const capture = options === true || options?.capture === true;
		if (listener?.callback === callback && listener.capture === capture) {
			listeners.delete(name);
		}
	};
	tocEl.scrollTo = () => {};
	const indicator = new HTMLElementMock("active-indicator");

	const document = {
		getElementById(id) {
			if (id === "toc-inner-wrapper") return tocEl;
			if (id === "active-indicator") return indicator;
			return headings.get(id) ?? null;
		},
		querySelectorAll(selector) {
			if (selector === "#toc a[href^='#']") return anchors;
			return [];
		},
	};

	const customElements = {
		get: (name) => definitions.get(name),
		define: (name, elementClass) => definitions.set(name, elementClass),
	};
	const javascript = ts.transpile(inlineScript, {
		target: ts.ScriptTarget.ES2022,
	});
	vm.runInNewContext(javascript, {
		HTMLElement: HTMLElementMock,
		HTMLAnchorElement: HTMLAnchorElementMock,
		IntersectionObserver: IntersectionObserverMock,
		customElements,
		document,
		requestAnimationFrame: (callback) => callbacks.push(callback),
		window: { innerHeight: 1000 },
	});

	return {
		anchors,
		callbacks,
		listeners,
		observers,
		TableOfContents: definitions.get("table-of-contents"),
	};
}

test("TOC initialization is scheduled for the next frame without an animation event", () => {
	const { callbacks, TableOfContents } = loadTableOfContents();
	const toc = new TableOfContents();
	let initializeCount = 0;
	toc.init = () => {
		initializeCount += 1;
	};
	toc.connectedCallback();
	assert.equal(callbacks.length, 1);
	assert.equal(initializeCount, 0);
	callbacks[0]();
	assert.equal(initializeCount, 1);
});

test("TOC initializes exactly when still connected at the next frame", () => {
	for (const connectedAtFrame of [false, true]) {
		const { callbacks, TableOfContents } = loadTableOfContents();
		const toc = new TableOfContents();
		let initializeCount = 0;
		toc.init = () => {
			initializeCount += 1;
		};
		toc.connectedCallback();
		toc.isConnected = connectedAtFrame;
		callbacks[0]();
		assert.equal(
			initializeCount,
			connectedAtFrame ? 1 : 0,
			`unexpected initialization when connected=${connectedAtFrame}`,
		);
	}
});

test("generated TOC anchors retain only existing, valid, unique heading fragments", () => {
	const anchorHashes = [];
	const headingIds = [];
	const expectedIds = [];
	const seenIds = new Set();

	for (let index = 0; index < 160; index += 1) {
		if (index % 11 === 0) {
			anchorHashes.push("#%E0%A4%A");
			continue;
		}
		if (index % 7 === 0) {
			anchorHashes.push(`#missing-${index}`);
			continue;
		}

		const id =
			index % 13 === 0
				? `heading-${index - 1}- 日本語%`
				: `heading-${index}- 日本語%`;
		anchorHashes.push(`#${encodeURIComponent(id)}`);
		if (!seenIds.has(id)) {
			seenIds.add(id);
			headingIds.push(id);
			expectedIds.push(id);
		}
		if (index % 17 === 0) {
			anchorHashes.push(`#${encodeURIComponent(id)}`);
		}
	}

	const { callbacks, observers, TableOfContents } = loadTableOfContents({
		anchorHashes,
		headingIds,
	});
	const toc = new TableOfContents();
	toc.connectedCallback();

	assert.doesNotThrow(() => callbacks[0]());
	assert.deepEqual(
		Array.from(toc.tocEntries, (entry) =>
			decodeURIComponent(entry.hash.slice(1)),
		),
		expectedIds,
	);
	assert.equal(toc.headings.length, expectedIds.length);
	assert.equal(toc.sections.length, expectedIds.length);
	assert.equal(observers[0].observed.length, expectedIds.length);
});

test("clicking a malformed fragment does not throw or leave a stale navigation target", () => {
	const { anchors, TableOfContents } = loadTableOfContents({
		anchorHashes: ["#%E0%A4%A"],
	});
	const toc = new TableOfContents();
	toc.anchorNavTarget = {};
	assert.doesNotThrow(() =>
		toc.handleAnchorClick({ composedPath: () => [anchors[0]] }),
	);
	assert.equal(toc.anchorNavTarget, null);
});

test("disconnect removes the capture listener and stops observing all TOC sections", () => {
	const { callbacks, listeners, observers, TableOfContents } =
		loadTableOfContents({
			anchorHashes: ["#section-one", "#section-two"],
			headingIds: ["section-one", "section-two"],
		});
	const toc = new TableOfContents();
	toc.connectedCallback();
	callbacks[0]();

	assert.equal(listeners.get("click")?.capture, true);
	assert.equal(observers[0].observed.length, 2);
	toc.disconnectedCallback();

	assert.equal(listeners.has("click"), false);
	assert.equal(observers[0].unobserved.length, 2);
	assert.equal(observers[0].disconnectCount, 1);
});
