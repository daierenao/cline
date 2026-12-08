import { describe, expect, it, vi } from "vitest";
import {
	discoverOpenAiCompatibleModelIds,
	isOpenAiCompatibleProvider,
	resolveModelPickerSource,
} from "./openai-compatible-models";

function jsonResponse(payload: unknown, status = 200): Response {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { "content-type": "application/json" },
	});
}

function modelsResponse(ids: string[]): Response {
	return jsonResponse({ data: ids.map((id) => ({ id })) });
}

describe("isOpenAiCompatibleProvider", () => {
	it("treats the built-in openai-compatible provider as discoverable", () => {
		expect(
			isOpenAiCompatibleProvider({ providerId: "openai-compatible" }),
		).toBe(true);
		expect(isOpenAiCompatibleProvider({ providerId: "openai" })).toBe(true);
	});

	it("treats a named provider configured with the openai-compatible client as discoverable", () => {
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { client: "openai-compatible", protocol: "openai-chat" },
				config: { clientType: "openai-compatible" },
			}),
		).toBe(true);
	});

	it("accepts client metadata coming from the resolved config alone", () => {
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				config: { clientType: "openai-compatible" },
			}),
		).toBe(true);
	});

	it("resolves a named provider without an explicit client the way the provider registry does", () => {
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: {},
			}),
		).toBe(true);
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { protocol: "openai-chat" },
			}),
		).toBe(true);
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { protocol: "openai-r1" },
			}),
		).toBe(true);
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { protocol: "openai-responses" },
			}),
		).toBe(false);
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { protocol: "anthropic" },
			}),
		).toBe(false);
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { protocol: "gemini" },
			}),
		).toBe(false);
	});

	it("keeps providers on other clients out of endpoint discovery", () => {
		expect(
			isOpenAiCompatibleProvider({
				providerId: "customname",
				settings: { client: "anthropic", protocol: "anthropic" },
				config: { clientType: "anthropic" },
			}),
		).toBe(false);
	});

	it("does not classify a provider without saved metadata", () => {
		expect(isOpenAiCompatibleProvider({ providerId: "customname" })).toBe(
			false,
		);
	});

	it("never reclassifies built-in catalog providers", () => {
		for (const providerId of [
			"anthropic",
			"cline",
			"cline-pass",
			"openrouter",
			"openai-native",
			"deepseek",
			"ollama",
			"lmstudio",
		]) {
			expect(isOpenAiCompatibleProvider({ providerId })).toBe(false);
			expect(
				isOpenAiCompatibleProvider({
					providerId,
					settings: { client: "openai-compatible", protocol: "openai-chat" },
					config: { clientType: "openai-compatible" },
				}),
			).toBe(false);
		}
	});
});

describe("discoverOpenAiCompatibleModelIds", () => {
	it("queries <baseUrl>/models for the built-in openai-compatible provider", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["model-a", "model-b"]));

		const ids = await discoverOpenAiCompatibleModelIds({
			providerId: "openai-compatible",
			config: { baseUrl: "https://api.example.com/v1/", apiKey: "sk-builtin" },
			fetchImpl,
		});

		expect(ids).toEqual(["model-a", "model-b"]);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe("https://api.example.com/v1/models");
		expect(init.headers).toMatchObject({
			Authorization: "Bearer sk-builtin",
		});
	});

	it("queries a named provider with its own base URL, credentials and headers", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["custom-model"]));

		const ids = await discoverOpenAiCompatibleModelIds({
			providerId: "customname",
			settings: { client: "openai-compatible", protocol: "openai-chat" },
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://custom.example.com/api",
				apiKey: "customkey",
				headers: { "X-Tenant": "acme" },
			},
			fetchImpl,
		});

		expect(ids).toEqual(["custom-model"]);
		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(url).toBe("https://custom.example.com/api/models");
		expect(init.headers).toMatchObject({
			Authorization: "Bearer customkey",
			"X-Tenant": "acme",
		});
	});

	it("uses each provider's own credentials when the picker switches provider", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["model-a"]));

		await discoverOpenAiCompatibleModelIds({
			providerId: "first",
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://first.example.com/api",
				apiKey: "first-key",
			},
			fetchImpl,
		});
		await discoverOpenAiCompatibleModelIds({
			providerId: "second",
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://second.example.com/api",
				apiKey: "second-key",
			},
			fetchImpl,
		});

		const [firstUrl, firstInit] = fetchImpl.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		const [secondUrl, secondInit] = fetchImpl.mock.calls[1] as unknown as [
			string,
			RequestInit,
		];
		expect(firstUrl).toBe("https://first.example.com/api/models");
		expect(firstInit.headers).toMatchObject({
			Authorization: "Bearer first-key",
		});
		expect(secondUrl).toBe("https://second.example.com/api/models");
		expect(secondInit.headers).toMatchObject({
			Authorization: "Bearer second-key",
		});
	});

	it("keeps an explicit authorization header instead of deriving one", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["model-a"]));

		await discoverOpenAiCompatibleModelIds({
			providerId: "customname",
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://custom.example.com/api",
				apiKey: "customkey",
				headers: { authorization: "Basic abc123" },
			},
			fetchImpl,
		});

		const [, init] = fetchImpl.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(init.headers).toMatchObject({ authorization: "Basic abc123" });
		expect(init.headers).not.toHaveProperty("Authorization");
	});

	it("never probes /models for providers that are not openai-compatible", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["model-a"]));

		for (const providerId of ["anthropic", "cline", "openrouter"]) {
			expect(
				await discoverOpenAiCompatibleModelIds({
					providerId,
					settings: { client: "anthropic", protocol: "anthropic" },
					config: {
						clientType: "anthropic",
						baseUrl: "https://api.example.com",
						apiKey: "sk-test",
					},
					fetchImpl,
				}),
			).toEqual([]);
		}

		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("returns [] when the endpoint answers with an empty list", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse([]));

		expect(
			await discoverOpenAiCompatibleModelIds({
				providerId: "customname",
				config: {
					clientType: "openai-compatible",
					baseUrl: "https://custom.example.com/api",
				},
				fetchImpl,
			}),
		).toEqual([]);
	});

	it("returns [] when the request fails or the endpoint errors", async () => {
		const failing = vi.fn(async () => jsonResponse({ error: "nope" }, 500));
		const rejecting = vi.fn(async () => {
			throw new Error("connection refused");
		});
		const input = {
			providerId: "customname",
			config: {
				clientType: "openai-compatible" as const,
				baseUrl: "https://custom.example.com/api",
			},
		};

		expect(
			await discoverOpenAiCompatibleModelIds({ ...input, fetchImpl: failing }),
		).toEqual([]);
		expect(
			await discoverOpenAiCompatibleModelIds({
				...input,
				fetchImpl: rejecting,
			}),
		).toEqual([]);
	});

	it("returns [] without a usable base URL", async () => {
		const fetchImpl = vi.fn(async () => modelsResponse(["model-a"]));

		expect(
			await discoverOpenAiCompatibleModelIds({
				providerId: "customname",
				config: { clientType: "openai-compatible", baseUrl: "not a url" },
				fetchImpl,
			}),
		).toEqual([]);
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("deduplicates and trims the ids the endpoint reports", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({
				data: [{ id: " model-a " }, { id: "model-a" }, { id: "" }, { id: 7 }],
			}),
		);

		expect(
			await discoverOpenAiCompatibleModelIds({
				providerId: "customname",
				config: {
					clientType: "openai-compatible",
					baseUrl: "https://custom.example.com/api",
				},
				fetchImpl,
			}),
		).toEqual(["model-a"]);
	});
});

describe("resolveModelPickerSource", () => {
	it("surfaces endpoint ids when discovery succeeds", () => {
		expect(
			resolveModelPickerSource({
				usesEndpointDiscovery: true,
				endpointModelIdCount: 2,
				catalogModelCount: 0,
			}),
		).toBe("endpoint");
	});

	it("preserves the catalog when discovery comes back empty", () => {
		expect(
			resolveModelPickerSource({
				usesEndpointDiscovery: true,
				endpointModelIdCount: 0,
				catalogModelCount: 3,
			}),
		).toBe("catalog");
	});

	it("falls back to manual model-id entry when nothing else is available", () => {
		expect(
			resolveModelPickerSource({
				usesEndpointDiscovery: true,
				endpointModelIdCount: 0,
				catalogModelCount: 0,
			}),
		).toBe("manual");
	});

	it("keeps built-in providers on their catalog path", () => {
		expect(
			resolveModelPickerSource({
				usesEndpointDiscovery: false,
				endpointModelIdCount: 0,
				catalogModelCount: 0,
			}),
		).toBe("catalog");
	});
});

describe("discovery is suggestion-only", () => {
	it("leaves the selected model and known models untouched", async () => {
		const config = Object.freeze({
			providerId: "customname",
			modelId: "defaultmodel",
			knownModels: Object.freeze({ defaultmodel: { id: "defaultmodel" } }),
		});
		const fetchImpl = vi.fn(async () => modelsResponse(["endpoint-model"]));

		const ids = await discoverOpenAiCompatibleModelIds({
			providerId: config.providerId,
			settings: { client: "openai-compatible", protocol: "openai-chat" },
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://custom.example.com/api",
				apiKey: "customkey",
			},
			fetchImpl,
		});
		const source = resolveModelPickerSource({
			usesEndpointDiscovery: true,
			endpointModelIdCount: ids.length,
			catalogModelCount: Object.keys(config.knownModels).length,
		});

		expect(source).toBe("endpoint");
		expect(config.modelId).toBe("defaultmodel");
		expect(config.knownModels).toEqual({
			defaultmodel: { id: "defaultmodel" },
		});
	});

	it("keeps the catalog and the selected model when discovery fails", async () => {
		const config = Object.freeze({
			providerId: "customname",
			modelId: "defaultmodel",
			knownModels: Object.freeze({ defaultmodel: { id: "defaultmodel" } }),
		});
		const fetchImpl = vi.fn(async () => jsonResponse({ error: "nope" }, 500));

		const ids = await discoverOpenAiCompatibleModelIds({
			providerId: config.providerId,
			settings: { client: "openai-compatible", protocol: "openai-chat" },
			config: {
				clientType: "openai-compatible",
				baseUrl: "https://custom.example.com/api",
			},
			fetchImpl,
		});
		const source = resolveModelPickerSource({
			usesEndpointDiscovery: true,
			endpointModelIdCount: ids.length,
			catalogModelCount: Object.keys(config.knownModels).length,
		});

		expect(ids).toEqual([]);
		expect(source).toBe("catalog");
		expect(config.modelId).toBe("defaultmodel");
	});
});
