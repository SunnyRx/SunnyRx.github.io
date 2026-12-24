import assert from "node:assert/strict";
import test from "node:test";
import { remarkNormalizePostHeadings } from "../src/plugins/remark-normalize-post-headings.mjs";

function transform(depths, history) {
	const tree = {
		type: "root",
		children: depths.map((depth) => ({
			type: "heading",
			depth,
			children: [],
		})),
	};
	remarkNormalizePostHeadings()(tree, { history });
	return tree.children;
}

const depthsOf = (nodes) => nodes.map((heading) => heading.depth);

test("post headings start at h2 and preserve source-level distances from the first heading", () => {
	const headings = transform([1, 3, 3, 6], ["/repo/src/content/posts/post.md"]);
	assert.deepEqual(depthsOf(headings), [2, 4, 4, 6]);
	assert.deepEqual(
		headings.map((heading) => heading.data.hProperties.className),
		[
			["post-heading-source-h1"],
			["post-heading-source-h3"],
			["post-heading-source-h3"],
			["post-heading-source-h6"],
		],
	);

	assert.deepEqual(
		depthsOf(transform([3, 6, 3], ["src/content/posts/ja/post.md"])),
		[2, 5, 2],
	);
});

test("adding a later heading level does not renumber earlier headings", () => {
	const history = ["/repo/src/content/posts/post.md"];
	const original = depthsOf(transform([1, 3], history));
	const expanded = depthsOf(transform([1, 3, 2], history));

	assert.deepEqual(original, [2, 4]);
	assert.deepEqual(expanded, [2, 4, 3]);
	assert.deepEqual(expanded.slice(0, original.length), original);
});

test("headings outside the posts collection are unchanged", () => {
	const headings = transform([1, 3], ["/repo/src/content/spec/about.md"]);
	assert.deepEqual(depthsOf(headings), [1, 3]);
	assert.equal(headings[0].data, undefined);
});

test("Windows source paths are recognized", () => {
	assert.deepEqual(
		depthsOf(transform([3, 4], ["C:\\repo\\src\\content\\posts\\post.md"])),
		[2, 3],
	);
});
