import { visit } from "unist-util-visit";

const postSourcePathPattern = /(?:^|\/)src\/content\/posts\//;

export function remarkNormalizePostHeadings() {
	return (tree, file) => {
		const sourcePaths = [...(file.history ?? []), file.path].filter(Boolean);
		const isPost = sourcePaths.some((sourcePath) =>
			postSourcePathPattern.test(sourcePath.replaceAll("\\", "/")),
		);
		if (!isPost) return;

		const sourceDepths = new Set();
		visit(tree, "heading", (heading) => sourceDepths.add(heading.depth));
		if (sourceDepths.size === 0) return;

		const normalizedDepths = new Map(
			[...sourceDepths]
				.sort((left, right) => left - right)
				.map((depth, index) => [depth, Math.min(index + 2, 6)]),
		);
		visit(tree, "heading", (heading) => {
			heading.depth = normalizedDepths.get(heading.depth) ?? heading.depth;
		});
	};
}
