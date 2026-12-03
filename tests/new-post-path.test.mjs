import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const scriptPath = path.join(projectRoot, "scripts/new-post.js");

async function createTempProject(run) {
	const root = await mkdtemp(
		path.join(process.env.TMPDIR ?? "/tmp", "new-post-test-"),
	);
	await mkdir(path.join(root, "src/content/posts"), { recursive: true });
	try {
		await run(root);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}

function runNewPost(root, filename) {
	return spawnSync(process.execPath, [scriptPath, filename], {
		cwd: root,
		encoding: "utf8",
	});
}

test("creates a regular post inside the posts directory", async () => {
	await createTempProject(async (root) => {
		const result = runNewPost(root, "hello");
		assert.equal(result.status, 0, result.stderr);
		assert.equal(
			existsSync(path.join(root, "src/content/posts/hello.md")),
			true,
		);
	});
});

test("keeps supported nested post paths inside the posts directory", async () => {
	await createTempProject(async (root) => {
		const result = runNewPost(root, "2026/hello.md");
		assert.equal(result.status, 0, result.stderr);
		assert.equal(
			existsSync(path.join(root, "src/content/posts/2026/hello.md")),
			true,
		);
	});
});

test("rejects traversal paths before creating anything outside posts", async () => {
	await createTempProject(async (root) => {
		for (const filename of [
			"../escape.md",
			"../../outside.md",
			"nested/../../outside.md",
		]) {
			const target = path.resolve(root, "src/content/posts", filename);
			const result = runNewPost(root, filename);
			assert.notEqual(result.status, 0, `expected rejection for ${filename}`);
			assert.match(result.stderr, /must resolve inside the posts directory/);
			assert.equal(
				existsSync(target),
				false,
				`unexpected file created at ${target}`,
			);
		}
	});
});
