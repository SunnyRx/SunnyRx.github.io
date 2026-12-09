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
	return tree.children.map((heading) => heading.depth);
}

test("post headings keep their relative levels and start below the page title", () => {
	assert.deepEqual(
		transform([1, 3, 3, 6], ["/repo/src/content/posts/post.md"]),
		[2, 3, 3, 4],
	);
	assert.deepEqual(
		transform([3, 6, 3], ["src/content/posts/ja/post.md"]),
		[2, 3, 2],
	);
});

test("headings outside the posts collection are unchanged", () => {
	assert.deepEqual(
		transform([1, 3], ["/repo/src/content/spec/about.md"]),
		[1, 3],
	);
});

test("Windows source paths are recognized", () => {
	assert.deepEqual(
		transform([1, 2, 3], ["C:\\repo\\src\\content\\posts\\post.md"]),
		[2, 3, 4],
	);
});
