import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

function pageHtml({
	body = "",
	head = "",
	toc = "",
	includeMain = true,
	includeToc = true,
} = {}) {
	const mainBlock = includeMain ? `<main>${body}</main>` : body;
	const tocBlock = includeToc
		? `<div id="toc"><table-of-contents>${toc}</table-of-contents></div>`
		: "";
	return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  ${head}
</head>
<body>
  ${mainBlock}
  ${tocBlock}
</body>
</html>`;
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
			"empty": null,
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
			assert.equal(result.errors.length, 4, `unexpected errors: ${result.errors.join("; ")}`);
			assert.ok(result.errors.some((error) => error.includes("/a.png")));
			assert.ok(result.errors.some((error) => error.includes("/dir")));
			assert.ok(result.errors.some((error) => error.includes("/empty/")));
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
			assert.equal(result.errors.length, 3, `unexpected errors: ${result.errors.join("; ")}`);
			assert.ok(
				result.errors.some((error) => error.includes("/post/#missing-heading")),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("/old-post/#missing-via-redirect"),
				),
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
				result.errors.some((error) => error.includes("expected one <main>, found 2")),
			);
			assert.ok(
				result.errors.some((error) => error.includes('duplicate id="dup-1"')),
			);
			assert.ok(
				result.errors.some((error) => error.includes("/missing.png")),
			);
			assert.ok(
				result.errors.some((error) => error.includes("#missing-toc-heading")),
			);
			assert.ok(
				result.errors.some((error) => error.includes("malformed TOC fragment")),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("broken-redirect/index.html: redirect target does not exist"),
				),
			);
			assert.ok(
				result.errors.some((error) =>
					error.includes("broken-fragment-redirect/index.html: redirect target fragment does not exist"),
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
