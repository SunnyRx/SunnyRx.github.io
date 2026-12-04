const DESKTOP_BREAKPOINT_QUERY = "(min-width: 1024px)";
const BREAKPOINT_FOCUS_LOSS_TTL_MS = 200;
const NAVIGATION_EVENTS = [
	"swup:visit:start",
	"swup:link:self",
	"swup:link:anchor",
	"site:language-navigation",
];

function hasKeyword(keyword) {
	return typeof keyword === "string" && keyword.trim().length > 0;
}

export function createLatestSearch() {
	let requestGeneration = 0;

	async function runLatestSearch(
		keyword,
		performSearch,
		{ onResults, onError, onSearching, clearBeforeSearch = true },
	) {
		const generation = ++requestGeneration;

		if (!hasKeyword(keyword)) {
			onResults([]);
			onSearching(false);
			return;
		}

		if (clearBeforeSearch) {
			onResults([]);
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
	let displayedSource = null;
	let displayedQuery = "";

	let panelEl = null;
	let searchBarEl = null;
	let searchSwitchEl = null;
	let panelWasClosed = true;
	let updatingPanelInternally = false;
	let suppressNextDesktopFocus = false;

	const isPanelClosed = () =>
		Boolean(panelEl?.classList.contains("float-panel-closed"));

	const syncPanelInert = (closed) => {
		if (!panelEl) return;
		if ("inert" in panelEl) {
			panelEl.inert = closed;
		}
		if (closed) {
			panelEl.setAttribute?.("inert", "");
		} else {
			panelEl.removeAttribute?.("inert");
		}
	};

	const setPanelClosed = (closed) => {
		if (destroyed || !panelEl) return;
		updatingPanelInternally = true;
		try {
			if (closed) {
				panelEl.classList.add("float-panel-closed");
			} else {
				panelEl.classList.remove("float-panel-closed");
			}
			syncPanelInert(closed);
			panelWasClosed = closed;
		} finally {
			updatingPanelInternally = false;
		}
	};

	const clearDisplayedResults = () => {
		displayedSource = null;
		displayedQuery = "";
		if (!destroyed) {
			onResults([]);
		}
	};

	const cancelActiveSearch = ({ closePanel = false } = {}) => {
		pendingInitSource = null;
		runLatestSearch.cancel((searching) => {
			if (!destroyed) onSearching(searching);
		});
		clearDisplayedResults();
		if (closePanel) {
			setPanelClosed(true);
		}
	};

	const search = async (keyword, isDesktop) => {
		if (destroyed) return;

		if (hasKeyword(keyword) && !initialized) {
			return;
		}

		const source = isDesktop ? "desktop" : "mobile";
		const preserveDisplayedResults =
			hasKeyword(keyword) &&
			!isPanelClosed() &&
			displayedSource === source &&
			displayedQuery === keyword;
		let searchSettled = !hasKeyword(keyword);
		await runLatestSearch(
			keyword,
			async (searchKeyword) => {
				const pagefind = getPagefind();
				try {
					if (isProd && pagefindLoaded && pagefind) {
						const response = await pagefind.search(searchKeyword);
						return await Promise.all(
							response.results.map((item) => item.data()),
						);
					}
					if (isDev) {
						return devResults;
					}

					onError("Pagefind is not available in production environment.");
					return [];
				} finally {
					searchSettled = true;
				}
			},
			{
				clearBeforeSearch: !preserveDisplayedResults,
				onResults: (searchResults) => {
					if (destroyed) return;
					if (!isDesktop && isPanelClosed()) return;
					if (searchResults.length > 0) {
						displayedSource = source;
						displayedQuery = keyword;
					} else {
						displayedSource = null;
						displayedQuery = "";
					}
					onResults(searchResults);
					if (isDesktop && searchSettled) {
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
		if (!hasKeyword(keyword)) {
			pendingInitSource = null;
		} else if (isAwaitingPagefind()) {
			pendingInitSource = isDesktop ? "desktop" : "mobile";
		}
		return search(keyword, isDesktop);
	};

	const handleDesktopFocus = () => {
		if (destroyed || suppressNextDesktopFocus) return Promise.resolve();
		if (!hasKeyword(keywordDesktop)) {
			pendingInitSource = null;
		} else if (isAwaitingPagefind()) {
			pendingInitSource = "desktop";
		}
		return search(keywordDesktop, true);
	};

	const togglePanel = () => {
		if (destroyed || !panelEl) return;
		const willBeClosed = !isPanelClosed();
		setPanelClosed(willBeClosed);
		cancelActiveSearch();
		if (willBeClosed) {
			return;
		}
		if (hasKeyword(keywordMobile)) {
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
		if (sourceToRun === "desktop" && hasKeyword(keywordDesktop)) {
			void search(keywordDesktop, true);
		} else if (
			sourceToRun === "mobile" &&
			hasKeyword(keywordMobile) &&
			!isPanelClosed()
		) {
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
		matchMediaFn,
	}) => {
		destroyed = false;
		panelEl = panel ?? null;
		searchBarEl = searchBar ?? null;
		searchSwitchEl = searchSwitch ?? null;
		panelWasClosed = isPanelClosed();
		syncPanelInert(panelWasClosed);

		const isSearchTarget = (target) =>
			containsTarget(panelEl, target) ||
			containsTarget(searchBarEl, target) ||
			containsTarget(searchSwitchEl, target);

		const isUnfocusedOrBody = (activeElement) =>
			!activeElement ||
			activeElement === doc?.body ||
			activeElement === doc?.documentElement;

		let mediaQueryList = null;
		let unsubscribeViewportChange = null;
		let isDesktopViewport = null;
		let pendingBreakpointFocusTarget = null;
		let pendingBreakpointFocusTimer = null;
		let externalPointerActive = false;

		const clearPendingBreakpointFocusLoss = () => {
			pendingBreakpointFocusTarget = null;
			if (pendingBreakpointFocusTimer !== null) {
				clearTimeoutFn(pendingBreakpointFocusTimer);
				pendingBreakpointFocusTimer = null;
			}
		};

		const handleDocumentPointerDown = (event) => {
			if (destroyed) return;
			if (isSearchTarget(event?.target)) {
				externalPointerActive = false;
				return;
			}
			externalPointerActive = true;
			clearPendingBreakpointFocusLoss();
		};

		const handleDocumentPointerEnd = () => {
			externalPointerActive = false;
		};

		const dismissSearch = () => {
			if (destroyed) return;
			externalPointerActive = false;
			clearPendingBreakpointFocusLoss();
			cancelActiveSearch({ closePanel: true });
		};

		const handleDocumentClick = (event) => {
			externalPointerActive = false;
			if (isSearchTarget(event?.target)) {
				return;
			}
			dismissSearch();
		};

		const handleDocumentFocusOut = (event) => {
			if (destroyed || !mediaQueryList) return;
			if (externalPointerActive || event?.relatedTarget != null) {
				clearPendingBreakpointFocusLoss();
				return;
			}
			if (!isSearchTarget(event?.target)) return;
			const currentMatches = Boolean(mediaQueryList.matches);
			if (currentMatches === isDesktopViewport) {
				clearPendingBreakpointFocusLoss();
				return;
			}
			clearPendingBreakpointFocusLoss();
			pendingBreakpointFocusTarget = currentMatches;
			pendingBreakpointFocusTimer = setTimeoutFn(() => {
				pendingBreakpointFocusTimer = null;
				pendingBreakpointFocusTarget = null;
			}, BREAKPOINT_FOCUS_LOSS_TTL_MS);
		};

		const handleDocumentFocusIn = () => {
			if (destroyed) return;
			externalPointerActive = false;
			clearPendingBreakpointFocusLoss();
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

		doc?.addEventListener("pointerdown", handleDocumentPointerDown);
		doc?.addEventListener("pointerup", handleDocumentPointerEnd);
		doc?.addEventListener("pointercancel", handleDocumentPointerEnd);
		doc?.addEventListener("click", handleDocumentClick);
		doc?.addEventListener("focusout", handleDocumentFocusOut);
		doc?.addEventListener("focusin", handleDocumentFocusIn);
		for (const event of NAVIGATION_EVENTS) {
			doc?.addEventListener(event, dismissSearch);
		}

		const resolvedMatchMedia =
			typeof matchMediaFn === "function"
				? matchMediaFn
				: typeof doc?.defaultView?.matchMedia === "function"
					? doc.defaultView.matchMedia.bind(doc.defaultView)
					: typeof globalThis !== "undefined" &&
							typeof globalThis.matchMedia === "function"
						? globalThis.matchMedia.bind(globalThis)
						: null;

		const handleViewportChange = (event) => {
			if (destroyed || !mediaQueryList) return;
			const nextIsDesktop = Boolean(
				typeof event?.matches === "boolean"
					? event.matches
					: mediaQueryList.matches,
			);
			if (nextIsDesktop === isDesktopViewport) return;
			isDesktopViewport = nextIsDesktop;
			const pendingTarget = pendingBreakpointFocusTarget;
			clearPendingBreakpointFocusLoss();
			const activeElement = doc?.activeElement ?? null;
			const focusWasInSearch =
				isSearchTarget(activeElement) ||
				(pendingTarget === nextIsDesktop && isUnfocusedOrBody(activeElement));
			cancelActiveSearch({ closePanel: true });
			if (externalPointerActive || !focusWasInSearch) return;
			if (nextIsDesktop) {
				const desktopInput = searchBarEl?.querySelector?.("input");
				if (typeof desktopInput?.focus === "function") {
					suppressNextDesktopFocus = true;
					try {
						desktopInput.focus();
					} finally {
						suppressNextDesktopFocus = false;
					}
				}
			} else if (typeof searchSwitchEl?.focus === "function") {
				searchSwitchEl.focus();
			}
		};

		if (resolvedMatchMedia) {
			mediaQueryList = resolvedMatchMedia(DESKTOP_BREAKPOINT_QUERY) ?? null;
			if (mediaQueryList) {
				const mql = mediaQueryList;
				isDesktopViewport = Boolean(mql.matches);
				if (typeof mql.addEventListener === "function") {
					mql.addEventListener("change", handleViewportChange);
					unsubscribeViewportChange = () => {
						mql.removeEventListener?.("change", handleViewportChange);
					};
				} else if (typeof mql.addListener === "function") {
					mql.addListener(handleViewportChange);
					unsubscribeViewportChange = () => {
						mql.removeListener?.(handleViewportChange);
					};
				}
			}
		}

		let panelObserver = null;
		if (panelEl && typeof MutationObserverCtor === "function") {
			panelObserver = new MutationObserverCtor(() => {
				if (destroyed || updatingPanelInternally || !panelEl) return;
				const closedNow = isPanelClosed();
				if (!panelWasClosed && closedNow) {
					cancelActiveSearch();
				}
				syncPanelInert(closedNow);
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
			externalPointerActive = false;
			clearPendingBreakpointFocusLoss();
			doc?.removeEventListener("pointerdown", handleDocumentPointerDown);
			doc?.removeEventListener("pointerup", handleDocumentPointerEnd);
			doc?.removeEventListener("pointercancel", handleDocumentPointerEnd);
			doc?.removeEventListener("click", handleDocumentClick);
			doc?.removeEventListener("focusout", handleDocumentFocusOut);
			doc?.removeEventListener("focusin", handleDocumentFocusIn);
			for (const event of NAVIGATION_EVENTS) {
				doc?.removeEventListener(event, dismissSearch);
			}
			doc?.removeEventListener("pagefindready", handlePagefindReady);
			doc?.removeEventListener("pagefindloaderror", handlePagefindLoadError);
			if (unsubscribeViewportChange) {
				unsubscribeViewportChange();
				unsubscribeViewportChange = null;
			}
			mediaQueryList = null;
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
