// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsView } from "./settings-view";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/desktop-client", () => ({
	desktopClient: { invoke },
	isTauriAvailable: vi.fn(() => false),
	openExternalUrl: vi.fn(),
}));

const connectedCline = {
	id: "cline",
	name: "Cline",
	models: 1,
	color: "#000",
	letter: "CL",
	enabled: true,
	configured: true,
	oauthAccessTokenPresent: true,
	capabilities: ["oauth"],
	modelList: [],
};
const connectedClinePass = {
	...connectedCline,
	id: "cline-pass",
	name: "ClinePass",
	letter: "CP",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	Object.assign(globalThis, {
		IS_REACT_ACT_ENVIRONMENT: true,
		ResizeObserver: class {
			disconnect() {}
			observe() {}
			unobserve() {}
		},
	});
	if (typeof window.localStorage.clear !== "function") {
		Object.defineProperty(window, "localStorage", {
			configurable: true,
			value: window.sessionStorage,
		});
	}
	window.localStorage.clear();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(async () => {
	await act(async () => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

describe("SettingsView provider sign-out", () => {
	it("confirms a Cline sign-out immediately without waiting for the save or a loading refetch", async () => {
		let resolveSave!: (value: unknown) => void;
		let catalogCalls = 0;
		invoke.mockImplementation(async (command: string) => {
			if (command === "get_feature_flags") {
				return { flags: {} };
			}
			if (command === "list_provider_catalog") {
				catalogCalls++;
				return {
					providers:
						catalogCalls === 1
							? [connectedCline, connectedClinePass]
							: [
									{
										...connectedCline,
										enabled: false,
										configured: false,
										oauthAccessTokenPresent: false,
									},
									{
										...connectedClinePass,
										enabled: false,
										configured: false,
										oauthAccessTokenPresent: false,
									},
								],
					settingsPath: "/tmp/providers.json",
				};
			}
			if (command === "list_provider_models") {
				return { providerId: "cline", models: [] };
			}
			if (command === "save_provider_settings") {
				return await new Promise((resolve) => {
					resolveSave = resolve;
				});
			}
			return {};
		});

		await act(async () => {
			root.render(
				<SettingsView
					onExportDiagnostics={vi.fn()}
					onNavigateSection={vi.fn()}
					section="Providers"
				/>,
			);
		});
		await vi.waitFor(() => {
			expect(container.textContent).toContain("Cline");
		});

		const signOut = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent === "Sign out",
		);
		expect(signOut).toBeDefined();
		await act(async () => signOut?.click());

		// The optimistic sign-out is visible while the settings write is still
		// in flight and no full-screen loading state replaces the panel.
		expect(container.textContent).toContain("Not configured");
		expect(container.textContent).toContain("Sign in to Cline");
		expect(container.textContent).not.toContain("Loading providers...");
		expect(invoke).toHaveBeenCalledWith("save_provider_settings", {
			provider: "cline",
			enabled: false,
			api_key: undefined,
			base_url: undefined,
			settings: undefined,
		});

		await act(async () => {
			resolveSave({
				providerId: "cline",
				enabled: false,
				settingsPath: "/tmp/providers.json",
			});
		});
		await vi.waitFor(() => {
			expect(catalogCalls).toBeGreaterThanOrEqual(2);
		});
		expect(container.textContent).toContain("Not configured");
	});
});
