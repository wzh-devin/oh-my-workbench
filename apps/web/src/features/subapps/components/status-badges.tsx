import { Badge } from "@/components/reui/badge"

import { APP_STATUS_META, DEPLOYMENT_STATUS_META } from "../model/format"
import type { DeploymentStatus, SubAppStatus } from "../model/types"

/** 应用状态徽章。 */
export function AppStatusBadge({ status }: { status: SubAppStatus }) {
  const meta = APP_STATUS_META[status]
  return <Badge variant={meta.variant}>{meta.label}</Badge>
}

/** 部署状态徽章。 */
export function DeploymentStatusBadge({
  status,
}: {
  status: DeploymentStatus
}) {
  const meta = DEPLOYMENT_STATUS_META[status]
  return <Badge variant={meta.variant}>{meta.label}</Badge>
}
