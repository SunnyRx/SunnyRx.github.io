import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const workflow = (
	await readFile(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8")
).replaceAll("\r\n", "\n");

const buildJob = workflow.match(
	/^ {2}build:\n([\s\S]*?)(?=^ {2}deploy:)/m,
)?.[1];
const deployJob = workflow.match(/^ {2}deploy:\n([\s\S]*)$/m)?.[1];

test("Pages write permissions are scoped to the deploy job", () => {
	assert.match(workflow, /^permissions:\n {2}contents: read\s*$/m);
	assert.ok(buildJob, "expected a build job");
	assert.ok(deployJob, "expected a deploy job");
	assert.doesNotMatch(buildJob, /^\s+(?:pages|id-token):\s*write\s*$/m);
	assert.match(
		deployJob,
		/^ {4}permissions:\n {6}pages: write\n {6}id-token: write\s*$/m,
	);
	assert.match(deployJob, /^ {4}needs: build\s*$/m);
});

test("the build job runs the full repository test suite", () => {
	assert.ok(buildJob, "expected a build job");
	assert.match(buildJob, /^ {6}- name: Run tests\n {8}run: pnpm test\s*$/m);
});
