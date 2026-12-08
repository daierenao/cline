import {
	isBuiltInProviderId,
	normalizeProviderId,
	type ProviderConfig,
	type ProviderSettings,
} from "@cline/core";

export const OPENAI_COMPATIBLE_PROVIDER_ID = "openai-compatible";

export type OpenAiCompatibleProviderMetadata = {
	providerId: string;
	settings?: Pick<ProviderSettings, "client" | "protocol">;
	config?: Pick<
		ProviderConfig,
		"clientType" | "baseUrl" | "apiKey" | "headers"
	>;
};

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type DiscoverOpenAiCompatibleModelIdsInput =
	OpenAiCompatibleProviderMetadata & {
		fetchImpl?: FetchLike;
		timeoutMs?: number;
	};

/**
 * Whether a provider's models can be listed by `GET <baseUrl>/models`.
 *
 * The built-in `openai-compatible` provider always qualifies. Built-in catalog
 * providers keep their own model sources and are never reclassified. Every
 * other provider is judged by its saved metadata: an explicit `openai-compatible`
 * client wins, and when `client` is omitted only OpenAI-compatible chat
 * protocols (`openai-chat`, `openai-r1`, or omitted default `openai-chat`) qualify,
 * while non-OpenAI protocols (`anthropic`, `gemini`, `ai-sdk`, `openai-responses`)
 * do not.
 */
export function isOpenAiCompatibleProvider(
	metadata: OpenAiCompatibleProviderMetadata,
): boolean {
	const providerId = normalizeProviderId(metadata.providerId);
	if (providerId === OPENAI_COMPATIBLE_PROVIDER_ID) return true;
	if (isBuiltInProviderId(providerId)) return false;

	const client = metadata.settings?.client ?? metadata.config?.clientType;
	if (client) return client === "openai-compatible";
	if (!metadata.settings && !metadata.config) return false;
	const protocol = metadata.settings?.protocol;
	return (
		protocol === undefined ||
		protocol === "openai-chat" ||
		protocol === "openai-r1"
	);
}

/**
 * Ask an OpenAI-compatible endpoint for its model list (`GET <baseUrl>/models`)
 * using the provider's own base URL, API key and headers, mirroring the
 * extension's refreshOpenAiModels handler. Returns [] when the provider is not
 * eligible or on any failure, so callers fall back to the catalog or manual
 * model-id entry.
 */
export async function discoverOpenAiCompatibleModelIds(
	input: DiscoverOpenAiCompatibleModelIdsInput,
): Promise<string[]> {
	if (!isOpenAiCompatibleProvider(input)) return [];

	try {
		const baseUrl = input.config?.baseUrl?.trim().replace(/\/+$/, "");
		if (!baseUrl || !URL.canParse(baseUrl)) return [];

		const headers: Record<string, string> = {
			...(input.config?.headers ?? {}),
		};
		const apiKey = input.config?.apiKey?.trim();
		if (
			apiKey &&
			!Object.keys(headers).some((h) => h.toLowerCase() === "authorization")
		) {
			headers.Authorization = `Bearer ${apiKey}`;
		}

		const response = await (input.fetchImpl ?? fetch)(`${baseUrl}/models`, {
			headers,
			signal: AbortSignal.timeout(input.timeoutMs ?? 5_000),
		});
		if (!response.ok) return [];
		const payload = (await response.json()) as { data?: unknown };
		const list = Array.isArray(payload?.data) ? payload.data : [];
		const ids = list
			.map((model) => {
				const id = (model as { id?: unknown } | null)?.id;
				return typeof id === "string" ? id.trim() : "";
			})
			.filter(Boolean);
		return [...new Set(ids)];
	} catch {
		return [];
	}
}

export type ModelPickerSource = "endpoint" | "catalog" | "manual";

/**
 * Where the picker takes its model list from. Endpoint ids are suggestions
 * only: an empty or failed lookup keeps a populated catalog, and only falls
 * back to free-text entry when neither source has anything to offer.
 */
export function resolveModelPickerSource(input: {
	usesEndpointDiscovery: boolean;
	endpointModelIdCount: number;
	catalogModelCount: number;
}): ModelPickerSource {
	if (!input.usesEndpointDiscovery) return "catalog";
	if (input.endpointModelIdCount > 0) return "endpoint";
	if (input.catalogModelCount > 0) return "catalog";
	return "manual";
}
