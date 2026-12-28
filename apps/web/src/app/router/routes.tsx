import { Navigate, type RouteObject } from "react-router"

import { Skeleton } from "@/components/ui/skeleton"
import { SETTINGS_ITEMS } from "@/features/settings/components/data"
import ErrorPage from "@/pages/error"
import NotFound from "@/pages/not-found"

import { AppLayout } from "../layouts/app-layout"
import { AppProviders } from "../providers/app-providers"

/** Show a skeleton while a route is loading. */
function PageLoading() {
  return (
    <main
      className="flex min-h-svh flex-col gap-4 p-6"
      role="status"
      aria-label="Loading page"
    >
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full" />
    </main>
  )
}

export const routes: RouteObject[] = [
  {
    Component: AppProviders,
    ErrorBoundary: ErrorPage,
    HydrateFallback: PageLoading,
    children: [
      { index: true, element: <Navigate to="/agent" replace /> },
      // 旧书签在挂载工作台布局前跳转，避免登录后再回到已下线的页面。
      { path: "dashboard", element: <Navigate to="/agent" replace /> },
      {
        path: "apps/verify",
        lazy: async () => ({
          Component: (await import("@/pages/verify")).default,
        }),
      },
      {
        path: "login",
        lazy: async () => ({
          Component: (await import("@/pages/login")).default,
        }),
      },
      {
        Component: AppLayout,
        children: [
          {
            path: "sandboxes/:view?",
            lazy: async () => ({
              Component: (await import("@/features/sandboxes/sandbox-page"))
                .SandboxPage,
            }),
          },
          {
            path: "agent",
            lazy: async () => ({
              Component: (await import("@/pages/agent")).default,
            }),
          },
          {
            path: "agent/chat/:sessionId",
            lazy: async () => ({
              Component: (await import("@/pages/agent")).default,
            }),
          },
          {
            path: "agent/settings",
            element: <Navigate to="/agent/settings/plugins" replace />,
          },
          {
            path: "agent/settings/:section",
            lazy: async () => ({
              Component: (await import("@/pages/agent-settings")).default,
            }),
          },
          {
            path: "traces",
            lazy: async () => ({
              Component: (await import("@/pages/traces")).default,
            }),
          },
          {
            path: "traces/sessions/:sessionId",
            lazy: async () => ({
              Component: (await import("@/pages/trace-session")).default,
            }),
          },
          {
            path: "apps",
            lazy: async () => ({
              Component: (await import("@/pages/apps")).default,
            }),
          },
          {
            path: "apps/run/:installation",
            lazy: async () => ({
              Component: (await import("@/features/subapps")).EmbeddedAppPage,
            }),
          },
          {
            path: "apps/open",
            lazy: async () => ({
              Component: (await import("@/features/subapps")).OpenAppPage,
            }),
          },
          {
            path: "apps/:appId",
            lazy: async () => ({
              Component: (await import("@/features/subapps")).AppDetailLayout,
            }),
            children: [
              {
                index: true,
                lazy: async () => ({
                  Component: (await import("@/features/subapps")).AppOverview,
                }),
              },
              {
                path: "development",
                lazy: async () => ({
                  Component: (await import("@/features/subapps"))
                    .AppDevelopment,
                }),
              },
              {
                path: "versions",
                lazy: async () => ({
                  Component: (await import("@/features/subapps")).AppVersions,
                }),
              },
              {
                path: "events",
                lazy: async () => ({
                  Component: (await import("@/features/subapps")).AppEvents,
                }),
              },
              {
                path: "configure/:releaseId",
                lazy: async () => ({
                  Component: (await import("@/features/subapps")).DeployWizard,
                }),
              },
            ],
          },
          {
            path: "agents",
            lazy: async () => ({
              Component: (await import("@/pages/agents")).default,
            }),
          },
          {
            path: "agent-builder",
            lazy: async () => ({
              Component: (await import("@/pages/agent-builder")).default,
            }),
          },
          {
            path: "settings",
            element: (
              <Navigate to={`/settings/${SETTINGS_ITEMS[0].value}`} replace />
            ),
          },
          {
            path: "settings/:section",
            lazy: async () => ({
              Component: (await import("@/pages/settings")).default,
            }),
          },
        ],
      },
      { path: "*", Component: NotFound },
    ],
  },
]
