import { QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createWebQueryClient } from "./query-client.ts";
import { routeTree } from "./routeTree.gen.ts";
import "./styles.css";

const queryClient = createWebQueryClient();

const router = createRouter({
  routeTree,
  // A virtual list restores the thread by ID after its rows are available.
  scrollRestoration: ({ location }) => !("openboardThreadAnchor" in location.state),
});
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("Missing OpenBoard root");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
