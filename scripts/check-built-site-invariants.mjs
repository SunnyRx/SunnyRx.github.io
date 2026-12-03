import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const outputRoot = path.join(repositoryRoot, "dist");
const validationOrigin = "https://site-output.invalid";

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
  return files.flat();
}

function countMatches(value, pattern) {
  return Array.from(value.matchAll(pattern)).length;
}

function htmlDecode(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&#x27;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">");
}

function routeForHtmlFile(file) {
  const relative = path.relative(outputRoot, file).split(path.sep).join("/");
  if (relative === "index.html") return "/";
  if (relative.endsWith("/index.html")) {
    return `/${relative.slice(0, -"index.html".length)}`;
  }
  return `/${relative}`;
}

function outputCandidates(urlPath) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(urlPath);
  } catch {
    return { error: `malformed URL path: ${urlPath}` };
  }

  const target = path.resolve(outputRoot, `.${decodedPath}`);
  const relative = path.relative(outputRoot, target);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return { error: `URL path escapes dist: ${urlPath}` };
  }

  if (decodedPath.endsWith("/")) {
    return { candidates: [path.join(target, "index.html")] };
  }
  if (path.extname(decodedPath)) {
    return { candidates: [target] };
  }
  return {
    candidates: [path.join(target, "index.html"), `${target}.html`],
  };
}

function localPathFromReference(reference, file) {
  const value = htmlDecode(reference.trim());
  if (!value || value.startsWith("#")) return null;

  let parsed;
  try {
    parsed = new URL(value, `${validationOrigin}${routeForHtmlFile(file)}`);
  } catch {
    return { error: `invalid local URL: ${reference}` };
  }
  if (parsed.origin !== validationOrigin) return null;
  return outputCandidates(parsed.pathname);
}

const htmlFiles = await findHtmlFiles(outputRoot);
let pageCount = 0;
let redirectCount = 0;
let tocLinkCount = 0;
let localReferenceCount = 0;
const errors = [];

for (const file of htmlFiles) {
  const relativeFile = path.relative(outputRoot, file);
  const html = await readFile(file, "utf8");
  if (!/<html\b/i.test(html)) {
    const redirect = html.match(
      /<meta\s+http-equiv=["']refresh["']\s+content=["']\s*0;url=([^"']+)["']/i,
    );
    if (!redirect) {
      errors.push(`${relativeFile}: missing HTML root and redirect marker`);
      continue;
    }

    const targetPath = htmlDecode(redirect[1]);
    const target = outputCandidates(targetPath.split(/[?#]/, 1)[0]);
    if (target.error || !target.candidates.some((candidate) => candidate.startsWith(outputRoot))) {
      errors.push(`${relativeFile}: invalid redirect target: ${target.error ?? targetPath}`);
    } else {
      const exists = await Promise.any(
        target.candidates.map((candidate) => access(candidate).then(() => true)),
      ).catch(() => false);
      if (!exists) errors.push(`${relativeFile}: redirect target does not exist: ${targetPath}`);
    }
    redirectCount += 1;
    continue;
  }

  pageCount += 1;
  const mainCount = countMatches(html, /<main\b/gi);
  const tocContainerCount = countMatches(html, /\bid=["']toc["']/gi);
  if (mainCount !== 1) {
    errors.push(`${relativeFile}: expected one <main>, found ${mainCount}`);
  }
  if (tocContainerCount !== 1) {
    errors.push(`${relativeFile}: expected one #toc container, found ${tocContainerCount}`);
  }

  const idCounts = new Map();
  for (const match of html.matchAll(/\bid=(["'])(.*?)\1/gs)) {
    const id = htmlDecode(match[2]);
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }
  const ids = new Set(idCounts.keys());
  for (const [id, count] of idCounts) {
    if (count > 1) errors.push(`${relativeFile}: duplicate id="${id}" (${count} occurrences)`);
  }

  for (const match of html.matchAll(/\b(?:href|src|poster)=(["'])(.*?)\1/gs)) {
    const target = localPathFromReference(match[2], file);
    if (!target) continue;
    if (target.error) {
      errors.push(`${relativeFile}: ${target.error}`);
      continue;
    }
    localReferenceCount += 1;
    const exists = await Promise.any(
      target.candidates.map((candidate) => access(candidate).then(() => true)),
    ).catch(() => false);
    if (!exists) errors.push(`${relativeFile}: local reference does not exist: ${match[2]}`);
  }

  const tocBlocks = html.matchAll(
    /<table-of-contents\b[^>]*>([\s\S]*?)<\/table-of-contents>/gi,
  );
  for (const block of tocBlocks) {
    const anchors = block[1].matchAll(/\bhref=(["'])#([^"']*)\1/gi);
    for (const anchor of anchors) {
      let id;
      try {
        id = decodeURIComponent(htmlDecode(anchor[2]));
      } catch {
        errors.push(`${relativeFile}: malformed TOC fragment #${anchor[2]}`);
        continue;
      }
      tocLinkCount += 1;
      if (!ids.has(id)) errors.push(`${relativeFile}: TOC fragment #${anchor[2]} has no matching id`);
    }
  }
}

if (pageCount === 0) errors.push("dist contains no complete HTML pages");

if (errors.length > 0) {
  console.error(`Site output invariant checks failed (${errors.length}):`);
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log(
    `Validated ${pageCount} HTML pages, ${redirectCount} redirects, ` +
      `${localReferenceCount} local references, and ${tocLinkCount} TOC fragments; IDs are unique.`,
  );
}
