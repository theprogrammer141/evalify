export type ApiIssue = {
  path?: string;
  message: string;
};

export type ApiErrorPayload = {
  error?: string;
  message?: string;
  issues?: unknown[];
};

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly issues: ApiIssue[];
  readonly retryable: boolean;
  readonly isOffline: boolean;
  readonly isTimeout: boolean;
  readonly payload: unknown;

  constructor(options: {
    message: string;
    status: number;
    code: string;
    issues?: ApiIssue[];
    retryable?: boolean;
    isOffline?: boolean;
    isTimeout?: boolean;
    payload?: unknown;
  }) {
    super(options.message);
    this.name = "ApiClientError";
    this.status = options.status;
    this.code = options.code;
    this.issues = options.issues ?? [];
    this.retryable = options.retryable ?? false;
    this.isOffline = options.isOffline ?? false;
    this.isTimeout = options.isTimeout ?? false;
    this.payload = options.payload ?? null;
  }
}

export function extractIssues(rawIssues: unknown): ApiIssue[] {
  if (!Array.isArray(rawIssues)) return [];
  return rawIssues
    .map((item): ApiIssue | null => {
      if (typeof item === "string" && item.trim()) {
        return { message: item.trim() };
      }
      if (typeof item === "object" && item !== null && "message" in item) {
        const message =
          typeof item.message === "string" ? item.message.trim() : "";
        if (!message) return null;
        const pathValue =
          "path" in item
            ? Array.isArray(item.path)
              ? item.path.join(".")
              : typeof item.path === "string"
                ? item.path
                : undefined
            : undefined;
        return { path: pathValue, message };
      }
      return null;
    })
    .filter((issue): issue is ApiIssue => issue !== null);
}

export async function safeParseJson<T = unknown>(
  response: Response,
): Promise<T | null> {
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

function defaultStatusMessage(status: number): string {
  if (status === 400 || status === 422) {
    return "Please review the highlighted information and try again.";
  }
  if (status === 401) {
    return "Your session has expired. Please sign in again.";
  }
  if (status === 403) {
    return "You do not have permission to perform this action.";
  }
  if (status === 404) {
    return "The requested resource could not be found.";
  }
  if (status === 409) {
    return "This record was updated elsewhere or conflicts with existing data.";
  }
  if (status === 429) {
    return "Too many requests. Wait a moment and try again.";
  }
  if (status >= 500) {
    return "The server encountered an unexpected problem. Please try again.";
  }
  return "The request could not be completed. Please try again.";
}

export type ApiFetchOptions = Omit<RequestInit, "body"> & {
  body?: unknown;
  timeoutMs?: number;
  rawBody?: BodyInit | null;
};

/**
 * Standardized typed client fetch wrapper that normalizes network failures,
 * timeouts, non-JSON server responses, and structured API errors.
 */
export async function apiFetch<T>(
  input: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const {
    body,
    rawBody,
    timeoutMs = 20_000,
    headers: customHeaders,
    signal: externalSignal,
    ...rest
  } = options;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new ApiClientError({
      status: 0,
      code: "offline",
      message: "You appear to be offline. Reconnect and try again.",
      retryable: true,
      isOffline: true,
    });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId =
    timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  const abortFromExternal = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", abortFromExternal, {
        once: true,
      });
    }
  }

  try {
    const headers = new Headers(customHeaders);
    let requestBody: BodyInit | undefined;

    if (rawBody !== undefined && rawBody !== null) {
      requestBody = rawBody;
    } else if (body instanceof FormData) {
      requestBody = body;
    } else if (body !== undefined) {
      if (!headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
      }
      requestBody = JSON.stringify(body);
    }

    const response = await fetch(input, {
      ...rest,
      headers,
      body: requestBody,
      signal: controller.signal,
    });

    const payload = await safeParseJson<ApiErrorPayload & T>(response);

    if (!response.ok) {
      const code =
        typeof payload?.error === "string" && payload.error.trim()
          ? payload.error.trim()
          : `http_${response.status}`;
      const issues = extractIssues(payload?.issues);
      const serverMessage =
        typeof payload?.message === "string" && payload.message.trim()
          ? payload.message.trim()
          : issues[0]?.message ?? defaultStatusMessage(response.status);

      throw new ApiClientError({
        status: response.status,
        code,
        message: serverMessage,
        issues,
        retryable: response.status >= 500 || response.status === 429,
        payload,
      });
    }

    return (payload ?? ({} as T)) as T;
  } catch (error) {
    if (error instanceof ApiClientError) {
      throw error;
    }

    if (timedOut) {
      throw new ApiClientError({
        status: 0,
        code: "timeout",
        message: "The request timed out. Please check your connection and retry.",
        retryable: true,
        isTimeout: true,
      });
    }

    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiClientError({
        status: 0,
        code: "aborted",
        message: "The request was cancelled.",
        retryable: false,
      });
    }

    throw new ApiClientError({
      status: 0,
      code: "network_error",
      message: "Unable to reach the server. Check your connection and try again.",
      retryable: true,
      isOffline: typeof navigator !== "undefined" ? !navigator.onLine : false,
    });
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", abortFromExternal);
    }
  }
}

export function resolveApiErrorMessage(
  error: unknown,
  domainMessages: Record<string, string> = {},
  fallback = "Something went wrong. Please try again.",
): string {
  if (error instanceof ApiClientError) {
    if (error.code in domainMessages) {
      return domainMessages[error.code];
    }
    if (error.isOffline || error.isTimeout || error.status === 401 || error.status === 403 || error.status >= 500) {
      return error.message;
    }
    return error.message || fallback;
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return fallback;
}
