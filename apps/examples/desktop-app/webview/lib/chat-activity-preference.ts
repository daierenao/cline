export const CHAT_ACTIVITY_STORAGE_KEY = "cline:chat-activity:v1";

export const DEFAULT_SHOW_CHAT_ACTIVITY = true;

const listeners = new Set<() => void>();

function notify(): void {
	for (const listener of listeners) {
		listener();
	}
}

/**
 * Whether the chat transcript shows the agent's working rows (thinking,
 * tool calls, intermediate narration). Off keeps only prompts, answers,
 * errors, and deliverables — the compact transcript.
 */
export function readShowChatActivity(): boolean {
	if (typeof window === "undefined") return DEFAULT_SHOW_CHAT_ACTIVITY;
	try {
		return window.localStorage.getItem(CHAT_ACTIVITY_STORAGE_KEY) !== "0";
	} catch {
		return DEFAULT_SHOW_CHAT_ACTIVITY;
	}
}

export function setShowChatActivity(visible: boolean): boolean {
	if (typeof window !== "undefined") {
		try {
			window.localStorage.setItem(
				CHAT_ACTIVITY_STORAGE_KEY,
				visible ? "1" : "0",
			);
		} catch {
			// The toggle still applies for this session when persistence fails.
		}
	}
	notify();
	return visible;
}

export function subscribeToChatActivity(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}
