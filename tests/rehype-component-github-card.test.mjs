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
