// Package subapp holds the sub-app platform domain: enums, the release manifest and errors.
package subapp

// Runtimes a release may declare. Deno releases run in containers and need the container runtime configured.
const (
	RuntimeStatic = "static"
	RuntimeDeno   = "deno"
)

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

// Storage kinds for runtimes that keep data.
const (
	StorageNone     = "none"
	StorageSQLite   = "managed_sqlite"
	StoragePostgres = "postgres"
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
	SourceUpload = "upload"
)

// Component packages use explicit roles instead of the legacy runtime.
const (
	SchemaV2           = 2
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

// RecoveryRetained records that an interrupted legacy pipeline never moved the route.
const RecoveryRetained = "route_retained"

// RecoveryDataRetained records that the candidate never touched the active managed directory.
const RecoveryDataRetained = "data_retained"

// Browser identity is a short-lived assertion for one installed application and deployment.
const (
	AppCookie       = "omw_app"
	SecureAppCookie = "__Host-omw_app"
	IdentitySetting = "subapp.identity.ed25519"
	IdentityHeader  = "X-Omw-Identity"
	IdentityIssuer  = "omw-gateway"
	BrowserVia      = "browser"
	JWKSPath        = PlatformPrefix + "/jwks"
)

// WebDeploymentHeader pins the Go static handler to the selected Envoy route and never grants access.
const WebDeploymentHeader = "X-Omw-Web-Deployment"

// Deployment credentials are private to the internal application network.
const (
	DeploymentTokenEnv = "OMW_APP_TOKEN"
	DeploymentIssuer   = "omw-deployment"
	DeploymentAudience = "omw-internal"
)
