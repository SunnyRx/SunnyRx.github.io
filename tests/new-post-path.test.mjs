import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const scriptPath = path.join(projectRoot, "scripts/new-post.js");

async function createTempProject(run) {
	const root = await mkdtemp(path.join(tmpdir(), "new-post-test-"));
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

test("generated relative paths that escape posts are rejected", async () => {
	await createTempProject(async (root) => {
		const postsDirectory = path.join(root, "src/content/posts");
		for (let prefixDepth = 0; prefixDepth <= 3; prefixDepth += 1) {
			const prefix = Array.from(
				{ length: prefixDepth },
				(_, index) => `nested-${index}`,
			);
			for (let extraParents = 1; extraParents <= 3; extraParents += 1) {
				const filename = [
					...prefix,
					...Array(prefixDepth + extraParents).fill(".."),
					`outside-${prefixDepth}-${extraParents}.md`,
				].join("/");
				const target = path.resolve(postsDirectory, filename);
				const relativeTarget = path.relative(postsDirectory, target);
				assert.ok(
					relativeTarget === ".." || relativeTarget.startsWith(`..${path.sep}`),
					`expected generated target to escape posts: ${filename}`,
				);
				const result = runNewPost(root, filename);
				assert.notEqual(result.status, 0, `expected rejection for ${filename}`);
				assert.equal(existsSync(target), false);
			}
		}
	});
});

test("rejects a posts directory link that would redirect a write outside the posts directory", async () => {
	await createTempProject(async (root) => {
		const postsDirectory = path.join(root, "src/content/posts");
		const dirLinkType = process.platform === "win32" ? "junction" : "dir";
		await symlink(root, path.join(postsDirectory, "escape"), dirLinkType);
		const outsideTarget = path.join(root, "escaped-through-symlink.md");
		const result = runNewPost(root, "escape/escaped-through-symlink.md");

		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /must resolve inside the posts directory/);
		assert.equal(existsSync(outsideTarget), false);
	});
});

test("rejects a dangling file symlink inside posts before creating an outside target", async (t) => {
	await createTempProject(async (root) => {
		const postsDirectory = path.join(root, "src/content/posts");
		const danglingTarget = path.join(root, "dangling-target.md");
		try {
			await symlink(
				danglingTarget,
				path.join(postsDirectory, "dangling.md"),
				"file",
			);
		} catch (error) {
			if (
				process.platform === "win32" &&
				(error?.code === "EPERM" || error?.code === "EACCES")
			) {
				t.skip("file symlinks require elevated privileges on Windows");
				return;
			}
			throw error;
		}
		const danglingResult = runNewPost(root, "dangling.md");
		assert.notEqual(danglingResult.status, 0);
		assert.equal(existsSync(danglingTarget), false);
	});
});
