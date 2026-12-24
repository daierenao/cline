"use client";

import { useCallback, useSyncExternalStore } from "react";
import {
	DEFAULT_SHOW_CHAT_ACTIVITY,
	setShowChatActivity as persistShowChatActivity,
	readShowChatActivity,
	subscribeToChatActivity,
} from "@/lib/chat-activity-preference";

export function useShowChatActivity() {
	const showChatActivity = useSyncExternalStore(
		subscribeToChatActivity,
		readShowChatActivity,
		() => DEFAULT_SHOW_CHAT_ACTIVITY,
	);
	const setShowChatActivity = useCallback((visible: boolean) => {
		persistShowChatActivity(visible);
	}, []);
	return { showChatActivity, setShowChatActivity };
}
