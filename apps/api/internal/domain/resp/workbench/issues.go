package workbench

import todo_resp "github.com/devin/oh-my-workbench/api/internal/domain/resp/todos"

type ConnectionIssueResponse struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Source string `json:"source"`
	Href   string `json:"href"`
	Kind   string `json:"kind"`
}

type PendingTaskResponse struct {
	todo_resp.TaskResponse
	ListName string `json:"listName"`
}

type IssuesResponse struct {
	Connections []ConnectionIssueResponse `json:"connections"`
	Pending     []PendingTaskResponse     `json:"pending"`
}
