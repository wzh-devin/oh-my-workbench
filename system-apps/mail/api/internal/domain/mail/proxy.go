package mail

const (
	ProxyDirect = "direct"
	ProxyShared = "shared"
	ProxyCustom = "custom"
)

type ProxyEndpoint struct {
	Address  string `json:"address"`
	Username string `json:"username"`
	Password string `json:"password,omitempty"`
}

type ProxyRoute struct {
	Mode string `json:"mode"`
	ProxyEndpoint
}

type ProxySettings struct {
	Version int                   `json:"version"`
	Shared  ProxyEndpoint         `json:"shared"`
	Routes  map[string]ProxyRoute `json:"routes"`
}

// Endpoint selects the effective connection, keeping shared credentials in a single place.
func (p ProxySettings) Endpoint(service string) (ProxyEndpoint, error) {
	route := p.Routes[service]
	switch route.Mode {
	case ProxyDirect:
		return ProxyEndpoint{}, nil
	case ProxyShared:
		return p.Shared, nil
	case ProxyCustom:
		return route.ProxyEndpoint, nil
	default:
		return ProxyEndpoint{}, ErrInvalid
	}
}
