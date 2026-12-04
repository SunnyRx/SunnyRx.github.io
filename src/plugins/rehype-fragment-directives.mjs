import { visit } from "unist-util-visit";

export function rehypeFragmentDirectives() {
	return (tree) => {
		visit(tree, "element", (node) => {
			const href = node.properties.href;
			if (node.tagName !== "a" || typeof href !== "string") return;

			const hashStart = href.indexOf("#");
			if (hashStart < 0 || !href.includes(":~:", hashStart + 1)) return;

			// Only a native navigation activates the browser's text highlight.
			node.properties.dataNoSwup = "";
		});
	};
}
