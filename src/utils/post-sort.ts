export type SortablePost = {
	id: string;
	data: {
		published: Date;
	};
};

export type SortableTranslation = {
	lang: string;
	slug: string;
};

/**
 * Deterministic comparator for blog posts sorted by publication date descending.
 *
 * Preconditions: `data.published` is a valid Date (enforced by the content
 * schema), and IDs are unique when distinct posts need a unique order.
 *
 * Same-date ties break by `id` in locale-independent UTF-16 code-unit order
 * (ascending) to make their order deterministic across machines.
 */
export function comparePostsByPublishedDate(
	a: SortablePost,
	b: SortablePost,
): number {
	const timeDiff = b.data.published.getTime() - a.data.published.getTime();
	if (timeDiff !== 0) return timeDiff < 0 ? -1 : 1;
	if (a.id < b.id) return -1;
	if (a.id > b.id) return 1;
	return 0;
}

/**
 * Put Chinese translations first while preserving the existing order within
 * each priority group (Array.prototype.sort is stable on supported runtimes).
 */
export function comparePostTranslations(
	a: SortableTranslation,
	b: SortableTranslation,
): number {
	return Number(a.lang !== "zh_CN") - Number(b.lang !== "zh_CN");
}
