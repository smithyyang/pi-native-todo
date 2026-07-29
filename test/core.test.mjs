import assert from "node:assert/strict";
import test from "node:test";
import nativeTodoExtension from "../index.ts";

function createHarness(branch = []) {
	const handlers = new Map();
	let tool;
	const pi = {
		on(name, handler) {
			handlers.set(name, handler);
		},
		registerTool(definition) {
			tool = definition;
		},
	};
	nativeTodoExtension(pi);
	const ctx = {
		hasUI: false,
		sessionManager: { getBranch: () => branch },
	};
	return { handlers, get tool() { return tool; }, ctx };
}

async function execute(tool, ctx, params = {}) {
	return tool.execute("test-call", params, new AbortController().signal, () => {}, ctx);
}

function todoResult(tasks) {
	return {
		type: "message",
		message: {
			role: "toolResult",
			toolName: "todo",
			details: { tasks },
		},
	};
}

test("registers one todo tool and session replay handlers", () => {
	const harness = createHarness();
	assert.equal(harness.tool.name, "todo");
	assert.ok(harness.handlers.has("session_start"));
	assert.ok(harness.handlers.has("session_tree"));
	assert.match(harness.tool.promptSnippet, /todo list/i);
});

test("reads an empty list after session start", async () => {
	const harness = createHarness();
	await harness.handlers.get("session_start")({}, harness.ctx);
	const result = await execute(harness.tool, harness.ctx);
	assert.deepEqual(result.details.tasks, []);
	assert.equal(result.content[0].text, "No tasks");
});

test("replaces and reads the complete task list", async () => {
	const harness = createHarness();
	await harness.handlers.get("session_start")({}, harness.ctx);
	const tasks = [
		{ content: "Inspect inputs", status: "completed" },
		{ content: "Run tests", status: "in_progress" },
	];
	const updated = await execute(harness.tool, harness.ctx, { tasks });
	assert.deepEqual(updated.details.tasks, tasks);
	assert.match(updated.content[0].text, /1\/2 completed/);
	const read = await execute(harness.tool, harness.ctx);
	assert.deepEqual(read.details.tasks, tasks);
});

test("rejects malformed tasks without replacing state", async () => {
	const harness = createHarness();
	await harness.handlers.get("session_start")({}, harness.ctx);
	await execute(harness.tool, harness.ctx, { tasks: [{ content: "Keep me", status: "pending" }] });
	const result = await execute(harness.tool, harness.ctx, { tasks: [{ content: "", status: "pending" }] });
	assert.match(result.content[0].text, /^Error:/);
	assert.match(result.details.error, /non-empty content/);
	assert.deepEqual(result.details.tasks, [{ content: "Keep me", status: "pending" }]);
});

test("clears state with an empty array", async () => {
	const harness = createHarness();
	await harness.handlers.get("session_start")({}, harness.ctx);
	await execute(harness.tool, harness.ctx, { tasks: [{ content: "Temporary", status: "pending" }] });
	const result = await execute(harness.tool, harness.ctx, { tasks: [] });
	assert.deepEqual(result.details.tasks, []);
	assert.equal(result.content[0].text, "No tasks");
});

test("replays the latest valid todo result from the branch", async () => {
	const branch = [
		todoResult([{ content: "Old", status: "completed" }]),
		{ type: "message", message: { role: "assistant", details: { tasks: [] } } },
		todoResult([
			{ content: "Current", status: "in_progress" },
			{ content: 42, status: "pending" },
			{ content: "Invalid status", status: "blocked" },
		]),
	];
	const harness = createHarness(branch);
	await harness.handlers.get("session_start")({}, harness.ctx);
	const result = await execute(harness.tool, harness.ctx);
	assert.deepEqual(result.details.tasks, [{ content: "Current", status: "in_progress" }]);
});

test("rehydrates state when the active session branch changes", async () => {
	let branch = [todoResult([{ content: "First branch", status: "pending" }])];
	const harness = createHarness();
	harness.ctx.sessionManager.getBranch = () => branch;
	await harness.handlers.get("session_start")({}, harness.ctx);
	branch = [todoResult([{ content: "Second branch", status: "completed" }])];
	await harness.handlers.get("session_tree")({}, harness.ctx);
	const result = await execute(harness.tool, harness.ctx);
	assert.deepEqual(result.details.tasks, [{ content: "Second branch", status: "completed" }]);
});
