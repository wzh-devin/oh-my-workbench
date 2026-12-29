// Command actions exports the API's registered operations for the release manifest.
package main

import (
	"encoding/json"
	"log"
	"os"

	"github.com/devin/oh-my-workbench-assets/api/internal/domain/appaction"
	"github.com/devin/oh-my-workbench-assets/api/internal/service/assets"
)

type declaration struct {
	appaction.Action
	Requires []string `json:"requires"`
}

// main binds each registered operation to its own permission without opening the assets database.
func main() {
	actions := (&assets.Service{}).Actions()
	out := make([]declaration, len(actions))
	for i, action := range actions {
		out[i] = declaration{Action: action, Requires: []string{action.Mode}}
	}
	if err := json.NewEncoder(os.Stdout).Encode(out); err != nil {
		log.Fatal(err)
	}
}
