import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
	comparePostsByPublishedDate,
	comparePostTranslations,
} from "../src/utils/post-sort.ts";

function createPrng(seed) {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), 1 | state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function shuffleDeterministic(items, rand) {
	const copy = [...items];
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1));
		[copy[i], copy[j]] = [copy[j], copy[i]];
	}
	return copy;
}

function makePost(id, isoDate) {
	return {
		id,
		data: {
			published: new Date(isoDate),
		},
	};
}

function assertAntisymmetric(cmp, a, b, label) {
	const ab = cmp(a, b);
	const ba = cmp(b, a);
	if (ab === 0) {
		assert.equal(ba, 0, `${label}: expected symmetric zero`);
		return;
	}
	assert.equal(
		Math.sign(ab),
		-Math.sign(ba),
		`${label}: expected opposite signs`,
	);
}

test("content-utils delegates post and translation sorting to post-sort comparators", async () => {
	const source = await readFile(
		new URL("../src/utils/content-utils.ts", import.meta.url),
		"utf8",
	);
	assert.match(source, /allBlogPosts\.sort\(comparePostsByPublishedDate\)/);
	assert.match(source, /\.sort\(comparePostTranslations\)/);
});

test("same-date 2023-03-11 posts preserve deterministic ascending id order", () => {
	const posts = [
		makePost(
			"generating-prompt-with-chatgpt-and-dreamlike-anime",
			"2023-03-11",
		),
		makePost("casual-talk-about-subnautica", "2023-03-11"),
		makePost("form-jekyll-to-nobelium", "2023-03-11"),
	];

	const sorted = [...posts].sort(comparePostsByPublishedDate);
	assert.deepEqual(
		sorted.map((post) => post.id),
		[
			"casual-talk-about-subnautica",
			"form-jekyll-to-nobelium",
			"generating-prompt-with-chatgpt-and-dreamlike-anime",
		],
	);
});

test("comparator satisfies reflexivity and antisymmetry on identical and same-date posts", () => {
	const a = makePost("casual-talk-about-subnautica", "2023-03-11");
	const b = makePost("form-jekyll-to-nobelium", "2023-03-11");
	const jaA = makePost("ja/focus-maid", "2024-12-07");
	const zhA = makePost("focus-maid", "2024-12-07");

	assert.equal(comparePostsByPublishedDate(a, a), 0);
	assert.equal(comparePostsByPublishedDate(b, b), 0);
	assertAntisymmetric(comparePostsByPublishedDate, a, b, "same-date zh posts");
	assert.equal(comparePostsByPublishedDate(a, b), -1);
	assert.equal(comparePostsByPublishedDate(b, a), 1);

	assertAntisymmetric(
		comparePostsByPublishedDate,
		zhA,
		jaA,
		"same-date zh/ja posts",
	);
	assert.equal(comparePostsByPublishedDate(zhA, jaA), -1);
	assert.equal(comparePostsByPublishedDate(jaA, zhA), 1);
});

test("tie-break uses locale-independent code-unit order rather than localeCompare", () => {
	const upper = makePost("B-post", "2024-01-01");
	const lower = makePost("a-post", "2024-01-01");
	// In UTF-16 code units, 'B' (66) < 'a' (97), whereas many locales sort 'a' before 'B'.
	assert.equal(comparePostsByPublishedDate(upper, lower), -1);
	assert.equal(comparePostsByPublishedDate(lower, upper), 1);
});

test("deterministic generative properties: reflexivity, antisymmetry, transitivity, permutation invariance, and descending date order", () => {
	const rand = createPrng(0x20230311);
	const datePool = [
		"2020-01-06",
		"2023-03-11",
		"2023-11-24",
		"2024-12-05",
		"2024-12-07",
		"2025-12-31",
		"2026-03-06",
	];
	const idPrefixes = ["", "ja/", "2023-", "a-", "B-", "z-"];

	for (let trial = 0; trial < 40; trial++) {
		const size = 6 + Math.floor(rand() * 10);
		const usedIds = new Set();
		const posts = [];

		while (posts.length < size) {
			const prefix = idPrefixes[Math.floor(rand() * idPrefixes.length)];
			const suffix = `post-${Math.floor(rand() * 30)}`;
			const id = `${prefix}${suffix}`;
			if (usedIds.has(id)) continue;
			usedIds.add(id);
			// Intentionally draw from a small date pool so duplicate dates occur frequently.
			const date = datePool[Math.floor(rand() * datePool.length)];
			posts.push(makePost(id, date));
		}

		// Reflexivity & Antisymmetry
		for (let i = 0; i < posts.length; i++) {
			assert.equal(
				comparePostsByPublishedDate(posts[i], posts[i]),
				0,
				`reflexivity failed for ${posts[i].id}`,
			);
			for (let j = i + 1; j < posts.length; j++) {
				assertAntisymmetric(
					comparePostsByPublishedDate,
					posts[i],
					posts[j],
					`antisymmetry (${posts[i].id}, ${posts[j].id})`,
				);
			}
		}

		// Transitivity on all triples
		for (let i = 0; i < posts.length; i++) {
			for (let j = 0; j < posts.length; j++) {
				const ij = comparePostsByPublishedDate(posts[i], posts[j]);
				if (ij > 0) continue;
				for (let k = 0; k < posts.length; k++) {
					const jk = comparePostsByPublishedDate(posts[j], posts[k]);
					if (jk > 0) continue;
					const ik = comparePostsByPublishedDate(posts[i], posts[k]);
					assert.ok(
						ik <= 0,
						`transitivity failed for (${posts[i].id}, ${posts[j].id}, ${posts[k].id})`,
					);
				}
			}
		}

		// Permutation invariance & descending date order
		const baseline = [...posts].sort(comparePostsByPublishedDate);
		const baselineIds = baseline.map((post) => post.id);

		for (let i = 0; i < baseline.length - 1; i++) {
			const curTime = baseline[i].data.published.getTime();
			const nextTime = baseline[i + 1].data.published.getTime();
			assert.ok(
				curTime >= nextTime,
				`descending date order failed at index ${i}`,
			);
			if (curTime === nextTime) {
				assert.ok(
					baseline[i].id < baseline[i + 1].id,
					`same-date ascending id tie-break failed at index ${i}`,
				);
			}
		}

		for (let perm = 0; perm < 8; perm++) {
			const shuffled = shuffleDeterministic(posts, rand);
			const sorted = shuffled.sort(comparePostsByPublishedDate);
			assert.deepEqual(
				sorted.map((post) => post.id),
				baselineIds,
				`permutation invariance failed on trial ${trial}, perm ${perm}`,
			);
		}
	}
});

test("translation comparator keeps zh_CN before ja and satisfies comparator laws", () => {
	const zh = { lang: "zh_CN", slug: "focus-maid" };
	const ja = { lang: "ja", slug: "ja/focus-maid" };
	const zhAlt = { lang: "zh_CN", slug: "another-post" };
	const en = { lang: "en", slug: "en/focus-maid" };
	const items = [ja, zh, zhAlt, en];

	for (const a of items) {
		assert.equal(comparePostTranslations(a, a), 0);
		for (const b of items) {
			assertAntisymmetric(
				comparePostTranslations,
				a,
				b,
				`translation (${a.lang}:${a.slug}, ${b.lang}:${b.slug})`,
			);
			for (const c of items) {
				if (
					comparePostTranslations(a, b) <= 0 &&
					comparePostTranslations(b, c) <= 0
				) {
					assert.ok(comparePostTranslations(a, c) <= 0);
				}
			}
		}
	}

	assert.deepEqual(
		[ja, zh].sort(comparePostTranslations).map((item) => item.lang),
		["zh_CN", "ja"],
	);
	assert.deepEqual(
		[zh, ja].sort(comparePostTranslations).map((item) => item.lang),
		["zh_CN", "ja"],
	);
});

test("translation sort preserves upstream order within priority groups", () => {
	const items = [
		{ lang: "ja", slug: "ja/newer-z" },
		{ lang: "zh_CN", slug: "zh/first" },
		{ lang: "en", slug: "en/middle" },
		{ lang: "ja", slug: "ja/older-a" },
		{ lang: "zh_CN", slug: "zh/second" },
	];
	assert.deepEqual(
		[...items].sort(comparePostTranslations).map((item) => item.slug),
		["zh/first", "zh/second", "ja/newer-z", "en/middle", "ja/older-a"],
	);
});
