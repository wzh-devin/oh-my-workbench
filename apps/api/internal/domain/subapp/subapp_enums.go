// Package subapp holds the sub-app platform domain: enums, the release manifest and errors.
package subapp

// Icon references either select a bundled glyph or carry a self-contained PNG.
const (
	IconPNGPrefix = "data:image/png;base64,"
	MaxIconBytes  = 32 << 10
	MaxIconSide   = 256
)

var lucideIcons = map[string]bool{
	"lucide:notebook-pen":   true,
	"lucide:list-checks":    true,
	"lucide:list-todo":      true,
	"lucide:calendar":       true,
	"lucide:clock":          true,
	"lucide:folder":         true,
	"lucide:files":          true,
	"lucide:mail":           true,
	"lucide:book-open":      true,
	"lucide:database":       true,
	"lucide:globe":          true,
	"lucide:chart-column":   true,
	"lucide:terminal":       true,
	"lucide:code":           true,
	"lucide:bot":            true,
	"lucide:image":          true,
	"lucide:music":          true,
	"lucide:message-square": true,
	"lucide:settings":       true,
	"lucide:star":           true,
}

// Variable stages. Build-time values reach the browser and can never be secret.
const (
	StageBuild   = "build"
	StageRuntime = "runtime"
)

// Application output streams in runtime logs and archived deployment consoles.
const (
	LogStdout = "stdout"
	LogStderr = "stderr"
)

// Management operations use the same names in tool parameters and receipts.
const (
	ManageStart       = "start"
	ManageStop        = "stop"
	ManageRestart     = "restart"
	ManageBuild       = "build"
	ManagePublish     = "build_and_publish"
	ManageDeploy      = "deploy"
	ManageRedeploy    = "redeploy"
	ManageRollback    = "rollback"
	ManageConfigure   = "configure"
	ManagePermissions = "permissions"
)

// App-center views exposed to read-only inspection of a referenced installation.
const (
	InspectOverview    = "overview"
	InspectSource      = "source"
	InspectLogs        = "logs"
	InspectHealth      = "health"
	InspectEvents      = "events"
	InspectDeployments = "deployments"
	InspectBuilds      = "builds"
	InspectReleases    = "releases"
	InspectConfigs     = "configs"
	InspectPermissions = "permissions"
)

// Instance states of a server app's container as seen by the API.
const (
	InstanceNone     = "none"
	InstanceRunning  = "running"
	InstanceSleeping = "sleeping"
)

// App statuses derived from the live deployment, the stop flag and recent health checks.
const (
	AppDraft     = "draft"
	AppRunning   = "running"
	AppSleeping  = "sleeping"
	AppUnknown   = "unknown"
	AppUnhealthy = "unhealthy"
	AppStopped   = "stopped"
	AppFailed    = "failed"
)

// Deployment statuses.
const (
	DeploymentRunning    = "running"
	DeploymentLive       = "live"
	DeploymentFailed     = "failed"
	DeploymentSuperseded = "superseded"
)

// Deployment triggers.
const (
	TriggerDeploy   = "deploy"
	TriggerRollback = "rollback"
)

// Deployment step names, in execution order.
const (
	StepValidate = "validate"
	StepPrepare  = "prepare"
	StepHealth   = "health"
	StepSwitch   = "switch"
)

// Step results.
const (
	StepDone    = "done"
	StepFailed  = "failed"
	StepSkipped = "skipped"
)

// Event kinds shown on the events tab.
const (
	EventRelease = "release"
	EventConfig  = "config"
	EventDeploy  = "deploy"
	EventHealth  = "health"
	EventControl = "control"
)

// Event levels.
const (
	LevelInfo  = "info"
	LevelWarn  = "warn"
	LevelError = "error"
)

// Starter templates create isolated source workspaces.
const (
	TemplateFullstack   = "fullstack"
	WorkspaceRepository = "omw.local/workspace/apps"
	MaxWorkspaceArchive = 64 << 20
	NodeBuildWorkspace  = "workspace"
	TemplateStatic      = "static"
)

// Release sources.
const (
	SourceBuild   = "build"
	SourceUpload  = "upload"
	SourceCatalog = "catalog"
)

// Component packages use explicit roles.
const (
	SchemaVersion      = 1
	ComponentStatic    = "static"
	ComponentContainer = "container"
	PlatformPrefix     = "/__omw"
	ActionPrefix       = "/__actions"
	APIPrefix          = "/api"
)

// RouteTarget is the owner of a normalized public request path.
type RouteTarget string

const (
	RoutePublic   RouteTarget = "public"
	RouteDenied   RouteTarget = "denied"
	RoutePlatform RouteTarget = "platform"
	RouteWeb      RouteTarget = "web"
	RouteAPI      RouteTarget = "api"
)

// Browser identity is a short-lived assertion for one installed application and deployment.
const (
	AppCookie          = "omw_app"
	SecureAppCookie    = "__Host-omw_app"
	IdentitySetting    = "subapp.identity.ed25519"
	IdentityHeader     = "X-Omw-Identity"
	IdentityIssuer     = "omw-gateway"
	BrowserVia         = "browser"
	VerificationVia    = "verification"
	AgentVia           = "agent"
	WorkbenchVia       = "workbench"
	ApplicationVia     = "application"
	ActionTicketHeader = "X-Omw-Action-Ticket"
	JWKSPath           = PlatformPrefix + "/jwks"
)

// WebDeploymentHeader pins the Go static handler to the selected Traefik route and never grants access.
const WebDeploymentHeader = "X-Omw-Web-Deployment"

// WakeDeploymentHeader pins the Go cold-start handler to an already selected deployment.
const WakeDeploymentHeader = "X-Omw-Wake-Deployment"

// Deployment credentials are private to the internal application network.
const (
	InstallationIDEnv  = "OMW_APP_ID"
	DeploymentIDEnv    = "OMW_DEPLOYMENT_ID"
	IdentityKeysEnv    = "OMW_IDENTITY_JWKS"
	DeploymentTokenEnv = "OMW_APP_TOKEN"
	ActionURLEnv       = "OMW_ACTION_URL"
	ActionHost         = "omw.internal"
	ActionPort         = 11992
	ActionPath         = "/invoke"
)

// Source project image metadata and database routing conventions.
const (
	ActionManifestLabel = "org.omw.actions"
	DatabaseURL         = "DATABASE_URL"
	DatabaseAlias       = "database.omw.internal"
	DatabaseHostEnv     = "OMW_DATABASE_HOST"
	EgressGatewayEnv    = "OMW_EGRESS_GATEWAY"
	EgressRoutesEnv     = "OMW_EGRESS_ROUTES"
	EgressProxyEnv      = "OMW_EGRESS_PROXY"
	ProxyListener       = 1080
	ProxyControlPort    = 19094
	EgressCheckPath     = PlatformPrefix + "/egress"
	EgressTargetHeader  = "X-Omw-Egress-Target"
	MaxEgressTargets    = 50
	DatabaseListener    = 5432
	FirstEgressSlot     = 21000
)

// Container sources and durable build phases are shared by the node and management API.
const (
	SourceGit        = "git"
	SourceLocal      = "local"
	SourceImage      = "image"
	BuildResolving   = "resolving"
	BuildRunning     = "building"
	BuildRegistering = "registering"
	BuildDeploying   = "deploying"
	BuildReady       = "ready"
	BuildReview      = "review"
	BuildLive        = "live"
	BuildUnchanged   = "unchanged"
	BuildFailed      = "failed"
)

// Private builder operations distinguish local preflight from snapshotting and execution.
const (
	NodeProgressStream = "application/x-ndjson"
	NodeValidate       = "validate"
	NodeCheck          = "check"
	NodePreview        = "preview"
	NodeBuildSource    = "build"
)
