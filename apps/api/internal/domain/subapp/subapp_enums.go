// Package subapp holds the sub-app platform domain: enums, the release manifest and errors.
package subapp

// Variable stages. Build-time values reach the browser and can never be secret.
const (
	StageBuild   = "build"
	StageRuntime = "runtime"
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

// Release sources.
const (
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

// WebDeploymentHeader pins the Go static handler to the selected Envoy route and never grants access.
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
)
