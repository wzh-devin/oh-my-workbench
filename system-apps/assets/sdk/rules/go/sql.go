package rules

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
	"strings"

	"github.com/devin/oh-my-workbench/packages/rules/go/internal/codec"
	"github.com/devin/oh-my-workbench/packages/rules/go/internal/eval"
	"github.com/devin/oh-my-workbench/packages/rules/go/internal/value"
)

const (
	Equal        = "eq"
	NotEqual     = "ne"
	Less         = "lt"
	LessEqual    = "lte"
	Greater      = "gt"
	GreaterEqual = "gte"
	Contains     = "contains"
	IsNull       = "is_null"
	IsEmpty      = "is_empty"
	HasAll       = "has_all"
	HasAny       = "has_any"
)

var comparisons = map[string]string{Equal: "=", NotEqual: "<>", Less: "<", LessEqual: "<=", Greater: ">", GreaterEqual: ">="}

type filterField struct {
	// Editor metadata is interpreted only by the UI. It cannot provide a column or SQL fragment.
	Editor    json.RawMessage `json:"editor,omitempty"`
	Type      Type            `json:"type"`
	Operators []string        `json:"operators"`
}

type filterConfig struct {
	Fields  map[string]filterField `json:"fields"`
	Context map[string]Type        `json:"context"`
	Limits  Limits                 `json:"limits"`
}

// SQLFilter keeps public field declarations separate from trusted SQL expressions.
type SQLFilter struct {
	engine  *Engine
	fields  map[string]filterField
	columns map[string]string
}

type SQLExpr struct {
	SQL  string
	Args []any
}

// SQLCondition is a validated fact and a typed constant or resolved context value.
type SQLCondition struct {
	Field, Column, Op string
	Value             Value
}

// NewSQLFilter checks the application's static schema and bindings before serving queries.
func NewSQLFilter(config []byte, columns map[string]string) (*SQLFilter, error) {
	var cfg filterConfig
	if err := codec.Validate(config, 1<<20, 16, 4096, 4096); err != nil {
		return nil, err
	}
	if err := codec.Decode(config, &cfg, "$"); err != nil {
		return nil, err
	}
	if len(cfg.Fields) == 0 || len(cfg.Fields) != len(columns) {
		return nil, fmt.Errorf("filter fields and SQL bindings must match")
	}
	schema := Schema{Facts: map[string]Field{}, Context: map[string]Field{}}
	for name, t := range cfg.Context {
		schema.Context[name] = Field{Type: t, Required: true}
	}
	for name, field := range cfg.Fields {
		if strings.TrimSpace(columns[name]) == "" || len(field.Operators) == 0 {
			return nil, fmt.Errorf("missing SQL binding or operators for %q", name)
		}
		for index, op := range field.Operators {
			if slices.Contains(field.Operators[:index], op) {
				return nil, fmt.Errorf("duplicate operator %q for %q", op, name)
			}
			valid := false
			switch op {
			case Equal, NotEqual:
				valid = !field.Type.IsArray()
			case Greater, GreaterEqual, Less, LessEqual:
				valid = field.Type.Ordered()
			case Contains:
				valid = field.Type == String
			case IsNull:
				valid = true
			case IsEmpty:
				valid = field.Type == String || field.Type.IsArray()
			case HasAny, HasAll:
				valid = field.Type.IsArray()
			}
			if !valid {
				return nil, fmt.Errorf("unsupported SQL operator %q for %s (%s)", op, name, field.Type)
			}
		}
		schema.Facts[name] = Field{Type: field.Type, Nullable: slices.Contains(field.Operators, IsNull)}
	}
	engine, err := NewEngine(Config{Schema: schema, Limits: cfg.Limits})
	if err != nil {
		return nil, err
	}
	return &SQLFilter{engine: engine, fields: cfg.Fields, columns: maps.Clone(columns)}, nil
}

// MustSQLFilter rejects invalid embedded configuration at application initialization.
func MustSQLFilter(config []byte, columns map[string]string) *SQLFilter {
	filter, err := NewSQLFilter(config, columns)
	if err != nil {
		panic(err)
	}
	return filter
}

// Compare binds a scalar after any domain-specific conversion. The operator never comes from raw SQL.
func (c SQLCondition) Compare(v any) (SQLExpr, error) {
	op, ok := comparisons[c.Op]
	if !ok {
		return SQLExpr{}, fmt.Errorf("%s is not a comparison", c.Op)
	}
	return SQLExpr{SQL: c.Column + " " + op + " ?", Args: []any{v}}, nil
}

// Scalar handles ordinary column comparisons; specialized fields supply their own renderer.
func (c SQLCondition) Scalar() (SQLExpr, error) {
	if c.Op == IsNull {
		return SQLExpr{SQL: c.Column + " IS NULL"}, nil
	}
	switch c.Value.Type() {
	case Boolean:
		return c.Compare(c.Value.Bool())
	case String, Date:
		return c.Compare(c.Value.Text())
	case Timestamp:
		return c.Compare(c.Value.Time())
	case Number:
		n, err := c.Value.Int64()
		if err != nil {
			return SQLExpr{}, err
		}
		return c.Compare(n)
	default:
		return SQLExpr{}, fmt.Errorf("unsupported scalar for %q", c.Field)
	}
}

// Compile reuses the checked instruction stream. Renderers can capture request-local state, such as referenced list IDs.
func (f *SQLFilter) Compile(data []byte, context map[string]any, render func(SQLCondition) (SQLExpr, error)) (SQLExpr, error) {
	program, err := f.engine.Compile(data)
	if err != nil {
		return SQLExpr{}, err
	}
	if render == nil {
		render = SQLCondition.Scalar
	}
	instructions := program.program.Instructions
	var args []any
	var walk func(int) (string, error)
	// Every subtree is grouped, including a top-level OR combined with an ownership predicate.
	walk = func(index int) (string, error) {
		node := instructions[index]
		switch node.Kind {
		case "constant":
			if node.Constant {
				return "TRUE", nil
			}
			return "FALSE", nil
		case "not":
			sql, err := walk(index + 1)
			if err != nil {
				return "", err
			}
			return "NOT (" + sql + ")", nil
		case "all", "any":
			join := " AND "
			if node.Kind == "any" {
				join = " OR "
			}
			var parts []string
			for i := index + 1; i < node.End; i = instructions[i].End {
				sql, err := walk(i)
				if err != nil {
					return "", err
				}
				parts = append(parts, sql)
			}
			return "(" + strings.Join(parts, join) + ")", nil
		case "condition":
			c, err := f.condition(node, context)
			if err != nil {
				return "", err
			}
			expr, err := render(c)
			if err != nil {
				return "", err
			}
			if expr.SQL == "" {
				return "", fmt.Errorf("empty SQL expression for %q", c.Field)
			}
			args = append(args, expr.Args...)
			return "(" + expr.SQL + ")", nil
		default:
			return "", fmt.Errorf("unsupported instruction %q", node.Kind)
		}
	}
	sql, err := walk(0)
	if err != nil {
		return SQLExpr{}, err
	}
	return SQLExpr{SQL: sql, Args: args}, nil
}

// condition narrows the general engine to fact-on-left filters. Never interpret another fact as a bound value.
func (f *SQLFilter) condition(node eval.Instruction, context map[string]any) (SQLCondition, error) {
	fields := f.engine.compiler.Layout.Fields
	left := node.Args[0]
	if left.IsLiteral || fields[left.Slot].Source != "facts" {
		return SQLCondition{}, fmt.Errorf("%s: expected fact", node.Path)
	}
	name := fields[left.Slot].Path
	if !slices.Contains(f.fields[name].Operators, node.Op) {
		return SQLCondition{}, fmt.Errorf("%s: operator %q disabled for %q", node.Path, node.Op, name)
	}
	c := SQLCondition{Field: name, Column: f.columns[name], Op: node.Op}
	if len(node.Args) == 1 {
		return c, nil
	}
	right := node.Args[1]
	if right.IsLiteral {
		if right.ValueType == Null {
			return SQLCondition{}, fmt.Errorf("%s: use is_null for null checks", node.Path)
		}
		c.Value = right.Literal
	} else {
		source := fields[right.Slot]
		raw, ok := context[source.Path]
		if source.Source != "context" || !ok || raw == nil {
			return SQLCondition{}, fmt.Errorf("%s: expected a literal or bound context", node.Path)
		}
		v, err := value.Normalize(raw, right.ValueType, f.engine.limits, right.Path)
		if err != nil {
			return SQLCondition{}, err
		}
		c.Value = v
	}
	return c, nil
}
