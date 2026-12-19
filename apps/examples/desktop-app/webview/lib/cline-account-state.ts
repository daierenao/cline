// Shared between the sidecar (which produces this result) and the webview
// (which consumes it), like the desktop transport types.

/**
 * Typed result the `cline_account` sidecar command returns when no Cline
 * account credentials exist. Being signed out is an expected state, so it
 * travels as a structured response instead of a thrown error: it must not be
 * reported to error telemetry or rendered as a raw error string.
 */
export const CLINE_ACCOUNT_NOT_AUTHENTICATED_CODE =
	"ACCOUNT_NOT_AUTHENTICATED" as const;

export type ClineAccountNotAuthenticatedResult = {
	signedIn: false;
	code: typeof CLINE_ACCOUNT_NOT_AUTHENTICATED_CODE;
};

export const CLINE_ACCOUNT_NOT_AUTHENTICATED_RESULT: ClineAccountNotAuthenticatedResult =
	{
		signedIn: false,
		code: CLINE_ACCOUNT_NOT_AUTHENTICATED_CODE,
	};

export function isClineAccountNotAuthenticatedResult(
	value: unknown,
): value is ClineAccountNotAuthenticatedResult {
	return (
		typeof value === "object" &&
		value !== null &&
		(value as ClineAccountNotAuthenticatedResult).code ===
			CLINE_ACCOUNT_NOT_AUTHENTICATED_CODE &&
		(value as ClineAccountNotAuthenticatedResult).signedIn === false
	);
}

/**
 * Whether an account-command failure means the stored Cline credentials are
 * no longer accepted. Only definitive auth signals belong here: broader
 * matches like "auth token" or "unauthorized" would turn transient refresh
 * failures and organization-permission errors into a sign-out.
 */
export function isClineAccountAuthError(error: unknown): boolean {
	if (
		typeof error === "object" &&
		error !== null &&
		(error as { status?: unknown }).status === 401
	) {
		return true;
	}
	const message = error instanceof Error ? error.message : String(error);
	const normalized = message.toLowerCase();
	return (
		normalized.includes("no cline account auth token found") ||
		normalized.includes("requires re-authentication") ||
		normalized.includes("failed with status 401") ||
		normalized.includes("re-authenticate your cline account") ||
		normalized.includes(
			"please make sure you're using the latest version of cline",
		)
	);
}
