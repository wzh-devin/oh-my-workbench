// Command actions exports the runtime operations and their workbench permissions.
package main

import (
	"encoding/json"
	"log"
	"os"

	"github.com/devin/oh-my-workbench-todos/api/internal/domain/appaction"
	"github.com/devin/oh-my-workbench-todos/api/internal/repository"
	"github.com/devin/oh-my-workbench-todos/api/internal/service/todos"
)

type declaration struct {
	appaction.Action
	Requires   []string `json:"requires"`
	Capability string   `json:"capability,omitempty"`
}

// main exports one permission per operation without connecting to the application database.
func main() {
	// Dashboard capabilities are stable even when a provider uses different local operation names.
	capabilities := map[string]string{
		"todo.summary":  "tasks.summary",
		"todo.activity": "tasks.activity",
		"todo.create":   "tasks.create",
		"todo.set_done": "tasks.complete",
	}
	actions := todos.NewService(&repository.Store{}).Actions()
	out := make([]declaration, len(actions))
	for i, action := range actions {
		out[i] = declaration{Action: action, Requires: []string{action.Mode}, Capability: capabilities[action.Mode]}
	}
	if err := json.NewEncoder(os.Stdout).Encode(out); err != nil {
		log.Fatal(err)
	}
}
