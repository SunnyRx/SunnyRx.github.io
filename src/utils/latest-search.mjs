export function createLatestSearch() {
	let requestGeneration = 0;

	async function runLatestSearch(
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
	}

	runLatestSearch.cancel = (onSearching) => {
		requestGeneration += 1;
		onSearching?.(false);
	};

	return runLatestSearch;
}

function containsTarget(element, target) {
	if (!element || !target) return false;
	return (
		element === target ||
		(typeof element.contains === "function" && element.contains(target))
	);
}

export function createSearchSession({
	isProd,
	isDev,
	devResults = [],
	getPagefind,
	onResults,
	onSearching,
	onError = (error) => console.error("Search error:", error),
	onWarn = (message) => console.warn(message),
	onLog = (...args) => console.log(...args),
	fallbackTimeoutMs = 2000,
}) {
	const runLatestSearch = createLatestSearch();

	let initialized = false;
	let pagefindLoaded = false;
	let destroyed = false;
	let keywordDesktop = "";
	let keywordMobile = "";
	let pendingInitSource = null;

	let panelEl = null;
	let searchBarEl = null;
	let searchSwitchEl = null;
	let panelWasClosed = true;
	let updatingPanelInternally = false;

	const isPanelClosed = () =>
		Boolean(panelEl?.classList.contains("float-panel-closed"));

	const setPanelClosed = (closed) => {
		if (destroyed || !panelEl) return;
		updatingPanelInternally = true;
		try {
			if (closed) {
				panelEl.classList.add("float-panel-closed");
			} else {
				panelEl.classList.remove("float-panel-closed");
			}
			panelWasClosed = closed;
		} finally {
			updatingPanelInternally = false;
		}
	};

	const cancelActiveSearch = ({ closePanel = false } = {}) => {
		pendingInitSource = null;
		runLatestSearch.cancel((searching) => {
			if (!destroyed) onSearching(searching);
		});
		if (closePanel) {
			setPanelClosed(true);
		}
	};

	const search = async (keyword, isDesktop) => {
		if (destroyed) return;

		if (keyword && !initialized) {
			return;
		}

		await runLatestSearch(
			keyword,
			async (searchKeyword) => {
				const pagefind = getPagefind();
				if (isProd && pagefindLoaded && pagefind) {
					const response = await pagefind.search(searchKeyword);
					return Promise.all(response.results.map((item) => item.data()));
				}
				if (isDev) {
					return devResults;
				}

				onError("Pagefind is not available in production environment.");
				return [];
			},
			{
				onResults: (searchResults) => {
					if (destroyed) return;
					if (!isDesktop && isPanelClosed()) return;
					onResults(searchResults);
					if (isDesktop) {
						setPanelClosed(searchResults.length === 0);
					}
				},
				onError: (error) => {
					if (destroyed) return;
					onError(error);
				},
				onSearching: (searching) => {
					if (destroyed) return;
					onSearching(searching);
				},
			},
		);
	};

	const isAwaitingPagefind = () => !initialized || (isProd && !pagefindLoaded);

	const handleInput = (keyword, isDesktop) => {
		if (destroyed) return Promise.resolve();
		if (isDesktop) {
			keywordDesktop = keyword;
		} else {
			keywordMobile = keyword;
		}
		if (!keyword) {
			pendingInitSource = null;
		} else if (isAwaitingPagefind()) {
			pendingInitSource = isDesktop ? "desktop" : "mobile";
		}
		return search(keyword, isDesktop);
	};

	const handleDesktopFocus = () => {
		if (destroyed) return Promise.resolve();
		if (keywordDesktop && isAwaitingPagefind()) {
			pendingInitSource = "desktop";
		}
		return search(keywordDesktop, true);
	};

	const togglePanel = () => {
		if (destroyed || !panelEl) return;
		const willBeClosed = !isPanelClosed();
		setPanelClosed(willBeClosed);
		if (willBeClosed) {
			cancelActiveSearch();
			return;
		}
		if (keywordMobile) {
			if (isAwaitingPagefind()) {
				pendingInitSource = "mobile";
			}
			if (initialized) {
				void search(keywordMobile, false);
			}
		}
	};

	const initializeSearch = (forcedPagefindLoaded) => {
		if (destroyed) return;
		initialized = true;
		const pagefind = getPagefind();
		pagefindLoaded =
			typeof forcedPagefindLoaded === "boolean"
				? forcedPagefindLoaded
				: Boolean(pagefind && typeof pagefind.search === "function");
		onLog("Pagefind status on init:", pagefindLoaded);

		if (forcedPagefindLoaded === false && !isDev) {
			pendingInitSource = null;
			return;
		}
		if (isProd && !pagefindLoaded) {
			return;
		}

		const sourceToRun = pendingInitSource;
		pendingInitSource = null;
		if (sourceToRun === "desktop" && keywordDesktop) {
			void search(keywordDesktop, true);
		} else if (sourceToRun === "mobile" && keywordMobile && !isPanelClosed()) {
			void search(keywordMobile, false);
		}
	};

	const mount = ({
		doc,
		panel,
		searchBar,
		searchSwitch,
		MutationObserverCtor = typeof MutationObserver !== "undefined"
			? MutationObserver
			: undefined,
		setTimeoutFn = setTimeout,
		clearTimeoutFn = clearTimeout,
	}) => {
		destroyed = false;
		panelEl = panel ?? null;
		searchBarEl = searchBar ?? null;
		searchSwitchEl = searchSwitch ?? null;
		panelWasClosed = isPanelClosed();

		const handleDocumentClick = (event) => {
			if (destroyed) return;
			const target = event?.target;
			if (
				containsTarget(panelEl, target) ||
				containsTarget(searchBarEl, target) ||
				containsTarget(searchSwitchEl, target)
			) {
				return;
			}
			cancelActiveSearch({ closePanel: true });
		};

		const handlePagefindReady = () => {
			onLog("Pagefind ready event received.");
			initializeSearch();
		};

		const handlePagefindLoadError = () => {
			onWarn(
				"Pagefind load error event received. Search functionality will be limited.",
			);
			initializeSearch(false);
		};

		doc?.addEventListener("click", handleDocumentClick);

		let panelObserver = null;
		if (panelEl && typeof MutationObserverCtor === "function") {
			panelObserver = new MutationObserverCtor(() => {
				if (destroyed || updatingPanelInternally || !panelEl) return;
				const closedNow = isPanelClosed();
				if (!panelWasClosed && closedNow) {
					cancelActiveSearch();
				}
				panelWasClosed = closedNow;
			});
			panelObserver.observe(panelEl, {
				attributes: true,
				attributeFilter: ["class"],
			});
		}

		let fallbackTimer = null;
		if (isDev) {
			onLog("Pagefind is not available in development mode. Using mock data.");
			initializeSearch(false);
		} else {
			doc?.addEventListener("pagefindready", handlePagefindReady);
			doc?.addEventListener("pagefindloaderror", handlePagefindLoadError);
			fallbackTimer = setTimeoutFn(() => {
				if (!initialized && !destroyed) {
					onLog("Fallback: Initializing search after timeout.");
					initializeSearch();
				}
			}, fallbackTimeoutMs);
		}

		return () => {
			destroyed = true;
			cancelActiveSearch();
			doc?.removeEventListener("click", handleDocumentClick);
			doc?.removeEventListener("pagefindready", handlePagefindReady);
			doc?.removeEventListener("pagefindloaderror", handlePagefindLoadError);
			if (fallbackTimer !== null) {
				clearTimeoutFn(fallbackTimer);
				fallbackTimer = null;
			}
			panelObserver?.disconnect();
			panelObserver = null;
			panelEl = null;
			searchBarEl = null;
			searchSwitchEl = null;
		};
	};

	return {
		mount,
		handleInput,
		handleDesktopFocus,
		togglePanel,
		cancelActiveSearch,
	};
}
