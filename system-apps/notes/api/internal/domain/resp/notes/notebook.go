package notes

type NotebookResponse struct {
	ID             string `json:"id"`
	Name           string `json:"name"`
	RequiresUnlock bool   `json:"requiresUnlock"`
	Version        int    `json:"version"`
}
