package notes

type SaveNotebookRequest struct {
	TargetRequest
	Name string `json:"name"`
}

// LockNotebookRequest switches a notebook's lock; removing it requires a verified notes context.
type LockNotebookRequest struct {
	TargetRequest
	RequiresUnlock bool `json:"requiresUnlock"`
}
