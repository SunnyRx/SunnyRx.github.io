import { visit } from "unist-util-visit";

const postSourcePathPattern = /(?:^|\/)src\/content\/posts\//;

export function remarkNormalizePostHeadings() {
	return (tree, file) => {
		const sourcePaths = [...(file.history ?? []), file.path].filter(Boolean);
		const isPost = sourcePaths.some((sourcePath) =>
			postSourcePathPattern.test(sourcePath.replaceAll("\\", "/")),
		);
		if (!isPost) return;

		let firstSourceDepth = null;
		visit(tree, "heading", (heading) => {
			const sourceDepth = heading.depth;
			if (firstSourceDepth === null) firstSourceDepth = sourceDepth;

			const hProperties = { ...heading.data?.hProperties };
			const currentClasses = hProperties.className;
			const classNames = Array.isArray(currentClasses)
				? currentClasses
				: typeof currentClasses === "string"
					? currentClasses.split(/\s+/).filter(Boolean)
					: [];
			hProperties.className = [
				...new Set([...classNames, `post-heading-source-h${sourceDepth}`]),
			];
			heading.data = {
				...heading.data,
				hProperties,
			};

			// Anchor the outline to the first heading so later edits cannot renumber earlier headings.
			heading.depth = Math.max(
				2,
				Math.min(sourceDepth - firstSourceDepth + 2, 6),
			);
		});
	};
}
