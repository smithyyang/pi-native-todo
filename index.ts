import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

type TaskStatus = "pending" | "in_progress" | "completed";

interface Task {
	content: string;
	status: TaskStatus;
}

interface TodoDetails {
	tasks: Task[];
}

const TOOL_NAME = "todo";
const WIDGET_KEY = "native-todo";
const MAX_WIDGET_LINES = 12;

const PROMPT_SNIPPET = "Proactively manage the current todo list for multi-step progress tracking";
const PROMPT_GUIDELINES = [
	"Proactively call `todo` for any task with 3+ distinct steps.",
	"Pass the complete `tasks` array to set the full todo list. Omit a task to remove it.",
	"Call `todo` with no arguments to read the current list.",
	"Mark tasks `in_progress` **before** starting work, and `completed` immediately after finishing (don't batch completions).",
	"Exactly ONE task `in_progress` at a time. Complete current tasks before starting new ones.",
	"Break complex work into specific, actionable items.",
	"Remove tasks that are no longer relevant.",
	"Todo list content must be written in Chinese.",
];

const ParamsSchema = Type.Object({
	tasks: Type.Optional(
		Type.Array(
			Type.Object({
				content: Type.String({ description: "Short actionable task text" }),
				status: StringEnum(["pending", "in_progress", "completed"] as const, {
					description: "Task status: pending, in_progress, or completed",
				}),
			}),
			{
				description:
					"Complete current todo list in execution order. Omit a previously existing task to remove it. Pass an empty array to clear the list.",
			},
		),
	),
});

let cachedTasks: Task[] = [];
let cacheHydrated = false;
let widgetRegistered = false;
let widgetTui: { requestRender: () => void } | undefined;

function cloneTasks(tasks: readonly Task[]): Task[] {
	return tasks.map((task) => ({ ...task }));
}

function isTodoDetails(value: unknown): value is TodoDetails {
	if (!value || typeof value !== "object") return false;
	const record = value as Record<string, unknown>;
	return Array.isArray(record.tasks);
}

function replayFromBranch(ctx: { sessionManager: { getBranch(): Iterable<unknown> } }): Task[] {
	let tasks: Task[] = [];
	for (const entry of ctx.sessionManager.getBranch()) {
		const e = entry as { type?: string; message?: { role?: string; toolName?: string; details?: unknown } };
		if (e.type !== "message") continue;
		const msg = e.message;
		if (!msg || msg.role !== "toolResult" || msg.toolName !== TOOL_NAME) continue;
		if (!isTodoDetails(msg.details)) continue;
		tasks = cloneTasks(
			msg.details.tasks.filter(
				(task): task is Task =>
					!!task &&
					typeof task === "object" &&
					typeof (task as Record<string, unknown>).content === "string" &&
					((task as Record<string, unknown>).status === "pending" ||
						(task as Record<string, unknown>).status === "in_progress" ||
						(task as Record<string, unknown>).status === "completed"),
			),
		);
	}
	return tasks;
}

function syncTasks(tasks: readonly Task[]): void {
	cachedTasks = cloneTasks(tasks);
	cacheHydrated = true;
	widgetTui?.requestRender();
}

function formatStatusLabel(status: TaskStatus): string {
	switch (status) {
		case "pending":
			return "pending";
		case "in_progress":
			return "in progress";
		case "completed":
			return "completed";
	}
}

function formatList(tasks: readonly Task[]): string {
	if (tasks.length === 0) return "No tasks";
	const done = tasks.filter((task) => task.status === "completed").length;
	const lines = [`${done}/${tasks.length} completed`];
	for (const task of tasks) {
		lines.push(`[${task.status}] ${task.content}`);
	}
	return lines.join("\n");
}

function renderWidget(theme: Theme): string[] {
	if (cachedTasks.length === 0) return [];
	const done = cachedTasks.filter((task) => task.status === "completed").length;
	const lines = [theme.fg("accent", `● Todos (${done}/${cachedTasks.length})`)];
	const display = cachedTasks.slice(0, MAX_WIDGET_LINES - 1);
	for (const task of display) {
		const glyph =
			task.status === "completed"
				? theme.fg("success", "✓")
				: task.status === "in_progress"
					? theme.fg("warning", "◐")
					: theme.fg("dim", "○");
			const text = task.status === "completed" ? theme.fg("dim", theme.strikethrough(task.content)) : task.content;
			lines.push(`${glyph} ${text}`);
	}
	if (cachedTasks.length > display.length) {
		lines.push(theme.fg("dim", `+${cachedTasks.length - display.length} more`));
	}
	return lines;
}

function ensureWidget(ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	const lines = renderWidget(ctx.ui.theme);
	if (lines.length === 0) {
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		widgetRegistered = false;
		widgetTui = undefined;
		return;
	}
	if (!widgetRegistered) {
		ctx.ui.setWidget(
			WIDGET_KEY,
			(tui, theme) => {
				widgetTui = tui;
				return {
					render: () => renderWidget(theme),
					invalidate: () => {
						widgetRegistered = false;
						widgetTui = undefined;
					},
				};
			},
			{ placement: "aboveEditor" },
		);
		widgetRegistered = true;
	} else {
		widgetTui?.requestRender();
	}
}

function validateTasks(raw: unknown): { tasks?: Task[]; error?: string } {
	if (raw === undefined) return { tasks: undefined };
	if (!Array.isArray(raw)) return { error: "tasks must be an array" };
	const tasks: Task[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") return { error: "each task must be an object" };
		const record = item as Record<string, unknown>;
		if (typeof record.content !== "string" || record.content.trim() === "") {
			return { error: "each task requires non-empty content" };
		}
		if (record.status !== "pending" && record.status !== "in_progress" && record.status !== "completed") {
			return { error: "each task status must be pending, in_progress, or completed" };
		}
		tasks.push({ content: record.content, status: record.status });
	}
	return { tasks };
}

function buildResult(tasks: readonly Task[], error?: string) {
	return {
		content: [{ type: "text" as const, text: error ? `Error: ${error}` : formatList(tasks) }],
		details: {
			tasks: cloneTasks(tasks),
			...(error ? { error } : {}),
		},
	};
}

export default function nativeTodoExtension(pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		syncTasks(replayFromBranch(ctx));
		ensureWidget(ctx);
	});

	pi.on("session_tree", async (_event, ctx) => {
		syncTasks(replayFromBranch(ctx));
		ensureWidget(ctx);
	});

	pi.registerTool({
		name: TOOL_NAME,
		label: "Todo",
		description:
			"Read or replace the current todo list for multi-step progress tracking. Pass the full tasks array to update the list.",
		promptSnippet: PROMPT_SNIPPET,
		promptGuidelines: PROMPT_GUIDELINES,
		parameters: ParamsSchema,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const currentTasks = cacheHydrated ? cloneTasks(cachedTasks) : replayFromBranch(ctx);
			syncTasks(currentTasks);
			const validated = validateTasks((params as { tasks?: unknown }).tasks);
			if (validated.error) {
				ensureWidget(ctx);
				return buildResult(currentTasks, validated.error);
			}
			if (validated.tasks === undefined) {
				ensureWidget(ctx);
				return buildResult(currentTasks);
			}
			syncTasks(validated.tasks);
			ensureWidget(ctx);
			return buildResult(validated.tasks);
		},
		renderCall(args, theme) {
			const tasks = (args as { tasks?: Task[] }).tasks;
			const suffix = tasks === undefined ? "read" : `${tasks.length} task${tasks.length === 1 ? "" : "s"}`;
			return new Text(theme.fg("toolTitle", theme.bold("todo ")) + theme.fg("muted", suffix), 0, 0);
		},
		renderResult(result, _opts, theme) {
			const details = result.details as { error?: string } | undefined;
			if (details?.error) return new Text(theme.fg("error", `✗ ${details.error}`), 0, 0);
			return new Text(theme.fg("success", "✓"), 0, 0);
		},
	});
}
