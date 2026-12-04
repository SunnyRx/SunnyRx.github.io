import assert from "node:assert/strict";
import test from "node:test";
import { GithubCardComponent } from "../src/plugins/rehype-component-github-card.mjs";

function findElement(node, tagName) {
	if (node?.type === "element" && node.tagName === tagName) return node;
	for (const child of node?.children ?? []) {
		const found = findElement(child, tagName);
		if (found) return found;
	}
	return null;
}

function textContent(node) {
	if (node?.type === "text") return node.value;
	return (node?.children ?? []).map(textContent).join("");
}

test("renders a card for a valid owner/repository pair", () => {
	const card = GithubCardComponent({ repo: "acme/widget.v2" }, []);
	assert.equal(card.type, "element");
	assert.equal(card.tagName, "a");
	assert.equal(card.properties.href, "https://github.com/acme/widget.v2");
	assert.equal(card.properties.repo, "acme/widget.v2");

	const script = findElement(card, "script");
	assert.ok(script, "expected the card to include its fetch script");
	const source = textContent(script);
	assert.match(source, /https:\/\/api\.github\.com\/repos\/acme\/widget\.v2/);
	assert.doesNotMatch(source, /Loaded card for acme\/widget\.v2/);
});

test("rejects malformed or executable repository values before creating a script", () => {
	const invalidRepos = [
		undefined,
		42,
		"acme",
		"/widget",
		"acme/",
		"acme/widget/extra",
		"acme/widget');globalThis.pwned=true;//",
		"acme/widget\n');alert(1);//",
		"acme/<script>alert(1)</script>",
	];

	for (const repo of invalidRepos) {
		const card = GithubCardComponent({ repo }, []);
		assert.equal(
			card.type,
			"element",
			`expected rejection for ${String(repo)}`,
		);
		assert.equal(card.tagName, "div", `expected rejection for ${String(repo)}`);
		assert.equal(card.properties.className?.includes("hidden"), true);
		assert.equal(findElement(card, "script"), null);
		assert.match(textContent(card), /Invalid repository/);
	}
});

test("generated owner and repository boundaries preserve only safe paths", () => {
	const assertValidRepo = (owner, repository) => {
		const card = GithubCardComponent({ repo: `${owner}/${repository}` }, []);
		assert.equal(card.tagName, "a");
		assert.equal(
			card.properties.href,
			`https://github.com/${owner}/${repository}`,
		);
		const source = textContent(findElement(card, "script"));
		assert.ok(
			source.includes(
				`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
			),
		);
	};
	const assertInvalidRepo = (repo) => {
		const card = GithubCardComponent({ repo }, []);
		assert.equal(
			card.tagName,
			"div",
			`expected rejection for ${JSON.stringify(repo)}`,
		);
		assert.equal(findElement(card, "script"), null);
	};

	for (let length = 1; length <= 39; length += 1) {
		assertValidRepo(`a${"b".repeat(length - 1)}`, "repo");
	}
	for (let length = 1; length <= 100; length += 1) {
		assertValidRepo("owner", `r${"x".repeat(length - 1)}`);
	}
	assertValidRepo("a".repeat(39), "repo_");
	assertValidRepo("github", ".github");
	assertValidRepo("owner", "_site");
	assertValidRepo("owner", "-test");
	assertValidRepo("owner", ".dotfiles");
	assertValidRepo("owner", "repo-");
	assertValidRepo("A9-z", "R9.e_p-o");

	const invalidRepos = [
		`${"a".repeat(40)}/repo`,
		`owner/${"r".repeat(101)}`,
		"a-/repo",
		"owner/repo.",
		"owner/repo😀",
	];
	for (let code = 0; code <= 0xff; code += 1) {
		const character = String.fromCharCode(code);
		if (!/[A-Za-z0-9-]/.test(character)) {
			invalidRepos.push(`ow${character}ner/repo`);
		}
		if (!/[A-Za-z0-9._-]/.test(character)) {
			invalidRepos.push(`owner/re${character}po`);
		}
	}
	for (const repo of invalidRepos) assertInvalidRepo(repo);
});
