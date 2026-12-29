package repository

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/devin/oh-my-workbench-notes/api/contracts/rules"
	note_domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench/packages/rules/go"
)

var noteFilters = rules.MustSQLFilter(ruleconfig.Notes, map[string]string{
	"title": "n.title", "tag": "n.tags", "notebookId": "COALESCE(n.notebook_id::text,'unfiled')",
	"favorite": "n.favorite", "requiresUnlock": notesLockedSQL,
})

// NotesRuleSQL applies saved and temporary filters to the same metadata columns.
func NotesRuleSQL(raw json.RawMessage) (string, []any, error) {
	if len(raw) == 0 || bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return "TRUE", nil, nil
	}
	expr, err := noteFilters.Compile(raw, nil, noteCondition)
	if err != nil {
		return "", nil, note_domain.ErrInvalid
	}
	return expr.SQL, expr.Args, nil
}

// noteCondition uses exact tag membership and case-insensitive title search.
func noteCondition(c rules.SQLCondition) (rules.SQLExpr, error) {
	if c.Field == "tag" {
		if c.Value.Text() == "" {
			return rules.SQLExpr{}, note_domain.ErrInvalid
		}
		sql := c.Column + " @> jsonb_build_array(?::text)"
		if c.Op == rules.NotEqual {
			sql = "NOT (" + sql + ")"
		}
		return rules.SQLExpr{SQL: sql, Args: []any{c.Value.Text()}}, nil
	}
	if c.Op == rules.Contains {
		return rules.SQLExpr{SQL: "strpos(lower(" + c.Column + "),?)>0", Args: []any{strings.ToLower(c.Value.Text())}}, nil
	}
	return c.Scalar()
}
