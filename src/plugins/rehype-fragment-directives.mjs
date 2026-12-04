import { visit } from "unist-util-visit";

export function rehypeFragmentDirectives({ site }) {
	const siteOrigin = new URL(site).origin;

	return (tree) => {
		visit(tree, "element", (node) => {
			const href = node.properties.href;
			if (node.tagName !== "a" || typeof href !== "string") return;

			const hashStart = href.indexOf("#");
			if (hashStart < 0 || !href.includes(":~:", hashStart + 1)) return;

			// Keep same-site links on the current host when browsing a preview.
			if (href.startsWith(`${siteOrigin}/`)) {
				const localHref = href.slice(siteOrigin.length);
				if (!/^\/[/\\]/.test(localHref)) node.properties.href = localHref;
			}

			// Only a native navigation activates the browser's text highlight.
			node.properties.dataNoSwup = "";
		});
	};
}
