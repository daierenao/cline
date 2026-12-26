import type { ClineMessage } from "@shared/ExtensionMessage"
import { act, render } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@cline/ui", () => ({
	GeneratedMediaContent: () => null,
}))
vi.mock("@/context/ExtensionStateContext", () => ({
	useExtensionState: () => ({
		backgroundEditEnabled: false,
		mcpServers: [],
		vscodeTerminalExecutionMode: "vscodeTerminal",
		clineMessages: [],
		showFeatureTips: false,
		enableCheckpointsSetting: false,
		turnState: undefined,
		currentCloudTask: undefined,
		mode: "act",
	}),
}))
vi.mock("@/services/grpc-client", () => ({
	FileServiceClient: {},
	UiServiceClient: {},
}))
vi.mock("@/components/mcp/chat-display/McpResponseDisplay", () => ({ default: () => null }))
vi.mock("@/components/mcp/configuration/tabs/installed/server-row/McpResourceRow", () => ({ default: () => null }))
vi.mock("@/components/mcp/configuration/tabs/installed/server-row/McpToolRow", () => ({ default: () => null }))
vi.mock("@/components/common/CopyButton", async () => {
	const React = await import("react")
	return {
		WithCopyButton: React.forwardRef(({ children }: any, _ref: any) => children),
	}
})
vi.mock("lucide-react", () => {
	const Icon = () => null
	return {
		BellIcon: Icon,
		ChevronDownIcon: Icon,
		ChevronRightIcon: Icon,
		CircleXIcon: Icon,
		FileCode2Icon: Icon,
		FilePlus2Icon: Icon,
		FoldVerticalIcon: Icon,
		ImageUpIcon: Icon,
		LightbulbIcon: Icon,
		Link2Icon: Icon,
		LoaderCircleIcon: Icon,
		PencilIcon: Icon,
		SearchIcon: Icon,
		SettingsIcon: Icon,
		SquareArrowOutUpRightIcon: Icon,
		SquareMinusIcon: Icon,
		TerminalIcon: Icon,
		TriangleAlertIcon: Icon,
	}
})
vi.mock("@/components/common/Thumbnails", () => ({ default: () => null }))
vi.mock("../common/CodeAccordian", () => ({ default: () => null, cleanPathPrefix: (s: string) => s }))
vi.mock("./MarkdownRow", () => ({ MarkdownRow: ({ markdown }: { markdown?: string }) => <div>{markdown}</div> }))
vi.mock("./CommandOutputRow", () => ({ CommandOutputContent: () => null, CommandOutputRow: () => null }))
vi.mock("./CompactionRow", () => ({ default: () => null }))
vi.mock("./CompletionOutputRow", () => ({ CompletionOutputRow: () => null }))
vi.mock("./DiffEditRow", () => ({ DiffEditRow: () => null }))
vi.mock("./ErrorRow", () => ({ default: () => null }))
vi.mock("./FeatureTip", () => ({ FeatureTip: () => null }))
vi.mock("./HookMessage", () => ({ default: () => null }))
vi.mock("./NewTaskPreview", () => ({ default: () => null }))
vi.mock("./PlanCompletionOutputRow", () => ({ default: () => null }))
vi.mock("./QuoteButton", () => ({ default: () => null }))
vi.mock("./ReportBugPreview", () => ({ default: () => null }))
vi.mock("./RequestStartRow", () => ({ RequestStartRow: () => null }))
vi.mock("./SearchResultsDisplay", () => ({ default: () => null }))
vi.mock("./SubagentStatusRow", () => ({ default: () => null }))
vi.mock("./ThinkingRow", () => ({ ThinkingRow: () => null }))
vi.mock("./UserMessage", () => ({ default: () => null }))
vi.mock("@/components/chat/OptionsButtons", () => ({ OptionsButtons: () => null }))
vi.mock("@/components/cloud/CloudProvisioningRow", () => ({ CloudProvisioningRow: () => null }))

import ChatRow from "./ChatRow"

type ResizeCallback = (entries: Array<{ contentRect: { height: number } }>) => void

describe("ChatRow resize observation", () => {
	let observedCallbacks: ResizeCallback[] = []
	let disconnectCalls = 0
	const originalResizeObserver = globalThis.ResizeObserver

	beforeEach(() => {
		observedCallbacks = []
		disconnectCalls = 0
		globalThis.ResizeObserver = class MockResizeObserver {
			private readonly cb: ResizeCallback
			constructor(cb: ResizeCallback) {
				this.cb = cb
			}
			observe() {
				observedCallbacks.push(this.cb)
			}
			unobserve() {}
			disconnect() {
				disconnectCalls += 1
			}
		} as unknown as typeof ResizeObserver
	})

	afterEach(() => {
		globalThis.ResizeObserver = originalResizeObserver
	})

	const baseMessage: ClineMessage = {
		ts: 100,
		type: "say",
		say: "text",
		text: "Hello world",
	}

	it("does not mount hidden iframes or create a ResizeObserver for non-last rows", () => {
		const onHeightChange = vi.fn()
		const { container } = render(
			<ChatRow
				isExpanded={false}
				isLast={false}
				message={baseMessage}
				onHeightChange={onHeightChange}
				onLastRowContentChange={vi.fn()}
				onSetQuote={vi.fn()}
				onToggleExpand={vi.fn()}
			/>,
		)

		expect(container.querySelectorAll("iframe")).toHaveLength(0)
		expect(observedCallbacks).toHaveLength(0)
	})

	it("observes only the last row with ResizeObserver, reports height changes, and disconnects when no longer last", () => {
		const onHeightChange = vi.fn()
		const onLastRowContentChange = vi.fn()
		const onSetQuote = vi.fn()
		const onToggleExpand = vi.fn()

		const { container, rerender } = render(
			<ChatRow
				isExpanded={false}
				isLast={true}
				message={baseMessage}
				onHeightChange={onHeightChange}
				onLastRowContentChange={onLastRowContentChange}
				onSetQuote={onSetQuote}
				onToggleExpand={onToggleExpand}
			/>,
		)

		expect(container.querySelectorAll("iframe")).toHaveLength(0)
		expect(observedCallbacks).toHaveLength(1)

		// Initial measurement seeds prevHeightRef without firing onHeightChange
		act(() => {
			observedCallbacks[0]([{ contentRect: { height: 100 } }])
		})
		expect(onHeightChange).not.toHaveBeenCalled()

		// Subsequent growth notifies onHeightChange(true)
		act(() => {
			observedCallbacks[0]([{ contentRect: { height: 160 } }])
		})
		expect(onHeightChange).toHaveBeenCalledWith(true)

		// Transitioning to non-last disconnects the observer
		rerender(
			<ChatRow
				isExpanded={false}
				isLast={false}
				message={baseMessage}
				onHeightChange={onHeightChange}
				onLastRowContentChange={onLastRowContentChange}
				onSetQuote={onSetQuote}
				onToggleExpand={onToggleExpand}
			/>,
		)
		expect(disconnectCalls).toBe(1)
	})
})
