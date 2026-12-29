// Package ruleconfig embeds the same filter declarations used by the view editor.
package ruleconfig

import _ "embed"

//go:embed todos.json
var Todos []byte
