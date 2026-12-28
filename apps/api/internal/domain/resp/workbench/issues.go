package workbench

type ConnectionIssueResponse struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Source string `json:"source"`
	Href   string `json:"href"`
	Kind   string `json:"kind"`
}

type PendingTaskResponse struct {
	ID       string  `json:"id"`
	Version  int     `json:"version"`
	Title    string  `json:"title"`
	ListID   *string `json:"listId"`
	DueDate  *string `json:"dueDate"`
	ListName string  `json:"listName"`
}

type IssuesResponse struct {
	Connections []ConnectionIssueResponse `json:"connections"`
}
