export type LatestSearchHandlers<T> = {
	onResults: (results: T[]) => void;
	onError: (error: unknown) => void;
	onSearching: (searching: boolean) => void;
	clearBeforeSearch?: boolean;
};

export type LatestSearchRunner<T> = ((
	keyword: string,
	performSearch: (keyword: string) => Promise<T[]>,
	handlers: LatestSearchHandlers<T>,
) => Promise<void>) & {
	cancel: (onSearching?: (searching: boolean) => void) => void;
};

export function createLatestSearch<T>(): LatestSearchRunner<T>;

export type PagefindLike<T> = {
	search: (query: string) => Promise<{
		results: Array<{
			data: () => Promise<T>;
		}>;
	}>;
};

export type SearchSessionOptions<T> = {
	isProd: boolean;
	isDev: boolean;
	devResults?: T[];
	getPagefind: () => PagefindLike<T> | undefined;
	onResults: (results: T[]) => void;
	onSearching: (searching: boolean) => void;
	onError?: (error: unknown) => void;
	onWarn?: (message: string) => void;
	onLog?: (...args: unknown[]) => void;
	fallbackTimeoutMs?: number;
};

export type MediaQueryListLike = {
	matches: boolean;
	addEventListener?: (
		type: "change",
		listener: (event: { matches: boolean }) => void,
	) => void;
	removeEventListener?: (
		type: "change",
		listener: (event: { matches: boolean }) => void,
	) => void;
	addListener?: (listener: (event: { matches: boolean }) => void) => void;
	removeListener?: (listener: (event: { matches: boolean }) => void) => void;
};

export type SearchSessionMountOptions = {
	doc:
		| (Pick<Document, "addEventListener" | "removeEventListener"> & {
				activeElement?: EventTarget | null;
				body?: EventTarget | null;
				documentElement?: EventTarget | null;
				defaultView?: {
					matchMedia?: (query: string) => MediaQueryListLike;
				} | null;
		  })
		| null;
	panel: HTMLElement | null;
	searchBar: HTMLElement | null;
	searchSwitch: HTMLElement | null;
	MutationObserverCtor?: typeof MutationObserver;
	setTimeoutFn?: typeof setTimeout;
	clearTimeoutFn?: typeof clearTimeout;
	matchMediaFn?: (query: string) => MediaQueryListLike | null;
};

export type SearchSession = {
	mount: (options: SearchSessionMountOptions) => () => void;
	handleInput: (keyword: string, isDesktop: boolean) => Promise<void>;
	handleDesktopFocus: () => Promise<void>;
	togglePanel: () => void;
	cancelActiveSearch: (options?: { closePanel?: boolean }) => void;
};

export function createSearchSession<T>(
	options: SearchSessionOptions<T>,
): SearchSession;
