import { afterEach, describe, expect, it, vi } from "vitest"
import { GrpcRequestRegistry } from "@/core/controller/grpc-request-registry"
import type { ClineExtensionContext } from "@/shared/cline"

const { testRegistry, handleGrpcRequestMock, handleGrpcRequestCancelMock } = vi.hoisted(() => {
	return {
		testRegistry: { current: null as GrpcRequestRegistry | null },
		handleGrpcRequestMock: vi.fn().mockResolvedValue(undefined),
		handleGrpcRequestCancelMock: vi.fn().mockResolvedValue(undefined),
	}
})

vi.mock("@core/controller/index", () => ({
	Controller: class MockController {
		clearTask = vi.fn()
		dispose = vi.fn().mockResolvedValue(undefined)
	},
}))

vi.mock("@/services/telemetry", () => ({
	telemetryService: {
		capturePanelOpened: vi.fn(),
	},
}))

vi.mock("@core/controller/ui/subscribeToShowWebview", () => ({
	sendShowWebviewEvent: vi.fn().mockResolvedValue(undefined),
}))

vi.mock("@/hosts/host-provider", () => ({
	HostProvider: {
		get: () => ({ extensionFsPath: "/ext" }),
	},
}))

vi.mock("@/core/controller/grpc-handler", () => ({
	getRequestRegistry: () => {
		if (!testRegistry.current) {
			testRegistry.current = new GrpcRequestRegistry()
		}
		return testRegistry.current
	},
	handleGrpcRequest: handleGrpcRequestMock,
	handleGrpcRequestCancel: handleGrpcRequestCancelMock,
}))

import { getRequestRegistry } from "@/core/controller/grpc-handler"
import { VscodeWebviewProvider } from "./VscodeWebviewProvider"

describe("VscodeWebviewProvider streaming subscription cleanup", () => {
	afterEach(() => {
		testRegistry.current = null
		vi.clearAllMocks()
	})

	it("cancels active streaming gRPC subscriptions when the view is disposed", async () => {
		const provider = new VscodeWebviewProvider({} as ClineExtensionContext)
		const registry = getRequestRegistry()
		const cleanupState = vi.fn()
		const cleanupPartial = vi.fn()

		registry.registerRequest("stream-state-1", cleanupState)
		registry.registerRequest("stream-partial-1", cleanupPartial)

		await provider.handleWebviewMessage({
			type: "grpc_request",
			grpc_request: {
				service: "cline.StateService",
				method: "subscribeToState",
				message: {},
				request_id: "stream-state-1",
				is_streaming: true,
			},
		})
		await provider.handleWebviewMessage({
			type: "grpc_request",
			grpc_request: {
				service: "cline.UiService",
				method: "subscribeToPartialMessage",
				message: {},
				request_id: "stream-partial-1",
				is_streaming: true,
			},
		})

		expect(handleGrpcRequestMock).toHaveBeenCalledTimes(2)
		expect(registry.hasRequest("stream-state-1")).toBe(true)
		expect(registry.hasRequest("stream-partial-1")).toBe(true)

		await provider.dispose()

		expect(cleanupState).toHaveBeenCalledTimes(1)
		expect(cleanupPartial).toHaveBeenCalledTimes(1)
		expect(registry.hasRequest("stream-state-1")).toBe(false)
		expect(registry.hasRequest("stream-partial-1")).toBe(false)
	})

	it("stops tracking streaming requests after explicit grpc_request_cancel", async () => {
		const provider = new VscodeWebviewProvider({} as ClineExtensionContext)
		const registry = getRequestRegistry()
		const cleanup = vi.fn()

		registry.registerRequest("stream-cancelled-1", cleanup)

		await provider.handleWebviewMessage({
			type: "grpc_request",
			grpc_request: {
				service: "cline.StateService",
				method: "subscribeToState",
				message: {},
				request_id: "stream-cancelled-1",
				is_streaming: true,
			},
		})
		await provider.handleWebviewMessage({
			type: "grpc_request_cancel",
			grpc_request_cancel: {
				request_id: "stream-cancelled-1",
			},
		})

		expect(handleGrpcRequestCancelMock).toHaveBeenCalledTimes(1)

		// Disposing should not cancel an already-untracked request ID
		await provider.dispose()
		expect(cleanup).not.toHaveBeenCalled()
	})
})
