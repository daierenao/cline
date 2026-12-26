// Replaces classic message streaming from src/core/task/index.ts (see origin/main)
//
// Bridges SDK session events to the webview's gRPC streaming subscriptions.
// When the SDK emits session events (text chunks, tool calls, etc.), this
// module translates them to proto ClineMessages and pushes them through
// the subscribeToPartialMessage and subscribeToState streams the webview
// already listens on.

import type { CoreSessionEvent } from "@cline/core"
import { sendStateUpdate } from "@core/controller/state/subscribeToState"
import { sendPartialMessageEvent } from "@core/controller/ui/subscribeToPartialMessage"
import type { ClineMessage, ExtensionState } from "@shared/ExtensionMessage"
import type { ClineMessage as ProtoClineMessage } from "@shared/proto/cline/ui"
import { convertClineMessageToProto } from "@shared/proto-conversions/cline-message"
import { Logger } from "@shared/services/Logger"
import type { MessageTranslatorState } from "./message-translator"
import type { SessionEventListener } from "./sdk-message-coordinator"

/**
 * Manages the bridge between SDK session events and webview gRPC streams.
 *
 * When the SDK emits events, this bridge:
 * 1. Translates them to ClineMessage[] via the message translator
 * 2. Converts each ClineMessage to proto format
 * 3. Pushes them through the subscribeToPartialMessage gRPC stream
 * 4. Pushes state updates through the subscribeToState gRPC stream
 *    on significant events (turn complete, session ended)
 *
 * The bridge needs access to the controller's getStateToPostToWebview()
 * method to push state updates that include the current task's messages
 * and task history. Without this, state updates would have empty messages.
 */
export interface WebviewGrpcBridgeOptions {
	/**
	 * Minimum interval between partial-message IPC pushes for the same message `ts`.
	 * Leading edge fires immediately; intermediate chunks coalesce to the latest snapshot
	 * and flush on the trailing edge. Final (`!partial`) messages flush immediately.
	 */
	partialThrottleMs?: number
}

export class WebviewGrpcBridge {
	private static readonly DEFAULT_PARTIAL_THROTTLE_MS = 50
	/** Function to get the full ExtensionState from the controller */
	private getStateFn?: () => Promise<import("@shared/ExtensionMessage").ExtensionState>
	private readonly partialThrottleMs: number
	private readonly pendingPartials = new Map<number, ClineMessage>()
	private readonly partialTimers = new Map<number, ReturnType<typeof setTimeout>>()

	constructor(_translatorState: MessageTranslatorState, options: WebviewGrpcBridgeOptions = {}) {
		// translatorState is kept as a constructor param for API compatibility
		// but translation is done in SdkController, not in the bridge
		this.partialThrottleMs = options.partialThrottleMs ?? WebviewGrpcBridge.DEFAULT_PARTIAL_THROTTLE_MS
	}

	/** Cancel any pending coalesced partial-message flush timers. */
	dispose(): void {
		for (const timer of this.partialTimers.values()) {
			clearTimeout(timer)
		}
		this.partialTimers.clear()
		this.pendingPartials.clear()
	}

	/**
	 * Set the function used to get ExtensionState for state updates.
	 * This should be called after the controller is fully initialized,
	 * passing `controller.getStateToPostToWebview.bind(controller)`.
	 */
	setGetStateFn(fn: () => Promise<import("@shared/ExtensionMessage").ExtensionState>): void {
		this.getStateFn = fn
	}

	/**
	 * Create a SessionEventListener that bridges events to the webview.
	 * This is passed to SdkController.onSessionEvent().
	 */
	createListener(): SessionEventListener {
		return (messages: ClineMessage[], event: CoreSessionEvent) => {
			this.handleSessionEvent(messages, event)
		}
	}

	/**
	 * Handle a session event by pushing translated messages to webview streams.
	 *
	 * NOTE: The messages are already translated by SdkController.handleSessionEvent().
	 * We do NOT re-translate here — that would double-emit messages and corrupt
	 * the MessageTranslatorState (e.g., state.reset() on iteration_start would
	 * clear streaming timestamps that the first translation used).
	 */
	private handleSessionEvent(messages: ClineMessage[], event: CoreSessionEvent): void {
		// Push each translated message through the partial message stream.
		// Coalesce rapid partial updates for the same `ts` so high-throughput model
		// streams do not flood Electron IPC with hundreds of full-text snapshots/sec.
		for (const message of messages) {
			if (message.partial === true && this.partialThrottleMs > 0) {
				this.schedulePartialMessage(message)
			} else {
				this.clearPendingPartial(message.ts)
				void this.pushPartialMessage(message)
			}
		}

		// Check if we need to push a state update based on event type.
		// Do NOT call translateSessionEvent() again — the messages are already
		// translated. Just check the raw event type for state update triggers.
		const needsStateUpdate =
			event.type === "ended" ||
			(event.type === "agent_event" && (event.payload.event.type === "done" || event.payload.event.type === "error"))

		if (needsStateUpdate) {
			// Push state update asynchronously — don't block the event stream
			this.pushStateUpdate().catch((err) => {
				Logger.error("[WebviewGrpcBridge] Failed to push state update:", err)
			})
		}
	}

	private schedulePartialMessage(message: ClineMessage): void {
		const ts = message.ts
		if (!this.partialTimers.has(ts)) {
			// Leading edge: deliver the first chunk immediately, then coalesce subsequent
			// chunks arriving within the throttle window.
			void this.pushPartialMessage(message)
			this.armPartialCooldown(ts)
			return
		}
		this.pendingPartials.set(ts, message)
	}

	private armPartialCooldown(ts: number): void {
		const timer = setTimeout(() => {
			this.partialTimers.delete(ts)
			const pending = this.pendingPartials.get(ts)
			if (!pending) {
				return
			}
			this.pendingPartials.delete(ts)
			void this.pushPartialMessage(pending)
			this.armPartialCooldown(ts)
		}, this.partialThrottleMs)
		timer.unref?.()
		this.partialTimers.set(ts, timer)
	}

	private clearPendingPartial(ts: number): void {
		const timer = this.partialTimers.get(ts)
		if (timer) {
			clearTimeout(timer)
			this.partialTimers.delete(ts)
		}
		this.pendingPartials.delete(ts)
	}

	/**
	 * Push a ClineMessage to the webview via the subscribeToPartialMessage stream.
	 */
	private async pushPartialMessage(message: ClineMessage): Promise<void> {
		try {
			const protoMessage: ProtoClineMessage = convertClineMessageToProto(message)
			await sendPartialMessageEvent(protoMessage)
		} catch (error) {
			Logger.error("[WebviewGrpcBridge] Failed to push partial message:", error)
		}
	}

	/**
	 * Push a state update to the webview via the subscribeToState stream.
	 * This is called on significant events (turn complete, session ended).
	 *
	 * Uses the controller's getStateToPostToWebview() when available,
	 * which includes the current task's messages and task history.
	 * Falls back to a minimal state update without task data.
	 */
	private async pushStateUpdate(): Promise<void> {
		try {
			if (this.getStateFn) {
				// Use the controller's getStateToPostToWebview() which
				// includes messages, currentTaskItem, and task history
				const state = await this.getStateFn()
				await sendStateUpdate(state)
			} else {
				// Fallback: build a minimal state without task data
				const { getStateToPostToWebview } = await import("@core/controller/state/getStateToPostToWebview")
				const { StateManager } = await import("@core/storage/StateManager")
				const stateManager = StateManager.get()
				const state = await getStateToPostToWebview({
					task: undefined,
					stateManager,
					mcpHub: undefined,
					backgroundCommandRunning: false,
					foregroundCommandRunning: false,
					backgroundCommandTaskId: undefined,
				})
				await sendStateUpdate(state)
			}
		} catch (error) {
			Logger.error("[WebviewGrpcBridge] Failed to push state update:", error)
		}
	}

	/**
	 * Push a state update using the controller's getStateToPostToWebview method.
	 * This is the preferred way when the controller is available.
	 */
	async pushStateUpdateFromController(getState: () => Promise<ExtensionState>): Promise<void> {
		try {
			const state = await getState()
			await sendStateUpdate(state)
		} catch (error) {
			Logger.error("[WebviewGrpcBridge] Failed to push state update from controller:", error)
		}
	}
}

/**
 * Standalone function to push a ClineMessage to the webview.
 * Useful for one-off messages outside the bridge's event loop.
 */
export async function pushMessageToWebview(message: ClineMessage): Promise<void> {
	try {
		const protoMessage: ProtoClineMessage = convertClineMessageToProto(message)
		await sendPartialMessageEvent(protoMessage)
	} catch (error) {
		Logger.error("[WebviewGrpcBridge] Failed to push message to webview:", error)
	}
}
