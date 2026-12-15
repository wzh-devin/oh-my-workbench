import { Navigate, useParams } from "react-router"
import { TraceWorkbench } from "@/features/trace"

export default function TraceSessionPage() {
  const { sessionId } = useParams<{ sessionId: string }>()
  if (!sessionId) {
    return <Navigate to="/traces" replace />
  }
  return <TraceWorkbench sessionId={sessionId} />
}
