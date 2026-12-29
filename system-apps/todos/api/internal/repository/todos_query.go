package repository

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench-todos/api/contracts/rules"
	todo_domain "github.com/devin/oh-my-workbench-todos/api/internal/domain/todos"
	"github.com/devin/oh-my-workbench/packages/rules/go"
)

const TodosTaskTextSQL = `lower(concat_ws(' ',t.title,t.note,COALESCE((SELECT string_agg(tag,' ') FROM jsonb_array_elements_text(t.tags) tag),''),COALESCE((SELECT string_agg(s.title,' ' ORDER BY s.position,s.id) FROM omw_todo_step s WHERE s.user_id=t.user_id AND s.todo_id=t.id),'')))`

var todoFilters = rules.MustSQLFilter(ruleconfig.Todos, map[string]string{
	"done": "t.done", "priority": "t.priority", "listId": "COALESCE(t.list_id::text,'list-inbox')",
	"dueDate": "t.due_date", "plannedFor": "t.planned_for", "tags": "t.tags", "text": TodosTaskTextSQL,
})

type TodoFilter struct {
	rules.SQLExpr
	ListIDs []int64
}

// CompileTodoFilter resolves relative dates and collects every referenced list for the ownership check.
func CompileTodoFilter(document json.RawMessage, today time.Time) (TodoFilter, error) {
	dates := map[string]any{
		"today":     today.Format(time.DateOnly),
		"yesterday": today.AddDate(0, 0, -1).Format(time.DateOnly),
		"tomorrow":  today.AddDate(0, 0, 1).Format(time.DateOnly),
	}
	seen := map[int64]bool{}
	var ids []int64
	expr, err := todoFilters.Compile(document, dates, func(c rules.SQLCondition) (rules.SQLExpr, error) {
		if c.Op == rules.IsNull {
			return c.Scalar()
		}
		switch c.Field {
		case "listId":
			if c.Value.Text() != "list-inbox" {
				id, e := todo_domain.ParseID(c.Value.Text())
				if e != nil {
					return rules.SQLExpr{}, e
				}
				if !seen[id] {
					seen[id] = true
					ids = append(ids, id)
				}
			}
		case "text":
			text := c.Value.Text()
			if !todo_domain.ValidText(text, 1, 200) {
				return rules.SQLExpr{}, todo_domain.ErrRule
			}
			return rules.SQLExpr{SQL: "strpos(" + c.Column + ",?)>0", Args: []any{strings.ToLower(text)}}, nil
		case "priority":
			n, e := c.Value.Int64()
			if e != nil || n < 1 || n > 4 {
				return rules.SQLExpr{}, todo_domain.ErrRule
			}
			return c.Compare(int(n))
		case "tags":
			return todoTags(c)
		case "plannedFor", "dueDate":
			if c.Value.Time().Year() < 1 {
				return rules.SQLExpr{}, todo_domain.ErrRule
			}
		}
		part, e := c.Scalar()
		if e != nil {
			return rules.SQLExpr{}, e
		}
		// A missing date differs from a concrete date, but cannot satisfy ordered comparisons.
		fallback := "FALSE"
		if c.Op == rules.NotEqual {
			fallback = "TRUE"
		}
		part.SQL = "COALESCE(" + part.SQL + "," + fallback + ")"
		return part, nil
	})
	if err != nil {
		return TodoFilter{}, todo_domain.ErrRule
	}
	return TodoFilter{SQLExpr: expr, ListIDs: ids}, nil
}

// todoTags binds each validated tag separately to the JSONB membership predicate.
func todoTags(c rules.SQLCondition) (rules.SQLExpr, error) {
	if c.Op == rules.IsEmpty {
		return rules.SQLExpr{SQL: "COALESCE(jsonb_array_length(" + c.Column + "),0)=0"}, nil
	}
	if c.Value.Len() == 0 {
		return rules.SQLExpr{}, todo_domain.ErrRule
	}
	var parts []string
	var args []any
	for i := 0; i < c.Value.Len(); i++ {
		tag := c.Value.At(i).Text()
		if !todo_domain.ValidText(tag, 1, 24) {
			return rules.SQLExpr{}, todo_domain.ErrRule
		}
		parts = append(parts, "COALESCE("+c.Column+" @> jsonb_build_array(?::text),FALSE)")
		args = append(args, tag)
	}
	join := " AND "
	if c.Op == rules.HasAny {
		join = " OR "
	}
	return rules.SQLExpr{SQL: strings.Join(parts, join), Args: args}, nil
}
