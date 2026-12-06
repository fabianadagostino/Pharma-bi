import { trpc } from "@/lib/trpc";
import { queryClient } from "@/lib/queryClient";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";

const createFetchFn = () => {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const nextInit: RequestInit = {
      ...(init ?? {}),
      credentials: "include",
    };
    if (init?.headers) {
      const headers = new Headers(init.headers);
      if (!headers.has("content-type")) headers.set("Content-Type", "application/json");
      nextInit.headers = headers;
    } else if (!(input instanceof Request)) {
      nextInit.headers = { "Content-Type": "application/json" };
    }
    return globalThis.fetch(input, nextInit);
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
