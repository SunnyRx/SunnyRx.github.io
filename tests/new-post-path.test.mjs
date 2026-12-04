import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rm,
	symlink,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseFrontmatter } from "@astrojs/markdown-remark";

const projectRoot = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"..",
);
const scriptPath = path.join(projectRoot, "scripts/new-post.js");

const EXPECTED_FRONTMATTER_KEYS = [
	"title",
	"published",
	"description",
	"image",
	"tags",
	"category",
	"draft",
	"lang",
	"translationKey",
];

const WINDOWS_RESERVED_NAME =
	/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i;

function withMarkdownExtension(filename) {
	return `${filename.replace(/\.md$/i, "")}.md`;
}

function isAllowedOnCurrentPlatform(filename) {
	if (process.platform !== "win32") return true;
	if (/[<>:"|?*]/.test(filename)) return false;
	if ([...filename].some((char) => char.charCodeAt(0) < 32)) return false;
	const segments = withMarkdownExtension(filename).split(/[\\/]/);
	return segments.every(
		(segment) =>
			segment.length > 0 &&
			!segment.endsWith(" ") &&
			!segment.endsWith(".") &&
			!WINDOWS_RESERVED_NAME.test(segment),
	);
}

function expectedOutputPath(root, filename) {
	return path.resolve(root, "src/content/posts", withMarkdownExtension(filename));
}

async function assertGeneratedPostFrontmatter(filePath, expectedTitle) {
	const raw = await readFile(filePath, "utf8");
	const { frontmatter } = parseFrontmatter(raw);
	assert.equal(typeof frontmatter.title, "string");
	assert.equal(frontmatter.title, expectedTitle);
	assert.deepEqual(Object.keys(frontmatter), EXPECTED_FRONTMATTER_KEYS);
	assert.ok(
		frontmatter.published instanceof Date &&
			!Number.isNaN(frontmatter.published.getTime()),
		`expected valid Date for published, got ${frontmatter.published}`,
	);
	assert.equal(frontmatter.description, "");
	assert.equal(frontmatter.image, "");
	assert.deepEqual(frontmatter.tags, []);
	assert.equal(frontmatter.category, "");
	assert.equal(frontmatter.draft, false);
	assert.equal(frontmatter.lang, "zh_CN");
	assert.equal(frontmatter.translationKey, "");
}

function mulberry32(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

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
		const created = path.join(root, "src/content/posts/hello.md");
		assert.equal(existsSync(created), true);
		await assertGeneratedPostFrontmatter(created, "hello");
	});
});

test("keeps supported nested post paths inside the posts directory", async () => {
	await createTempProject(async (root) => {
		const result = runNewPost(root, "2026/hello.md");
		assert.equal(result.status, 0, result.stderr);
		const created = path.join(root, "src/content/posts/2026/hello.md");
		assert.equal(existsSync(created), true);
		await assertGeneratedPostFrontmatter(created, "2026/hello.md");
	});
});

test("normalizes Markdown extensions to lower case and rejects MDX without creating a file", async () => {
	await createTempProject(async (root) => {
		const normalized = runNewPost(root, "hello.MD");
		assert.equal(normalized.status, 0, normalized.stderr);
		const unsupported = runNewPost(root, "ignored.MDX");
		assert.notEqual(unsupported.status, 0);
		assert.match(unsupported.stderr, /MDX posts are not supported/);
		assert.deepEqual(await readdir(path.join(root, "src/content/posts")), [
			"hello.md",
		]);
	});
});

test("does not overwrite an existing post file", async () => {
	await createTempProject(async (root) => {
		const target = path.join(root, "src/content/posts/existing.md");
		await writeFile(target, "original-content", "utf8");
		const result = runNewPost(root, "existing");
		assert.notEqual(result.status, 0);
		assert.match(result.stderr, /already exists/);
		assert.equal(await readFile(target, "utf8"), "original-content");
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

test("preserves exact string title for YAML-sensitive and special filenames via parseFrontmatter", async () => {
	const cases = [
		"true",
		"false",
		"null",
		"~",
		"123",
		"0x10",
		"2026-12-03",
		"hello # note",
		"demo: broken",
		"[a, b]",
		"{a: 1}",
		"- list-item",
		"&anchor",
		"*alias",
		"!tag",
		"%directive",
		"@at",
		"`backtick`",
		"'single-quoted'",
		'"double-quoted"',
		"back\\slash",
		"  leading and trailing  ",
		"日本語 テスト café",
		"---",
		"safe-title\ndraft: true",
		"2026/true.md",
	];

	await createTempProject(async (root) => {
		for (const filename of cases) {
			if (!isAllowedOnCurrentPlatform(filename)) continue;
			const result = runNewPost(root, filename);
			assert.equal(
				result.status,
				0,
				`expected success for ${JSON.stringify(filename)}: ${result.stderr}`,
			);
			const created = expectedOutputPath(root, filename);
			assert.equal(existsSync(created), true, `missing file for ${filename}`);
			await assertGeneratedPostFrontmatter(created, filename);
		}
	});
});

test("generated valid filenames round-trip exact string titles through parseFrontmatter", async () => {
	const rng = mulberry32(0x5eede115);
	const tokens = [
		"true",
		"false",
		"null",
		"~",
		"42",
		"2026-01-01",
		" # comment",
		": value",
		"- item",
		"[x]",
		"{k: 1}",
		"'q'",
		'"dq"',
		"\\",
		"&ref",
		"!bang",
		"%pct",
		"?q",
		"@at",
		"`bt`",
		"  ",
		"日本語",
		"中文标题",
		"café",
		"---",
		"\ndraft: true",
	];
	const extensions = ["", ".md", ".MD"];

	await createTempProject(async (root) => {
		const seenPaths = new Set();
		let checked = 0;

		for (let i = 0; i < 80; i += 1) {
			const partCount = 1 + Math.floor(rng() * 3);
			let name = `p${i}-`;
			for (let j = 0; j < partCount; j += 1) {
				name += tokens[Math.floor(rng() * tokens.length)];
			}
			if (rng() < 0.25) {
				name = `nested-${i % 4}/${name}`;
			}
			name += extensions[Math.floor(rng() * extensions.length)];
			if (!isAllowedOnCurrentPlatform(name)) continue;

			const outPath = expectedOutputPath(root, name);
			if (seenPaths.has(outPath)) continue;
			seenPaths.add(outPath);

			const result = runNewPost(root, name);
			assert.equal(
				result.status,
				0,
				`expected success for generated ${JSON.stringify(name)}: ${result.stderr}`,
			);
			await assertGeneratedPostFrontmatter(outPath, name);
			checked += 1;
		}

		assert.ok(
			checked >= 40,
			`expected at least 40 generated cases, ran ${checked}`,
		);
	});
});

test(
	"Windows test cases exclude reserved device names",
	{ skip: process.platform !== "win32" },
	() => {
		for (const name of ["CON", "con.txt", "COM1", "COM¹", "lpt².md", "LPT³"]) {
			assert.equal(isAllowedOnCurrentPlatform(name), false, name);
		}
		assert.equal(isAllowedOnCurrentPlatform("COM4-not-a-device"), true);
	},
);
