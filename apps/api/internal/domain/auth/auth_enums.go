package auth

const (
	ProviderGoogle = "google"
	ProviderGitHub = "github"
)

// SSO outcomes are the only authorization details returned in UI redirects.
const (
	SSOBind      = "bind"
	SSOUnbind    = "unbind"
	SSOBound     = "bound"
	SSOSignedIn  = "signed_in"
	SSOExpired   = "expired"
	SSOCancelled = "cancelled"
	SSOUnlinked  = "unlinked"
	SSOConflict  = "conflict"
	SSOFailed    = "failed"
)

// Passkey ceremony kinds separate registration and authentication challenge state.
const (
	PasskeyRegister = "register"
	PasskeyLogin    = "login"
)
