import { trpc } from "@/lib/trpc";
import { queryClient } from "@/lib/queryClient";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from "@shared/const";

function readCsrfCookie(): string | null {
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const t = part.trim();
    if (!t.startsWith(`${CSRF_COOKIE_NAME}=`)) continue;
    return decodeURIComponent(t.slice(CSRF_COOKIE_NAME.length + 1));
  }
  return null;
}

let csrfPromise: Promise<string> | null = null;
function ensureCsrf(): Promise<string> {
  const cached = readCsrfCookie();
  if (cached) return Promise.resolve(cached);
  if (!csrfPromise) {
    csrfPromise = fetch("/api/csrf-token", { credentials: "include" })
      .then((r) => r.json())
      .then((d: { csrfToken?: string }) => {
        csrfPromise = null;
        return d.csrfToken || readCsrfCookie() || "";
      });
  }
  return csrfPromise;
}

const createFetchFn = () => {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const csrf = await ensureCsrf();
    const headers = new Headers(init?.headers);
    if (csrf) headers.set(CSRF_HEADER_NAME, csrf);
    if (!headers.has("content-type") && init?.body) headers.set("Content-Type", "application/json");
    return globalThis.fetch(input, { ...init, credentials: "include", headers });
  };
};

const trpcClient = trpc.createClient({
  transformer: superjson,
  links: [
    splitLink({
      condition: (op) => op.type === "mutation",
      true: httpLink({ url: "/api/trpc", fetch: createFetchFn() }),
      false: httpBatchLink({ url: "/api/trpc", fetch: createFetchFn(), maxURLLength: 2000 }),
    }),
  ],
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
