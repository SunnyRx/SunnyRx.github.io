export type LatestSearchHandlers<T> = {
	onResults: (results: T[]) => void;
	onError: (error: unknown) => void;
	onSearching: (searching: boolean) => void;
};

export function createLatestSearch<T>(): (
	keyword: string,
	performSearch: (keyword: string) => Promise<T[]>,
	handlers: LatestSearchHandlers<T>,
) => Promise<void>;
