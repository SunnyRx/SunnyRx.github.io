import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
	chmod,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { checkBuiltSiteInvariants } from "../scripts/check-built-site-invariants.mjs";

const execFileAsync = promisify(execFile);
const scriptPath = fileURLToPath(
	new URL("../scripts/check-built-site-invariants.mjs", import.meta.url),
);
const legacyRedirectsPath = fileURLToPath(
	new URL("../src/data/legacy-redirects.ts", import.meta.url),
);
const legacySlugRedirectsPath = fileURLToPath(
	new URL("../src/data/legacy-slug-redirects.ts", import.meta.url),
);

const DEFAULT_DISCOVERY_LINKS = [
	'<link rel="alternate" type="text/plain" title="llms.txt" href="https://example.invalid/llms.txt" />',
	'<link rel="alternate" type="application/rss+xml" title="Blog" href="https://example.invalid/rss.xml" />',
	'<link rel="alternate" type="application/feed+json" title="Blog" href="https://example.invalid/feed.json" />',
].join("");

function pageHtml({
	body = "",
	head = "",
	toc = "",
	includeMain = true,
	includeToc = true,
	includeDiscoveryLinks = true,
	markdownUrl = null,
} = {}) {
	const discoveryLinks = includeDiscoveryLinks
		? `${markdownUrl ? `<link rel="alternate" type="text/markdown" href="${markdownUrl}" />` : ""}${DEFAULT_DISCOVERY_LINKS}`
		: "";
	const mainBlock = includeMain ? `<main>${body}</main>` : body;
	const tocBlock = includeToc
		? `<div id="toc"><table-of-contents>${toc}</table-of-contents></div>`
		: "";
	return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  ${discoveryLinks}${head}
</head>
<body>
  ${mainBlock}
  ${tocBlock}
</body>
</html>`;
}

function redirectHtml(targetUrl) {
	return `<meta http-equiv="refresh" content="0;url=${targetUrl}">`;
}

function createRng(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function parseLegacyRedirectsSource(source) {
	const entries = [];
	const entryPattern = /^\s*"([^"]+)":\s*"([^"]+)",?\s*$/gm;
	for (const match of source.matchAll(entryPattern)) {
		entries.push([match[1], match[2]]);
	}
	return entries;
}

function routeToFilePath(route) {
	const stripped = route.replace(/^\/+/, "");
	if (!stripped) return "index.html";
	return stripped.endsWith("/") ? `${stripped}index.html` : stripped;
}

async function withSyntheticDist(files, callback) {
	const tempRoot = await mkdtemp(path.join(os.tmpdir(), "site-invariants-"));
	try {
		for (const [relativePath, content] of Object.entries(files)) {
			const fullPath = path.join(tempRoot, relativePath);
			if (content === null) {
				await mkdir(fullPath, { recursive: true });
			} else {
				await mkdir(path.dirname(fullPath), { recursive: true });
				await writeFile(fullPath, content, "utf8");
			}
		}
		return await callback(tempRoot);
	} finally {
		await rm(tempRoot, { recursive: true, force: true });
	}
}

test("data-id attributes with identical values are not treated as duplicate id attributes", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: '<div data-id="same"></div><span data-id="same" aria-id="same"></span>',
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
			assert.equal(result.pageCount, 1);
		},
	);
});

test("post pages require one visible title h1 and no body h1", async () => {
	await withSyntheticDist(
		{
			"posts/valid/index.html": pageHtml({
				body: '<h1 data-pagefind-meta="title">Title</h1><div class="markdown-content"><h2>Section</h2><h4>Nested source heading</h4></div>',
				markdownUrl: "https://example.invalid/posts/valid.md",
			}),
			"ja/posts/invalid/index.html": pageHtml({
				body: '<h1 data-pagefind-meta="title">Title</h1><div class="markdown-content"><h1>Section</h1><h3>Nested source heading</h3></div>',
				markdownUrl: "https://example.invalid/ja/posts/invalid.md",
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(result.errors.length, 2);
			assert.ok(
				result.errors.includes(
					"ja/posts/invalid/index.html: expected exactly one <h1> for the article title, found 2",
				),
			);
			assert.ok(
				result.errors.includes(
					"ja/posts/invalid/index.html: article body contains <h1>; body headings must start at <h2>",
				),
			);
		},
	);
});

test("commented-out markup and inline script/style text do not trigger false positives", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<!-- <img src="/missing.png"><div id="dup"></div><div id="dup"></div><main></main><div id="toc"></div> -->
					<script>
						const template = '<img src="/script-missing.png"><a href="/no-such-page/#bad">x</a><div id="toc"></div>';
					</script>
					<style>
						/* <img src="/style-missing.png"> */
					</style>
					<template>
						<img src="/template-missing.png">
						<div id="dup"></div>
					</template>
					<div id="dup"></div>
				`,
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
			assert.equal(result.localReferenceCount, 0);
		},
	);
});

test("a normal page with a noscript refresh still gets page and asset checks", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				head: `<noscript>${redirectHtml("/fallback/")}</noscript>`,
				body: '<div id="duplicate"></div><div id="duplicate"></div><img src="/missing.png">',
			}),
			"fallback/index.html": pageHtml(),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, [
				'index.html: duplicate id="duplicate" (2 occurrences)',
				"index.html: local reference does not exist: /missing.png",
			]);
			assert.equal(result.redirectCount, 0);
		},
	);
});

test("HTML entity-encoded local resource URLs decode properly before file resolution", async () => {
	await withSyntheticDist(
		{
			"a.png": "png-bytes",
			"index.html": pageHtml({
				body: `
					<img src="/a&#46;png" alt="decimal" />
					<img src="/a&#x2e;png" alt="hex" />
					<img src="/a&period;png" alt="named" />
				`,
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
			assert.equal(result.localReferenceCount, 3);
		},
	);
});

test("directories with matching asset names are rejected instead of treated as files", async () => {
	await withSyntheticDist(
		{
			"a.png": null,
			"dir/index.html": pageHtml({ body: "<p>Page</p>" }),
			empty: null,
			"index.html": pageHtml({
				body: `
					<img src="/a.png" alt="dir-as-img" />
					<img src="/dir" alt="page-dir-as-img" />
					<a href="/a.png">dir-as-link</a>
					<a href="/empty/">empty-dir</a>
				`,
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				4,
				`unexpected errors: ${result.errors.join("; ")}`,
			);
			assert.ok(result.errors.some((error) => error.includes("/a.png")));
			assert.ok(result.errors.some((error) => error.includes("/dir")));
			assert.ok(result.errors.some((error) => error.includes("/empty/")));
		},
	);
});

test("text fragments keep page and element ID checks", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<h2 id="literal:~:text">Literal ID</h2>
					<a href="#:~:text=Literal">same-page text fragment</a>
					<a href="#literal%3A~%3Atext">encoded literal ID</a>
					<a href="/post/#:~:text=Heading">cross-page text fragment</a>
					<a href="/post/#heading:~:text=Heading">anchor with text fragment</a>
					<a href="/post/#missing:~:text=Heading">missing anchor</a>
					<a href="/missing/#:~:text=Heading">missing page</a>
				`,
			}),
			"post/index.html": pageHtml({ body: '<h2 id="heading">Heading</h2>' }),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, [
				"index.html: local reference fragment does not exist: /post/#missing:~:text=Heading",
				"index.html: local reference does not exist: /missing/#:~:text=Heading",
			]);
		},
	);
});

test("cross-page and same-page HTML anchors are validated against target page IDs", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<h2 id="local-ok">Local</h2>
					<a href="/post/#existing-heading">valid cross-page</a>
					<a href="/post/#%E6%97%A5%E6%9C%AC%E8%AA%9E">valid encoded cross-page</a>
					<a href="/post/#top">valid top</a>
					<a href="/post/#missing-heading">broken cross-page</a>
					<a href="/old-post/#missing-via-redirect">broken cross-page via redirect</a>
					<a href="/old-post/#existing-heading">valid cross-page via redirect</a>
					<a href="#local-ok">valid same-page</a>
					<a href="#">valid empty hash</a>
					<a href="#top">valid same-page top</a>
					<a href="#missing-local">broken same-page</a>
					<a href="/sprite.svg#icon-arrow">non-html fragment</a>
				`,
			}),
			"post/index.html": pageHtml({
				body: '<h2 id="existing-heading">Hi</h2><h3 id="日本語">JP</h3>',
			}),
			"old-post/index.html":
				'<meta http-equiv="refresh" content="0;url=/post/">',
			"sprite.svg": "<svg></svg>",
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				2,
				`unexpected errors: ${result.errors.join("; ")}`,
			);
			assert.ok(
				result.errors.some((error) => error.includes("/post/#missing-heading")),
			);
			assert.ok(
				result.errors.some((error) => error.includes("#missing-local")),
			);
		},
	);
});

test("real duplicate IDs, missing resources, invalid redirects, structural counts, and broken TOC fragments still fail", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				includeMain: false,
				body: `
					<main>
						<h2 id="dup-1">One</h2>
						<h2 id="dup&#45;1">Two</h2>
						<img src="/missing.png" alt="missing" />
					</main>
					<main><p>Extra main</p></main>
				`,
				toc: `
					<a href="#dup-1">ok</a>
					<a href="#missing-toc-heading">broken</a>
					<a href="#%E0%A4%A">malformed</a>
				`,
			}),
			"broken-redirect/index.html":
				'<meta http-equiv="refresh" content="0;url=/nowhere/">',
			"broken-fragment-redirect/index.html":
				'<meta http-equiv="refresh" content="0;url=/#no-such-id">',
			"good-redirect/index.html":
				'<meta http-equiv="refresh" content="0;url=/#dup-1">',
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.ok(
				result.errors.some((error) =>
					error.includes("expected one <main>, found 2"),
				),
			);
			assert.ok(
				result.errors.some((error) => error.includes('duplicate id="dup-1"')),
			);
			assert.ok(result.errors.some((error) => error.includes("/missing.png")));
			assert.ok(
				result.errors.some((error) => error.includes("#missing-toc-heading")),
			);
			assert.ok(
				result.errors.some((error) => error.includes("malformed TOC fragment")),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"broken-redirect/index.html: redirect target does not exist",
					),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"broken-fragment-redirect/index.html: redirect target fragment does not exist",
					),
				),
			);
			assert.equal(result.redirectCount, 3);
		},
	);
});

test("CLI accepts an explicit dist directory and exits non-zero on failure", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<div id="ok">Hi</div>' }),
		},
		async (distDir) => {
			const { stdout } = await execFileAsync(process.execPath, [
				scriptPath,
				distDir,
			]);
			assert.match(stdout, /Validated 1 HTML pages/);
		},
	);

	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<img src="/nope.png" />' }),
		},
		async (distDir) => {
			await assert.rejects(
				execFileAsync(process.execPath, [scriptPath, distDir]),
				(error) => {
					assert.equal(error.code, 1);
					assert.match(error.stderr, /\/nope\.png/);
					return true;
				},
			);
		},
	);
});

test("regression: two-node redirect cycle (/a/ <-> /b/) fails validation and CLI exits non-zero", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: "<p>Home</p>" }),
			"a/index.html": redirectHtml("/b/"),
			"b/index.html": redirectHtml("/a/"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(result.pageCount, 1);
			assert.equal(result.redirectCount, 2);
			assert.equal(
				result.errors.length,
				1,
				`expected exactly 1 cycle error, got: ${result.errors.join("; ")}`,
			);
			assert.match(result.errors[0], /redirect cycle/i);
			assert.match(result.errors[0], /a\/index\.html/);
			assert.match(result.errors[0], /b\/index\.html/);

			await assert.rejects(
				execFileAsync(process.execPath, [scriptPath, distDir]),
				(error) => {
					assert.equal(error.code, 1);
					assert.match(error.stderr, /redirect cycle/i);
					return true;
				},
			);
		},
	);
});

test("external redirects and non-HTML endpoints remain allowed directly and via redirect chains", async () => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: "<p>Home</p>" }),
			"files/manual.pdf": "%PDF-1.4",
			"sprite.svg": "<svg></svg>",
			"ext-direct/index.html": redirectHtml(
				"https://example.com/docs?ref=blog#top",
			),
			"ext-proto/index.html": redirectHtml("//example.com/shared"),
			"chain-to-ext/index.html": redirectHtml("../ext-direct/"),
			"pdf-direct/index.html": redirectHtml("/files/manual.pdf"),
			"chain-to-pdf/index.html": redirectHtml("/pdf-direct/?download=1"),
			"svg-frag/index.html": redirectHtml("/sprite.svg#icon-arrow"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
			assert.equal(result.pageCount, 1);
			assert.equal(result.redirectCount, 6);
		},
	);
});

test("redirect cycle detection covers self-loops, multiple cycles, tails, long acyclic chains, relative paths, encoding, and query/fragments", async () => {
	// Self-loops expressed via absolute, relative, encoded, query-only, and fragment-only URLs
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: "<p>Home</p>" }),
			"self-abs/index.html": redirectHtml("/self-abs/"),
			"self-rel/index.html": redirectHtml("./"),
			"self-file/index.html": redirectHtml("index.html"),
			"self-query/index.html": redirectHtml("?loop=1"),
			"self-frag/index.html": redirectHtml("#section"),
			"self-enc/index.html": redirectHtml("/%73%65%6c%66-enc/"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				6,
				`expected 6 self-loop errors, got: ${result.errors.join("; ")}`,
			);
			for (const error of result.errors) {
				assert.match(error, /redirect cycle/i);
			}
		},
	);

	// Multiple disjoint cycles plus tails feeding into cycles report one error per distinct cycle
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: "<p>Home</p>" }),
			// Cycle 1: c1a -> c1b -> c1a with 3-node tail
			"tail1/index.html": redirectHtml("/tail2/"),
			"tail2/index.html": redirectHtml("../tail3/"),
			"tail3/index.html": redirectHtml("/c1a/?from=tail"),
			"c1a/index.html": redirectHtml("../c1b/"),
			"c1b/index.html": redirectHtml("/c1a/#again"),
			// Cycle 2: c2a -> c2b -> c2c -> c2a (with percent-encoding & relative paths)
			"c2a/index.html": redirectHtml("/%632b/"),
			"c2b/index.html": redirectHtml("../c2c/?step=2"),
			"c2c/index.html": redirectHtml("/c2a/index.html"),
			// Cycle 3: self-loop with tail
			"tail-self/index.html": redirectHtml("/c3/"),
			"c3/index.html": redirectHtml("/c3/?x=1"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				3,
				`expected exactly 3 cycle errors (one per cycle), got: ${result.errors.join("; ")}`,
			);
			for (const error of result.errors) {
				assert.match(error, /redirect cycle/i);
			}
		},
	);

	// Long acyclic chain (300 hops) using relative paths, encoding, query strings, and valid/invalid fragments
	const longChainFiles = {
		"index.html": pageHtml({
			body: '<h2 id="final-section">Done</h2><h3 id="日本語">JP</h3>',
		}),
	};
	const chainLength = 300;
	for (let i = 0; i < chainLength; i += 1) {
		const next = i + 1;
		let target;
		if (next === chainLength) {
			target = "/?done=1#final-section";
		} else if (i % 3 === 0) {
			target = `../hop-${next}/?q=${i}`;
		} else if (i % 3 === 1) {
			target = `/%68op-${next}/#final-section`;
		} else {
			target = `/hop-${next}/index.html?step=${next}`;
		}
		longChainFiles[`hop-${i}/index.html`] = redirectHtml(target);
	}
	await withSyntheticDist(longChainFiles, async (distDir) => {
		const result = await checkBuiltSiteInvariants(distDir);
		assert.deepEqual(result.errors, []);
		assert.equal(result.redirectCount, chainLength);
		assert.equal(result.pageCount, 1);
	});

	// Encoded UTF-8 path + query + fragment chain: intermediate fragment is cleared by next refresh,
	// while a broken fragment on the final hop to a complete HTML page must fail
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: "<p>Home</p>" }),
			"目录/目标/index.html": pageHtml({
				body: '<h2 id="章节">Section</h2>',
			}),
			"start-ok/index.html": redirectHtml(
				"/%E4%B8%AD%E9%97%B4/?a=1#%E7%AB%A0%E8%8A%82",
			),
			"中间/index.html": redirectHtml(
				"../%E7%9B%AE%E5%BD%95/%E7%9B%AE%E6%A0%87/?b=2",
			),
			"start-cleared-frag/index.html": redirectHtml(
				"/%E4%B8%AD%E9%97%B4/#missing-id",
			),
			"final-bad-frag/index.html": redirectHtml(
				"/%E7%9B%AE%E5%BD%95/%E7%9B%AE%E6%A0%87/#missing-id",
			),
			"chain-to-missing/index.html": redirectHtml("/missing-hop/"),
			"missing-hop/index.html": redirectHtml("/does-not-exist/"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				2,
				`expected 2 errors (final-hop broken fragment + missing target), got: ${result.errors.join("; ")}`,
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"final-bad-frag/index.html: redirect target fragment does not exist",
					),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"missing-hop/index.html: redirect target does not exist",
					),
				),
			);
		},
	);
});

test("property: generated redirect graphs report exact cycle and invalid-endpoint counts without false positives", async () => {
	const rng = createRng(0x5eed1234);
	const trials = 20;

	for (let trial = 0; trial < trials; trial += 1) {
		const nodeCount = 10 + Math.floor(rng() * 15);
		const files = {
			"index.html": pageHtml({ body: '<h2 id="anchor-ok">OK</h2>' }),
			"page/index.html": pageHtml({ body: '<h2 id="sec">Sec</h2>' }),
			"asset.pdf": "%PDF-1.4",
		};

		// Build a random functional graph over r0..r{nodeCount-1}
		const edges = new Array(nodeCount);
		for (let i = 0; i < nodeCount; i += 1) {
			const roll = rng();
			let edge;
			if (roll < 0.55) {
				const targetIdx = Math.floor(rng() * nodeCount);
				edge = { kind: "node", targetIdx };
			} else if (roll < 0.72) {
				edge = { kind: "page" };
			} else if (roll < 0.82) {
				edge = { kind: "asset" };
			} else if (roll < 0.92) {
				edge = { kind: "external" };
			} else {
				edge = { kind: "missing" };
			}
			edges[i] = edge;

			let url;
			const variant = Math.floor(rng() * 4);
			if (edge.kind === "node") {
				const t = edge.targetIdx;
				if (variant === 0) url = `/r-${t}/`;
				else if (variant === 1) url = `../r-${t}/?k=${i}`;
				else if (variant === 2) url = `/%72-${t}/index.html`;
				else url = t === i ? "?self=1" : `/r-${t}/?x=1#top`;
			} else if (edge.kind === "page") {
				url = variant % 2 === 0 ? "/page/#sec" : "../page/?v=1";
			} else if (edge.kind === "asset") {
				url = "/asset.pdf";
			} else if (edge.kind === "external") {
				url = "https://example.com/ext";
			} else {
				url = `/missing-${i}/`;
			}
			files[`r-${i}/index.html`] = redirectHtml(url);
		}

		// Independent oracle: count distinct cycles and distinct missing-target nodes
		const state = new Array(nodeCount).fill(0); // 0=unvisited, 1=visiting, 2=done
		let expectedCycles = 0;
		let expectedMissing = 0;
		for (let i = 0; i < nodeCount; i += 1) {
			if (edges[i].kind === "missing") expectedMissing += 1;
			if (state[i] !== 0) continue;
			const visited = [];
			let curr = i;
			while (curr !== null && state[curr] === 0) {
				state[curr] = 1;
				visited.push(curr);
				const edge = edges[curr];
				curr = edge.kind === "node" ? edge.targetIdx : null;
			}
			if (curr !== null && state[curr] === 1) {
				expectedCycles += 1;
			}
			for (const node of visited) state[node] = 2;
		}

		await withSyntheticDist(files, async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			const cycleErrors = result.errors.filter((error) =>
				/redirect cycle/i.test(error),
			);
			const missingErrors = result.errors.filter((error) =>
				/redirect target does not exist/i.test(error),
			);
			assert.equal(
				cycleErrors.length,
				expectedCycles,
				`trial ${trial}: expected ${expectedCycles} cycle errors, got ${cycleErrors.length} (${result.errors.join("; ")})`,
			);
			assert.equal(
				missingErrors.length,
				expectedMissing,
				`trial ${trial}: expected ${expectedMissing} missing errors, got ${missingErrors.length} (${result.errors.join("; ")})`,
			);
			assert.equal(
				result.errors.length,
				expectedCycles + expectedMissing,
				`trial ${trial}: unexpected total errors: ${result.errors.join("; ")}`,
			);
		});
	}
});

test("all 42 real legacy redirects from src/data/legacy-redirects.ts pass invariant checks", async () => {
	const source = await readFile(legacyRedirectsPath, "utf8");
	const entries = parseLegacyRedirectsSource(source);
	assert.equal(
		entries.length,
		42,
		`expected 42 legacy redirects, found ${entries.length}`,
	);

	const files = {
		"index.html": pageHtml({ body: "<p>Home</p>" }),
	};
	for (const [fromRoute, toRoute] of entries) {
		files[routeToFilePath(fromRoute)] =
			`<!doctype html><html data-legacy-redirect><head><title>Redirecting to: ${toRoute}</title><noscript><meta http-equiv="refresh" content="0;url=${toRoute}"></noscript><meta name="robots" content="noindex"><link rel="canonical" href="https://sunnyrx.com${toRoute}"></head><body><a href="${toRoute}">Redirecting from <code>${fromRoute}</code> to <code>${toRoute}</code></a></body></html>`;
		const targetFile = routeToFilePath(toRoute);
		if (!files[targetFile]) {
			const isPostTarget = /^\/(?:ja\/)?posts\/.+\/$/.test(toRoute);
			const body = isPostTarget
				? `<h1 data-pagefind-meta="title">${toRoute}</h1><div class="markdown-content"><h2>Section</h2></div>`
				: `<h1>${toRoute}</h1>`;
			const markdownUrl = isPostTarget
				? `https://example.invalid${toRoute.slice(0, -1)}.md`
				: null;
			files[targetFile] = pageHtml({ body, markdownUrl });
		}
	}

	await withSyntheticDist(files, async (distDir) => {
		const result = await checkBuiltSiteInvariants(distDir);
		assert.deepEqual(result.errors, []);
		assert.equal(result.redirectCount, 42);
		assert.equal(result.pageCount, 43);
	});
});

test("the undated FRP legacy alias resolves to its new post", async () => {
	const source = await readFile(legacySlugRedirectsPath, "utf8");
	const entries = parseLegacyRedirectsSource(source);
	assert.deepEqual(entries, [
		["/simple-to-use-frp/", "/posts/simple-to-use-frp/"],
	]);

	const files = {
		"index.html": pageHtml({ body: "<p>Home</p>" }),
		"posts/simple-to-use-frp/index.html": pageHtml({
			body: '<h1 data-pagefind-meta="title">Post</h1><div class="markdown-content"><h2>Section</h2></div>',
			markdownUrl: "https://example.invalid/posts/simple-to-use-frp.md",
		}),
	};
	for (const [fromRoute, toRoute] of entries) {
		files[routeToFilePath(fromRoute)] = redirectHtml(toRoute);
	}

	await withSyntheticDist(files, async (distDir) => {
		const result = await checkBuiltSiteInvariants(distDir);
		assert.deepEqual(result.errors, []);
		assert.equal(result.redirectCount, 1);
	});
});

test("per-call stat cache never leaks positive, negative, or directory state across consecutive calls", async () => {
	// Positive -> delete -> negative across two consecutive calls in the same process
	await withSyntheticDist(
		{
			"asset.png": "png-bytes",
			"index.html": pageHtml({
				body: `
					<img src="/asset.png" alt="first" />
					<img src="/asset.png" alt="second" />
					<a href="/asset.png">link</a>
				`,
			}),
		},
		async (distDir) => {
			const first = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(first.errors, []);
			assert.equal(first.localReferenceCount, 3);

			await rm(path.join(distDir, "asset.png"));

			const second = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				second.errors.length,
				3,
				`expected 3 missing-asset errors after deletion, got: ${second.errors.join("; ")}`,
			);
			for (const error of second.errors) {
				assert.match(error, /local reference does not exist: \/asset\.png/);
			}
		},
	);

	// Negative -> create -> positive across two consecutive calls in the same process
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<img src="/late.png" alt="one" />
					<img src="/late.png" alt="two" />
				`,
			}),
		},
		async (distDir) => {
			const first = await checkBuiltSiteInvariants(distDir);
			assert.equal(first.errors.length, 2);
			for (const error of first.errors) {
				assert.match(error, /local reference does not exist: \/late\.png/);
			}

			await writeFile(path.join(distDir, "late.png"), "png-bytes", "utf8");

			const second = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(second.errors, []);
			assert.equal(second.localReferenceCount, 2);
		},
	);

	// Directory <-> regular file transitions across calls preserve directory-is-not-file semantics
	await withSyntheticDist(
		{
			"slot.png": null,
			"index.html": pageHtml({
				body: '<img src="/slot.png" alt="slot" /><a href="/slot.png">slot</a>',
			}),
		},
		async (distDir) => {
			const slotPath = path.join(distDir, "slot.png");

			const asDir = await checkBuiltSiteInvariants(distDir);
			assert.equal(asDir.errors.length, 2);

			await rm(slotPath, { recursive: true });
			await writeFile(slotPath, "png-bytes", "utf8");

			const asFile = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(asFile.errors, []);

			await rm(slotPath);
			await mkdir(slotPath);

			const asDirAgain = await checkBuiltSiteInvariants(distDir);
			assert.equal(asDirAgain.errors.length, 2);
		},
	);
});

test(
	"permission errors during stat preserve original missing-file diagnostic without throwing",
	{ skip: process.platform === "win32" || process.getuid?.() === 0 },
	async () => {
		await withSyntheticDist(
			{
				"restricted/secret.png": "png-bytes",
				"index.html": pageHtml({
					body: `
						<img src="/restricted/secret.png" alt="secret-1" />
						<img src="/restricted/secret.png" alt="secret-2" />
					`,
				}),
			},
			async (distDir) => {
				const restrictedDir = path.join(distDir, "restricted");
				await chmod(restrictedDir, 0o444);
				try {
					const result = await checkBuiltSiteInvariants(distDir);
					assert.equal(
						result.errors.length,
						2,
						`expected 2 missing-file diagnostics, got: ${result.errors.join("; ")}`,
					);
					for (const error of result.errors) {
						assert.match(
							error,
							/local reference does not exist: \/restricted\/secret\.png/,
						);
					}
				} finally {
					await chmod(restrictedDir, 0o755);
				}
			},
		);
	},
);

test("symlink loops (ELOOP) during stat preserve original missing-file diagnostic without throwing", async (t) => {
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: '<img src="/loop-a.png" alt="loop" />',
			}),
		},
		async (distDir) => {
			const loopA = path.join(distDir, "loop-a.png");
			const loopB = path.join(distDir, "loop-b.png");
			try {
				await symlink(loopB, loopA);
				await symlink(loopA, loopB);
			} catch (error) {
				if (
					process.platform === "win32" &&
					(error?.code === "EPERM" || error?.code === "EACCES")
				) {
					t.skip(
						"symlink creation is not permitted on this Windows environment",
					);
					return;
				}
				throw error;
			}

			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				1,
				`expected 1 missing-file diagnostic for ELOOP, got: ${result.errors.join("; ")}`,
			);
			assert.match(
				result.errors[0],
				/local reference does not exist: \/loop-a\.png/,
			);
		},
	);
});

test("regression: meta refresh overwrites or clears earlier fragments; only final-hop HTML fragments are validated", async () => {
	// Overwrite: a -> /b/#missing, b -> /#ok (valid)
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<h2 id="ok">OK</h2>' }),
			"a/index.html": redirectHtml("/b/#missing"),
			"b/index.html": redirectHtml("/#ok"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
		},
	);

	// Clear: a -> /b/#missing, b -> / (valid, final hash is empty)
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<h2 id="ok">OK</h2>' }),
			"a/index.html": redirectHtml("../b/#missing"),
			"b/index.html": redirectHtml("../"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
		},
	);

	// Final hop missing fragment must still fail even if earlier hop had a valid fragment
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<h2 id="ok">OK</h2>' }),
			"a/index.html": redirectHtml("../b/#ok"),
			"b/index.html": redirectHtml("../#missing"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				1,
				`expected 1 final-hop fragment error, got: ${result.errors.join("; ")}`,
			);
			assert.match(
				result.errors[0],
				/b\/index\.html: redirect target fragment does not exist: \.\.\/#missing/,
			);
		},
	);

	// Page links entering redirects vs direct non-redirect HTML links
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<h2 id="ok">OK</h2>
					<a href="/to-ok/#missing">overwritten by refresh</a>
					<a href="/to-plain/#missing">cleared by refresh</a>
					<a href="to-plain/#missing">relative link cleared by refresh</a>
					<a href="/to-bad/#ok">enters redirect whose final hop is broken</a>
					<a href="/direct/#missing">broken direct non-redirect link</a>
				`,
			}),
			"direct/index.html": pageHtml({ body: '<h2 id="ok">Direct</h2>' }),
			"to-ok/index.html": redirectHtml("../direct/#ok"),
			"to-plain/index.html": redirectHtml("../direct/"),
			"to-bad/index.html": redirectHtml("../direct/#missing"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				2,
				`expected 2 errors (to-bad final hop + direct link), got: ${result.errors.join("; ")}`,
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"to-bad/index.html: redirect target fragment does not exist",
					),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"index.html: local reference fragment does not exist: /direct/#missing",
					),
				),
			);
		},
	);
});

test("property: meta-refresh fragment semantics match browser navigation across generated redirect chains and page links", async () => {
	const rng = createRng(0xf00d5678);
	const trials = 20;
	const hashPool = ["", "#ok", "#missing", "#top"];

	for (let trial = 0; trial < trials; trial += 1) {
		const nodeCount = 8 + Math.floor(rng() * 10);
		const files = {
			"index.html": pageHtml({ body: '<h2 id="ok">Home</h2>' }),
			"target/index.html": pageHtml({ body: '<h2 id="ok">Target</h2>' }),
			"doc.pdf": "%PDF-1.4",
		};

		const edges = new Array(nodeCount);
		let expectedBrokenRedirectFragments = 0;
		for (let i = 0; i < nodeCount; i += 1) {
			const roll = rng();
			const hash = hashPool[Math.floor(rng() * hashPool.length)];
			const useRelative = rng() < 0.5;
			let edge;
			let url;
			if (roll < 0.5) {
				const targetIdx = Math.floor(rng() * nodeCount);
				edge = { kind: "node", targetIdx, hash };
				url = useRelative
					? `../r-${targetIdx}/${hash}`
					: `/r-${targetIdx}/${hash}`;
			} else if (roll < 0.8) {
				edge = { kind: "page", hash };
				url = useRelative ? `../target/${hash}` : `/target/${hash}`;
				if (hash === "#missing") expectedBrokenRedirectFragments += 1;
			} else if (roll < 0.9) {
				edge = { kind: "asset", hash };
				url = `/doc.pdf${hash}`;
			} else {
				edge = { kind: "external", hash };
				url = `https://example.com/out${hash}`;
			}
			edges[i] = edge;
			files[`r-${i}/index.html`] = redirectHtml(url);
		}

		// Add page links both to redirects (with arbitrary hashes) and directly to /target/
		const links = [];
		let expectedBrokenPageFragments = 0;
		for (let i = 0; i < 6; i += 1) {
			const hash = hashPool[Math.floor(rng() * hashPool.length)];
			if (i < 4) {
				const targetIdx = Math.floor(rng() * nodeCount);
				links.push(`<a href="/r-${targetIdx}/${hash}">r${targetIdx}</a>`);
			} else {
				links.push(`<a href="/target/${hash}">t${i}</a>`);
				if (hash === "#missing") expectedBrokenPageFragments += 1;
			}
		}
		files["index.html"] = pageHtml({
			body: `<h2 id="ok">Home</h2>${links.join("")}`,
		});

		// Independent oracle for distinct cycles
		const state = new Array(nodeCount).fill(0);
		let expectedCycles = 0;
		for (let i = 0; i < nodeCount; i += 1) {
			if (state[i] !== 0) continue;
			const visited = [];
			let curr = i;
			while (curr !== null && state[curr] === 0) {
				state[curr] = 1;
				visited.push(curr);
				curr = edges[curr].kind === "node" ? edges[curr].targetIdx : null;
			}
			if (curr !== null && state[curr] === 1) expectedCycles += 1;
			for (const node of visited) state[node] = 2;
		}

		await withSyntheticDist(files, async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			const cycleErrors = result.errors.filter((error) =>
				/redirect cycle/i.test(error),
			);
			const redirectFragErrors = result.errors.filter((error) =>
				/redirect target fragment does not exist/i.test(error),
			);
			const pageFragErrors = result.errors.filter((error) =>
				/local reference fragment does not exist/i.test(error),
			);
			assert.equal(
				cycleErrors.length,
				expectedCycles,
				`trial ${trial}: cycles`,
			);
			assert.equal(
				redirectFragErrors.length,
				expectedBrokenRedirectFragments,
				`trial ${trial}: redirect fragments (${result.errors.join("; ")})`,
			);
			assert.equal(
				pageFragErrors.length,
				expectedBrokenPageFragments,
				`trial ${trial}: page fragments (${result.errors.join("; ")})`,
			);
			assert.equal(
				result.errors.length,
				expectedCycles +
					expectedBrokenRedirectFragments +
					expectedBrokenPageFragments,
				`trial ${trial}: total errors (${result.errors.join("; ")})`,
			);
		});
	}
});

test("regression: malformed intermediate fragments (#%ZZ) overwritten by subsequent meta refresh do not fail, while final-hop malformed fragments still fail", async () => {
	// Redirect chain: a -> /b/#%ZZ, b -> /#ok (valid in Chromium; lands on /#ok)
	await withSyntheticDist(
		{
			"index.html": pageHtml({ body: '<h2 id="ok">OK</h2>' }),
			"a/index.html": redirectHtml("/b/#%ZZ"),
			"b/index.html": redirectHtml("/#ok"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
		},
	);

	// Page link entering a redirect with #%ZZ, plus direct and final-hop #%ZZ that must still fail
	await withSyntheticDist(
		{
			"index.html": pageHtml({
				body: `
					<h2 id="ok">OK</h2>
					<a href="/a/#%ZZ">overwritten by refresh</a>
					<a href="/b/#%ZZ">overwritten by final refresh</a>
					<a href="/direct/#%ZZ">malformed direct non-redirect link</a>
				`,
			}),
			"direct/index.html": pageHtml({ body: '<h2 id="ok">Direct</h2>' }),
			"a/index.html": redirectHtml("/b/#%ZZ"),
			"b/index.html": redirectHtml("/direct/#ok"),
			"bad-final/index.html": redirectHtml("/direct/#%ZZ"),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.equal(
				result.errors.length,
				2,
				`expected 2 malformed-fragment errors (direct link + final hop), got: ${result.errors.join("; ")}`,
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("index.html: malformed fragment: /direct/#%ZZ"),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes(
						"bad-final/index.html: malformed redirect target fragment: /direct/#%ZZ",
					),
				),
			);
		},
	);
});

test("head discovery links pass when unique, within 2000 chars, and before style/script", async () => {
	await withSyntheticDist(
		{
			"posts/sample.md": "# Sample\n",
			"llms.txt": "# Site\n",
			"rss.xml": "<rss></rss>",
			"feed.json": "{}",
			"posts/sample/index.html": pageHtml({
				includeDiscoveryLinks: false,
				head: [
					'<link rel="alternate" type="text/markdown" href="/posts/sample.md" />',
					'<link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" />',
					'<link rel="alternate" type="application/rss+xml" title="Blog" href="/rss.xml" />',
					'<link rel="alternate" type="application/feed+json" title="Blog" href="/feed.json" />',
					"<script>window.x = 1;</script>",
					"<style>body{}</style>",
				].join(""),
				body: '<h1 data-pagefind-meta="title">Sample</h1><div class="markdown-content"><h2>Intro</h2></div>',
			}),
			"index.html": pageHtml({
				includeDiscoveryLinks: false,
				head: [
					'<link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" />',
					'<link rel="alternate" type="application/rss+xml" title="Blog" href="/rss.xml" />',
					'<link rel="alternate" type="application/feed+json" title="Blog" href="/feed.json" />',
					"<script>window.x = 1;</script>",
					"<style>body{}</style>",
				].join(""),
				body: "<p>Home</p>",
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.deepEqual(result.errors, []);
		},
	);
});

test("head discovery link invariants catch duplicates, late offsets, ordering after script/style, and non-post text/markdown", async () => {
	const padding = "x".repeat(2100);
	await withSyntheticDist(
		{
			"llms.txt": "# Site\n",
			"rss.xml": "<rss></rss>",
			"feed.json": "{}",
			"index.md": "# Home\n",
			"posts/sample.md": "# Sample\n",
			"index.html": pageHtml({
				includeDiscoveryLinks: false,
				head: [
					`<meta name="description" content="${padding}" />`,
					"<script>window.x = 1;</script>",
					"<style>body{}</style>",
					'<link rel="alternate" type="text/markdown" href="/index.md" />',
					'<link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" />',
					'<link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" />',
					'<link rel="alternate" type="application/rss+xml" title="Blog" href="/rss.xml" />',
					'<link rel="alternate" type="application/feed+json" title="Blog" href="/feed.json" />',
				].join(""),
				body: "<p>Home</p>",
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.ok(
				result.errors.some((error) =>
					error.includes("non-post page must not emit alternate text/markdown link"),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes('duplicate discovery link "llms.txt"'),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes('discovery link "llms.txt" ends at offset'),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("must appear before first <script>"),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("must appear before first <style>"),
				),
			);
		},
	);
});

test("head discovery link invariants catch missing required links and nested duplicate links inside <head>", async () => {
	await withSyntheticDist(
		{
			"llms.txt": "# Site\n",
			"rss.xml": "<rss></rss>",
			"feed.json": "{}",
			"index.html": pageHtml({
				includeDiscoveryLinks: false,
				body: "<p>Home</p>",
			}),
			"posts/missing-md/index.html": pageHtml({
				body: '<h1 data-pagefind-meta="title">Missing MD</h1><div class="markdown-content"><h2>Intro</h2></div>',
			}),
			"nested/index.html": pageHtml({
				head: '<noscript><link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt" /></noscript>',
				body: "<p>Nested</p>",
			}),
		},
		async (distDir) => {
			const result = await checkBuiltSiteInvariants(distDir);
			assert.ok(
				result.errors.includes(
					'index.html: missing required discovery link "llms.txt"',
				),
			);
			assert.ok(
				result.errors.includes(
					'index.html: missing required discovery link "rss.xml"',
				),
			);
			assert.ok(
				result.errors.includes(
					'index.html: missing required discovery link "feed.json"',
				),
			);
			assert.ok(
				result.errors.includes(
					'posts/missing-md/index.html: post page is missing required discovery link "text/markdown"',
				),
			);
			assert.ok(
				result.errors.includes(
					'nested/index.html: duplicate discovery link "llms.txt" (2 occurrences)',
				),
			);
		},
	);
});
