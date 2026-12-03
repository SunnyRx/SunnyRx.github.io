import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "parse5";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const defaultOutputRoot = path.join(repositoryRoot, "dist");
const validationOrigin = "https://site-output.invalid";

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

function hasExplicitHtmlStartTag(document) {
	const htmlNode = document.childNodes?.find((node) => node.tagName === "html");
	return Boolean(htmlNode?.sourceCodeLocation?.startTag);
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

async function isRegularFile(filePath) {
	try {
		const info = await stat(filePath);
		return info.isFile();
	} catch {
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

async function resolveCandidateFile(candidates) {
	for (const candidate of candidates) {
		if (await isRegularFile(candidate)) {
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

async function resolveTargetPage(startFile, outputRoot, redirectMap) {
	let current = startFile;
	const visited = new Set();
	while (redirectMap.has(current) && !visited.has(current)) {
		visited.add(current);
		const targetUrl = redirectMap.get(current);
		const local = parseLocalUrl(targetUrl, current, outputRoot);
		if (!local || local.error || local.isFragmentOnly) return null;
		const candidatesResult = outputCandidates(
			local.parsed.pathname,
			outputRoot,
			{ isResource: false },
		);
		if (candidatesResult.error) return null;
		const nextFile = await resolveCandidateFile(candidatesResult.candidates);
		if (!nextFile) return null;
		current = nextFile;
	}
	return current;
}

export async function checkBuiltSiteInvariants(
	outputRoot = defaultOutputRoot,
) {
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
	const redirectMap = new Map();

	// Pass 1: parse all HTML documents, check page-local structural invariants, and index element IDs.
	for (const file of htmlFiles) {
		const resolvedFile = path.resolve(file);
		const relativeFile = path
			.relative(resolvedOutputRoot, resolvedFile)
			.split(path.sep)
			.join("/");
		const html = await readFile(resolvedFile, "utf8");
		const document = parse(html, { sourceCodeLocationInfo: true });

		if (!hasExplicitHtmlStartTag(document)) {
			const targetUrl = extractRefreshRedirectTarget(document);
			if (!targetUrl) {
				errors.push(`${relativeFile}: missing HTML root and redirect marker`);
				continue;
			}
			redirects.push({ file: resolvedFile, relativeFile, targetUrl });
			redirectMap.set(resolvedFile, targetUrl);
			redirectCount += 1;
			continue;
		}

		pageCount += 1;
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
							checkFragment:
								node.tagName === "a" || node.tagName === "area",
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

	// Pass 2: validate redirects, local file/resource references, cross-page & same-page HTML anchors, and TOC fragments.
	for (const redirect of redirects) {
		const local = parseLocalUrl(
			redirect.targetUrl,
			redirect.file,
			resolvedOutputRoot,
		);
		if (!local) continue;
		if (local.error) {
			errors.push(
				`${redirect.relativeFile}: invalid redirect target: ${local.error}`,
			);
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
			continue;
		}
		const resolvedTarget = await resolveCandidateFile(
			candidatesResult.candidates,
		);
		if (!resolvedTarget) {
			errors.push(
				`${redirect.relativeFile}: redirect target does not exist: ${redirect.targetUrl}`,
			);
			continue;
		}
		if (local.parsed.hash.length > 1) {
			const decoded = decodeFragment(local.parsed.hash.slice(1));
			if (decoded.error) {
				errors.push(
					`${redirect.relativeFile}: malformed redirect target fragment: ${redirect.targetUrl}`,
				);
				continue;
			}
			if (decoded.value.toLowerCase() !== "top") {
				const finalTarget = await resolveTargetPage(
					resolvedTarget,
					resolvedOutputRoot,
					redirectMap,
				);
				const targetIds = finalTarget ? pageIdsByFile.get(finalTarget) : null;
				if (targetIds && !targetIds.has(decoded.value)) {
					errors.push(
						`${redirect.relativeFile}: redirect target fragment does not exist: ${redirect.targetUrl}`,
					);
				}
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

			if (local.isFragmentOnly) {
				if (!ref.checkFragment) continue;
				const rawFragment = local.parsed.hash.slice(1);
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
			);
			if (!resolvedTarget) {
				errors.push(
					`${page.relativeFile}: local reference does not exist: ${ref.rawValue}`,
				);
				continue;
			}

			if (ref.checkFragment && local.parsed.hash.length > 1) {
				const decoded = decodeFragment(local.parsed.hash.slice(1));
				if (decoded.error) {
					errors.push(
						`${page.relativeFile}: malformed fragment: ${ref.rawValue}`,
					);
					continue;
				}
				if (decoded.value.toLowerCase() !== "top") {
					const finalTarget = await resolveTargetPage(
						resolvedTarget,
						resolvedOutputRoot,
						redirectMap,
					);
					const targetIds = finalTarget ? pageIdsByFile.get(finalTarget) : null;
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
