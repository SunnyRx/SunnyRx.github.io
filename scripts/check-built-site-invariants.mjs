import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "parse5";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const defaultOutputRoot = path.join(repositoryRoot, "dist");
const validationOrigin = "https://site-output.invalid";
const MAX_CYCLE_PREVIEW_NODES = 8;
const MAX_DISCOVERY_LINK_OFFSET = 2000;
const REQUIRED_DISCOVERY_LINKS = ["llms.txt", "rss.xml", "feed.json"];

const REFRESH_CONTENT_PATTERN =
	/^\s*\d+(?:\.\d+)?\s*[;,]\s*url\s*=\s*(?:"([^"]*)"|'([^']*)'|(.*?))\s*$/i;

async function findHtmlFiles(directory) {
	const entries = await readdir(directory, { withFileTypes: true });
	const files = await Promise.all(
		entries.map((entry) => {
			const fullPath = path.join(directory, entry.name);
			return entry.isDirectory()
				? findHtmlFiles(fullPath)
				: entry.isFile() && entry.name.endsWith(".html")
					? [fullPath]
					: [];
		}),
	);
	return files.flat().sort();
}

function getAttribute(node, name) {
	const attr = node.attrs?.find((entry) => entry.name === name);
	return attr ? attr.value : null;
}

function getExplicitHtmlElement(document) {
	const htmlNode = document.childNodes?.find((node) => node.tagName === "html");
	return htmlNode?.sourceCodeLocation?.startTag ? htmlNode : null;
}

function walkElements(node, visitor, inToc = false) {
	if (!node.childNodes) return;
	for (const child of node.childNodes) {
		if (!child.tagName) continue;
		const nextInToc = inToc || child.tagName === "table-of-contents";
		visitor(child, nextInToc);
		walkElements(child, visitor, nextInToc);
	}
}

function findElement(node, predicate) {
	if (node.tagName && predicate(node)) return node;
	for (const child of node.childNodes ?? []) {
		const found = findElement(child, predicate);
		if (found) return found;
	}
	return null;
}

function checkArticleHeadingSemantics(document, relativeFile, errors) {
	if (!/^(?:ja\/)?posts\/.+\/index\.html$/.test(relativeFile)) return;

	const pageHeadings = [];
	walkElements(document, (node) => {
		if (node.tagName === "h1") pageHeadings.push(node);
	});
	if (pageHeadings.length !== 1) {
		errors.push(
			`${relativeFile}: expected exactly one <h1> for the article title, found ${pageHeadings.length}`,
		);
	}
	const titleHeading = pageHeadings.find(
		(node) => getAttribute(node, "data-pagefind-meta") === "title",
	);
	if (!titleHeading) {
		errors.push(`${relativeFile}: article title must be marked as the page <h1>`);
	} else if (
		(getAttribute(titleHeading, "class") ?? "").split(/\s+/).includes("sr-only")
	) {
		errors.push(`${relativeFile}: article title <h1> must be visible`);
	}

	const markdownContent = findElement(document, (node) =>
		(getAttribute(node, "class") ?? "").split(/\s+/).includes("markdown-content"),
	);
	if (!markdownContent) {
		errors.push(`${relativeFile}: article Markdown content container is missing`);
		return;
	}

	walkElements(markdownContent, (node) => {
		if (node.tagName === "h1") {
			errors.push(
				`${relativeFile}: article body contains <h1>; body headings must start at <h2>`,
			);
		}
	});
}

function getDiscoveryLinkKind(node) {
	if (node.tagName !== "link") return null;
	const relTokens = (getAttribute(node, "rel") ?? "")
		.toLowerCase()
		.split(/\s+/)
		.filter(Boolean);
	if (!relTokens.includes("alternate")) return null;
	const type = (getAttribute(node, "type") ?? "").trim().toLowerCase();
	if (type === "text/markdown") return "text/markdown";
	if (type === "application/rss+xml") return "rss.xml";
	if (type === "application/feed+json") return "feed.json";
	if (type === "text/plain") {
		const title = (getAttribute(node, "title") ?? "").trim().toLowerCase();
		const href = (getAttribute(node, "href") ?? "").trim().toLowerCase();
		if (title === "llms.txt" || href.endsWith("/llms.txt")) {
			return "llms.txt";
		}
	}
	return null;
}

function checkHeadDiscoveryLinks(document, html, relativeFile, errors) {
	const initialHead = findElement(document, (node) => node.tagName === "head");
	if (!initialHead) return;

	const hasNoscriptInHead = Boolean(
		findElement(initialHead, (node) => node.tagName === "noscript"),
	);
	const scanDocument = hasNoscriptInHead
		? parse(html, { scriptingEnabled: false, sourceCodeLocationInfo: true })
		: document;
	const head = hasNoscriptInHead
		? findElement(scanDocument, (node) => node.tagName === "head")
		: initialHead;
	if (!head) return;

	const isPostPage = /^(?:ja\/)?posts\/.+\/index\.html$/.test(relativeFile);
	let firstStyleOffset = Number.POSITIVE_INFINITY;
	let firstScriptOffset = Number.POSITIVE_INFINITY;
	walkElements(scanDocument, (node) => {
		const offset = node.sourceCodeLocation?.startOffset;
		if (typeof offset !== "number") return;
		if (node.tagName === "style" && offset < firstStyleOffset) {
			firstStyleOffset = offset;
		} else if (node.tagName === "script" && offset < firstScriptOffset) {
			firstScriptOffset = offset;
		}
	});

	const seenCounts = new Map();
	walkElements(head, (node) => {
		const kind = getDiscoveryLinkKind(node);
		if (!kind) return;
		seenCounts.set(kind, (seenCounts.get(kind) ?? 0) + 1);

		if (kind === "text/markdown" && !isPostPage) {
			errors.push(
				`${relativeFile}: non-post page must not emit alternate text/markdown link`,
			);
		}

		const loc = node.sourceCodeLocation;
		const startOffset = loc?.startOffset;
		const endOffset = loc?.endOffset ?? startOffset;
		if (typeof startOffset !== "number") return;

		if (endOffset > MAX_DISCOVERY_LINK_OFFSET) {
			errors.push(
				`${relativeFile}: discovery link "${kind}" ends at offset ${endOffset}, expected <= ${MAX_DISCOVERY_LINK_OFFSET}`,
			);
		}
		if (startOffset >= firstStyleOffset) {
			errors.push(
				`${relativeFile}: discovery link "${kind}" (offset ${startOffset}) must appear before first <style> (offset ${firstStyleOffset})`,
			);
		}
		if (startOffset >= firstScriptOffset) {
			errors.push(
				`${relativeFile}: discovery link "${kind}" (offset ${startOffset}) must appear before first <script> (offset ${firstScriptOffset})`,
			);
		}
	});

	for (const kind of REQUIRED_DISCOVERY_LINKS) {
		if ((seenCounts.get(kind) ?? 0) === 0) {
			errors.push(`${relativeFile}: missing required discovery link "${kind}"`);
		}
	}
	if (isPostPage && (seenCounts.get("text/markdown") ?? 0) === 0) {
		errors.push(
			`${relativeFile}: post page is missing required discovery link "text/markdown"`,
		);
	}

	for (const [kind, count] of seenCounts) {
		if (count > 1) {
			errors.push(
				`${relativeFile}: duplicate discovery link "${kind}" (${count} occurrences)`,
			);
		}
	}
}

function extractRefreshRedirectTarget(document) {
	let target = null;
	walkElements(document, (node) => {
		if (target !== null || node.tagName !== "meta") return;
		const httpEquiv = getAttribute(node, "http-equiv");
		const content = getAttribute(node, "content");
		if (!httpEquiv || !content) return;
		if (httpEquiv.trim().toLowerCase() !== "refresh") return;
		const match = content.match(REFRESH_CONTENT_PATTERN);
		if (!match) return;
		target = (match[1] ?? match[2] ?? match[3] ?? "").trim();
	});
	return target;
}

function routeForHtmlFile(file, outputRoot) {
	const relative = path.relative(outputRoot, file).split(path.sep).join("/");
	if (relative === "index.html") return "/";
	if (relative.endsWith("/index.html")) {
		return `/${relative.slice(0, -"index.html".length)}`;
	}
	return `/${relative}`;
}

async function isRegularFile(filePath, statCache) {
	const resolvedPath = path.resolve(filePath);
	if (statCache.has(resolvedPath)) {
		return statCache.get(resolvedPath);
	}
	try {
		const info = await stat(resolvedPath);
		const isFile = info.isFile();
		statCache.set(resolvedPath, isFile);
		return isFile;
	} catch {
		statCache.set(resolvedPath, false);
		return false;
	}
}

function outputCandidates(urlPath, outputRoot, { isResource }) {
	let decodedPath;
	try {
		decodedPath = decodeURIComponent(urlPath);
	} catch {
		return { error: `malformed URL path: ${urlPath}` };
	}

	const target = path.resolve(outputRoot, `.${decodedPath}`);
	const relative = path.relative(outputRoot, target);
	if (
		relative === ".." ||
		relative.startsWith(`..${path.sep}`) ||
		path.isAbsolute(relative)
	) {
		return { error: `URL path escapes dist: ${urlPath}` };
	}

	if (isResource) {
		if (decodedPath.endsWith("/")) {
			return { candidates: [] };
		}
		return { candidates: [target] };
	}

	if (decodedPath.endsWith("/")) {
		return { candidates: [path.join(target, "index.html")] };
	}
	if (path.extname(decodedPath)) {
		return { candidates: [target] };
	}
	return {
		candidates: [target, path.join(target, "index.html"), `${target}.html`],
	};
}

async function resolveCandidateFile(candidates, statCache) {
	for (const candidate of candidates) {
		if (await isRegularFile(candidate, statCache)) {
			return path.resolve(candidate);
		}
	}
	return null;
}

function parseLocalUrl(rawValue, file, outputRoot) {
	const value = rawValue.trim();
	if (!value) return null;

	let parsed;
	try {
		parsed = new URL(
			value,
			`${validationOrigin}${routeForHtmlFile(file, outputRoot)}`,
		);
	} catch {
		return { error: `invalid local URL: ${rawValue}` };
	}
	if (parsed.origin !== validationOrigin) return null;
	return {
		parsed,
		isFragmentOnly: value.startsWith("#"),
	};
}

function decodeFragment(rawFragment) {
	try {
		return { value: decodeURIComponent(rawFragment) };
	} catch {
		return { error: true };
	}
}

function getAnchorFragment(hash) {
	// Fragment directives are handled by the browser. Only the prefix names an ID.
	return hash.slice(1).split(":~:", 1)[0];
}

function toRelativePosixPath(file, outputRoot) {
	return path.relative(outputRoot, file).split(path.sep).join("/");
}

function formatRedirectCycle(cycleFiles, outputRoot) {
	const relativeFiles = cycleFiles.map((file) =>
		toRelativePosixPath(file, outputRoot),
	);
	if (relativeFiles.length <= MAX_CYCLE_PREVIEW_NODES) {
		return [...relativeFiles, relativeFiles[0]].join(" -> ");
	}
	const preview = relativeFiles.slice(0, MAX_CYCLE_PREVIEW_NODES).join(" -> ");
	return `${preview} -> ... (${relativeFiles.length} redirects) -> ${relativeFiles[0]}`;
}

function resolveRedirectChains(redirects, redirectEdges, outputRoot, errors) {
	const resolvedRedirects = new Map();

	for (const redirect of redirects) {
		if (resolvedRedirects.has(redirect.file)) continue;

		const pathNodes = [];
		const pathIndex = new Map();
		let current = redirect.file;
		let outcome;

		while (true) {
			if (resolvedRedirects.has(current)) {
				outcome = resolvedRedirects.get(current);
				break;
			}
			if (pathIndex.has(current)) {
				const cycleFiles = pathNodes.slice(pathIndex.get(current));
				const firstRelative = toRelativePosixPath(cycleFiles[0], outputRoot);
				errors.push(
					`${firstRelative}: redirect cycle detected: ${formatRedirectCycle(cycleFiles, outputRoot)}`,
				);
				outcome = { kind: "cycle" };
				break;
			}

			const edge = redirectEdges.get(current);
			if (!edge) {
				outcome = { kind: "endpoint", file: current };
				break;
			}

			pathIndex.set(current, pathNodes.length);
			pathNodes.push(current);

			if (edge.kind === "external") {
				outcome = { kind: "external" };
				break;
			}
			if (edge.kind === "invalid") {
				outcome = { kind: "invalid" };
				break;
			}

			current = edge.targetFile;
		}

		for (const node of pathNodes) {
			resolvedRedirects.set(node, outcome);
		}
	}

	return resolvedRedirects;
}

export async function checkBuiltSiteInvariants(outputRoot = defaultOutputRoot) {
	const resolvedOutputRoot = path.resolve(outputRoot);
	const htmlFiles = await findHtmlFiles(resolvedOutputRoot);
	let pageCount = 0;
	let redirectCount = 0;
	let tocLinkCount = 0;
	let localReferenceCount = 0;
	const errors = [];

	const pageIdsByFile = new Map();
	const pages = [];
	const redirects = [];
	const statCache = new Map();

	// Pass 1: parse all HTML documents, check page-local structural invariants, and index element IDs.
	for (const file of htmlFiles) {
		const resolvedFile = path.resolve(file);
		const relativeFile = toRelativePosixPath(resolvedFile, resolvedOutputRoot);
		const html = await readFile(resolvedFile, "utf8");
		const document = parse(html, { sourceCodeLocationInfo: true });
		const htmlElement = getExplicitHtmlElement(document);
		const isLegacyRedirect =
			htmlElement !== null &&
			getAttribute(htmlElement, "data-legacy-redirect") !== null;

		// Astro also emits minimal redirect stubs without an explicit <html> tag.
		if (isLegacyRedirect || !htmlElement) {
			const redirectDocument = isLegacyRedirect
				? parse(html, { scriptingEnabled: false })
				: document;
			const targetUrl = extractRefreshRedirectTarget(redirectDocument);
			if (!targetUrl) {
				const problem = isLegacyRedirect
					? "legacy redirect is missing a valid refresh target"
					: "missing HTML root and redirect marker";
				errors.push(`${relativeFile}: ${problem}`);
				continue;
			}
			redirects.push({ file: resolvedFile, relativeFile, targetUrl });
			redirectCount += 1;
			continue;
		}

		pageCount += 1;
		checkArticleHeadingSemantics(document, relativeFile, errors);
		checkHeadDiscoveryLinks(document, html, relativeFile, errors);
		let mainCount = 0;
		let tocContainerCount = 0;
		const idCounts = new Map();
		const references = [];
		const tocFragments = [];

		walkElements(document, (node, inToc) => {
			if (node.tagName === "main") {
				mainCount += 1;
			}

			const id = getAttribute(node, "id");
			if (id !== null) {
				if (id === "toc") {
					tocContainerCount += 1;
				}
				idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
			}

			for (const attr of node.attrs ?? []) {
				if (attr.name === "href") {
					if (
						inToc &&
						node.tagName === "a" &&
						attr.value.trim().startsWith("#")
					) {
						tocFragments.push(attr.value.trim());
					} else {
						references.push({
							rawValue: attr.value,
							isResource: false,
							checkFragment: node.tagName === "a" || node.tagName === "area",
						});
					}
				} else if (attr.name === "src" || attr.name === "poster") {
					references.push({
						rawValue: attr.value,
						isResource: true,
						checkFragment: false,
					});
				}
			}
		});

		if (mainCount !== 1) {
			errors.push(`${relativeFile}: expected one <main>, found ${mainCount}`);
		}
		if (tocContainerCount !== 1) {
			errors.push(
				`${relativeFile}: expected one #toc container, found ${tocContainerCount}`,
			);
		}

		const ids = new Set(idCounts.keys());
		for (const [id, count] of idCounts) {
			if (count > 1) {
				errors.push(
					`${relativeFile}: duplicate id="${id}" (${count} occurrences)`,
				);
			}
		}

		pageIdsByFile.set(resolvedFile, ids);
		pages.push({
			file: resolvedFile,
			relativeFile,
			references,
			tocFragments,
		});
	}

	// Pass 2: validate redirects (including chain termination and cycle detection),
	// local file/resource references, cross-page & same-page HTML anchors, and TOC fragments.
	const redirectEdges = new Map();
	for (const redirect of redirects) {
		const local = parseLocalUrl(
			redirect.targetUrl,
			redirect.file,
			resolvedOutputRoot,
		);
		if (!local) {
			redirectEdges.set(redirect.file, { kind: "external" });
			continue;
		}
		if (local.error) {
			errors.push(
				`${redirect.relativeFile}: invalid redirect target: ${local.error}`,
			);
			redirectEdges.set(redirect.file, { kind: "invalid" });
			continue;
		}
		const candidatesResult = outputCandidates(
			local.parsed.pathname,
			resolvedOutputRoot,
			{ isResource: false },
		);
		if (candidatesResult.error) {
			errors.push(
				`${redirect.relativeFile}: invalid redirect target: ${candidatesResult.error}`,
			);
			redirectEdges.set(redirect.file, { kind: "invalid" });
			continue;
		}
		const resolvedTarget = await resolveCandidateFile(
			candidatesResult.candidates,
			statCache,
		);
		if (!resolvedTarget) {
			errors.push(
				`${redirect.relativeFile}: redirect target does not exist: ${redirect.targetUrl}`,
			);
			redirectEdges.set(redirect.file, { kind: "invalid" });
			continue;
		}
		redirectEdges.set(redirect.file, {
			kind: "local",
			targetFile: resolvedTarget,
			hash: local.parsed.hash,
		});
	}

	resolveRedirectChains(redirects, redirectEdges, resolvedOutputRoot, errors);

	for (const redirect of redirects) {
		const edge = redirectEdges.get(redirect.file);
		// A meta refresh navigates fresh, so only a final hop directly targeting a
		// non-redirect local target carries an effective fragment onto that target.
		if (!edge || edge.kind !== "local" || redirectEdges.has(edge.targetFile)) {
			continue;
		}

		const rawFragment = getAnchorFragment(edge.hash);
		if (!rawFragment) continue;
		const decoded = decodeFragment(rawFragment);
		if (decoded.error) {
			errors.push(
				`${redirect.relativeFile}: malformed redirect target fragment: ${redirect.targetUrl}`,
			);
			continue;
		}
		if (decoded.value.toLowerCase() !== "top") {
			const targetIds = pageIdsByFile.get(edge.targetFile);
			if (targetIds && !targetIds.has(decoded.value)) {
				errors.push(
					`${redirect.relativeFile}: redirect target fragment does not exist: ${redirect.targetUrl}`,
				);
			}
		}
	}

	for (const page of pages) {
		const pageIds = pageIdsByFile.get(page.file);

		for (const ref of page.references) {
			const local = parseLocalUrl(ref.rawValue, page.file, resolvedOutputRoot);
			if (!local) continue;
			if (local.error) {
				errors.push(`${page.relativeFile}: ${local.error}`);
				continue;
			}

			const rawFragment = ref.checkFragment
				? getAnchorFragment(local.parsed.hash)
				: "";
			if (local.isFragmentOnly) {
				if (!rawFragment) continue;
				const decoded = decodeFragment(rawFragment);
				if (decoded.error) {
					errors.push(
						`${page.relativeFile}: malformed fragment: ${ref.rawValue}`,
					);
					continue;
				}
				if (
					decoded.value.toLowerCase() !== "top" &&
					!pageIds.has(decoded.value)
				) {
					errors.push(
						`${page.relativeFile}: local reference fragment does not exist: ${ref.rawValue}`,
					);
				}
				continue;
			}

			const candidatesResult = outputCandidates(
				local.parsed.pathname,
				resolvedOutputRoot,
				{ isResource: ref.isResource },
			);
			if (candidatesResult.error) {
				errors.push(`${page.relativeFile}: ${candidatesResult.error}`);
				continue;
			}

			localReferenceCount += 1;
			const resolvedTarget = await resolveCandidateFile(
				candidatesResult.candidates,
				statCache,
			);
			if (!resolvedTarget) {
				errors.push(
					`${page.relativeFile}: local reference does not exist: ${ref.rawValue}`,
				);
				continue;
			}

			if (rawFragment && !redirectEdges.has(resolvedTarget)) {
				const decoded = decodeFragment(rawFragment);
				if (decoded.error) {
					errors.push(
						`${page.relativeFile}: malformed fragment: ${ref.rawValue}`,
					);
					continue;
				}
				if (decoded.value.toLowerCase() !== "top") {
					const targetIds = pageIdsByFile.get(resolvedTarget);
					if (targetIds && !targetIds.has(decoded.value)) {
						errors.push(
							`${page.relativeFile}: local reference fragment does not exist: ${ref.rawValue}`,
						);
					}
				}
			}
		}

		for (const tocFragment of page.tocFragments) {
			const rawFragment = tocFragment.slice(1);
			const decoded = decodeFragment(rawFragment);
			if (decoded.error) {
				errors.push(
					`${page.relativeFile}: malformed TOC fragment #${rawFragment}`,
				);
				continue;
			}
			tocLinkCount += 1;
			if (!pageIds.has(decoded.value)) {
				errors.push(
					`${page.relativeFile}: TOC fragment #${rawFragment} has no matching id`,
				);
			}
		}
	}

	if (pageCount === 0) {
		errors.push("dist contains no complete HTML pages");
	}

	return {
		pageCount,
		redirectCount,
		localReferenceCount,
		tocLinkCount,
		errors,
	};
}

const isMain =
	process.argv[1] &&
	path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
	const targetDir = process.argv[2]
		? path.resolve(process.argv[2])
		: defaultOutputRoot;
	const result = await checkBuiltSiteInvariants(targetDir);
	if (result.errors.length > 0) {
		console.error(
			`Site output invariant checks failed (${result.errors.length}):`,
		);
		for (const error of result.errors) console.error(`- ${error}`);
		process.exitCode = 1;
	} else {
		console.log(
			`Validated ${result.pageCount} HTML pages, ${result.redirectCount} redirects, ` +
				`${result.localReferenceCount} local references, and ${result.tocLinkCount} TOC fragments; IDs are unique.`,
		);
	}
}
