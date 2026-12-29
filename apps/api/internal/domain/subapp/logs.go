package subapp

import "time"

// LogLine preserves stream identity and Docker's timestamp, independent of application formatting.
type LogLine struct {
	CreatedAt time.Time `json:"createdAt"`
	Stream    string    `json:"stream"`
	Message   string    `json:"message"`
}

// LogTail distinguishes an empty stream from a container created without logging.
type LogTail struct {
	ExitCode  *int      `json:"exitCode,omitempty"`
	OOMKilled bool      `json:"oomKilled,omitempty"`
	Disabled  bool      `json:"disabled"`
	Lines     []LogLine `json:"lines"`
}
