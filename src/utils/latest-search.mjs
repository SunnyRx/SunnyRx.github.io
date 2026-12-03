export function createLatestSearch() {
	let requestGeneration = 0;

	return async function runLatestSearch(
		keyword,
		performSearch,
		{ onResults, onError, onSearching },
	) {
		const generation = ++requestGeneration;

		if (!keyword) {
			onResults([]);
			onSearching(false);
			return;
		}

		onSearching(true);
		try {
			const results = await performSearch(keyword);
			if (generation !== requestGeneration) return;
			onResults(results);
		} catch (error) {
			if (generation !== requestGeneration) return;
			onError(error);
			onResults([]);
		} finally {
			if (generation === requestGeneration) onSearching(false);
		}
	};
}
