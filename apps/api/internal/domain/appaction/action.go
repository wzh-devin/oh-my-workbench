// Package appaction 描述各业务模块可向工作台助手公开的操作。
package appaction

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"unicode/utf8"

	workbench_domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
)

type Effect string

const Destructive Effect = "destructive"

const (
	Read                 Effect = "read"
	Sensitive            Effect = "sensitive"
	Write                Effect = "write"
	Upload               Effect = "upload"
	ToolPrefix                  = "app_"
	InstalledPrefix             = "app."
	LoadMode                    = "app.load"
	SandboxInventoryMode        = "sandbox.inventory"
	AppInspectionMode           = "app.inspect"
	AppCreationMode             = "app.create"
	AppCreationTool             = "create_app"
	AppPublicationMode          = "app.publish"
	AppPublicationTool          = "publish_app"
	AppManagementMode           = "app.manage"
	AppManagementTool           = "manage_app"
	AwaitingUser                = "awaiting_user"
	PageSize                    = 10
)

type App struct {
	InstallationID int64                               `json:"-"`
	CatalogKey     string                              `json:"catalogKey,omitempty"`
	Lifetime       func() *workbench_domain.Activation `json:"-"`
	Instructions   string                              `json:"-"`
	ID             string                              `json:"id"`
	Name           string                              `json:"name"`
	Href           string                              `json:"href"`
	Summary        string                              `json:"summary"`
	Keywords       string                              `json:"keywords"`
	Actions        []Action                            `json:"actions"`
	// Preload lists read modes whose schemas are disclosed where the conversation first references the app,
	// so a plain question needs no load_app round trip.
	Preload []string `json:"-"`
}

// Skill is an installed skill chat offers to every run. It carries facts only: the frozen release, where its
// files are mounted in the sandbox, its SKILL.md body and the read action for its bundled files.
type Skill struct {
	ID, Name, Description, Instructions string
	Source, Version, Digest, Dir        string
	Files                               []string
	Read                                Action
}

// MCPServer is an available remote MCP server and the actions of its granted tools.
type MCPServer struct {
	ID, Name, Host, Source string
	Tools                  []Action
}

// Result.Data 仅发给本轮模型，Receipt 只放适合保存到历史的短回执。
type Result struct {
	Data    any
	Receipt any
}

type Query struct {
	Search string `json:"search,omitempty" help:"Search text; omit to list all."`
	Page   int    `json:"page,omitempty" help:"One-based page number. Default 1."`
}
type Target struct {
	ID string `json:"id" preview:"true"`
}

// Attachment reads one user-selected file from the same conversation, never a model-supplied path.
type Attachment struct {
	Name string
	Key  string
	Read func(context.Context) ([]byte, string, error)
}

// Versioned identifies an exact revision for a single or batch mutation.
type Versioned struct {
	ID      string `json:"id" preview:"true"`
	Version int    `json:"version" preview:"true"`
}

// Selection is scoped to one Run. No filters are evaluated again after approval.
type Selection struct {
	Items []Versioned
	Names []string
}

type Actor struct {
	Workbench  bool
	CallerID   int64
	Selections map[string]Selection
	SessionKey string
	Files      []Attachment
	UserID     int64
	RequestID  string
}

// Call 将已校验的参数和审批摘要绑定，避免审批通过后变更目标。
type Call struct {
	Execute func(context.Context, Actor) (Result, error)
	Preview map[string]any
}

// ActionBinding binds approval and audit to an installation and its immutable operation contract.
type ActionBinding struct {
	Capability                   string
	Mode                         string
	InstallationID, DeploymentID int64
	Contract                     string
}

type Action struct {
	// Prepare resolves a stateful operation against the current installation before requesting approval.
	Prepare     func(context.Context, string) (Call, error) `json:"-"`
	Binding     ActionBinding                               `json:"-"`
	AppMode     string                                      `json:"appMode"`
	Title       string                                      `json:"title"`
	ToolName    string                                      `json:"-"`
	Description string                                      `json:"-"`
	Schema      string                                      `json:"-"`
	Effect      Effect                                      `json:"-"`
	Bind        func(string) (Call, error)                  `json:"-"`
}

// Outcomes are persisted without arguments, credentials or application results.
const (
	OutcomeStarted   = "started"
	OutcomeSucceeded = "succeeded"
	OutcomeFailed    = "failed"
	OutcomeUnknown   = "unknown"
)

var ErrReplay = errors.New("Application request already dispatched. Do not retry.")
var ErrUnknown = errors.New("Application outcome unknown. Do not retry. Verify the result in the app.")
var ErrAttachment = errors.New("The attachment changed or is unavailable. Ask the user to attach it again.")
var ErrArguments = errors.New("Invalid application arguments. Check required fields, types and allowed values.")
var ErrLocked = errors.New("Content locked. Ask the user to open the app.")
var ErrConflict = errors.New("Version conflict. Query the record again before proceeding.")
var ErrNotFound = errors.New("Record not found. Query the app again.")

// schema builds the same closed type tree used for model discovery and binding.
func schema(t reflect.Type) map[string]any {
	if t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	switch t.Kind() {
	case reflect.String:
		return map[string]any{"type": "string"}
	case reflect.Int, reflect.Int64:
		return map[string]any{"type": "integer", "minimum": 1}
	case reflect.Bool:
		return map[string]any{"type": "boolean"}
	case reflect.Slice:
		return map[string]any{"type": "array", "items": schema(t.Elem())}
	case reflect.Struct:
		props := map[string]map[string]any{}
		required := []string{}
		for _, field := range reflect.VisibleFields(t) {
			if field.Anonymous {
				continue
			}
			name, opt, _ := strings.Cut(field.Tag.Get("json"), ",")
			if field.PkgPath != "" || name == "" || name == "-" || props[name] != nil {
				panic("invalid app action field: " + field.Name)
			}
			param := schema(field.Type)
			if hint := field.Tag.Get("help"); hint != "" {
				param["description"] = hint
			}
			if field.Tag.Get("min") == "0" {
				param["minimum"] = 0
			}
			if name == "page" {
				param["maximum"] = 100000
			}
			if values := field.Tag.Get("options"); values != "" {
				param["enum"] = strings.Split(values, ",")
			}
			if opt != "omitempty" {
				required = append(required, name)
			}
			props[name] = param
		}
		return map[string]any{"type": "object", "properties": props, "required": required, "additionalProperties": false}
	default:
		panic("invalid app parameter type: " + t.String())
	}
}

// valid enforces required and unknown fields even inside typed batches. The typed JSON decoder enforces scalar types.
func valid(value any, spec map[string]any) bool {
	if value == nil {
		return false
	}
	switch v := value.(type) {
	case map[string]any:
		props := spec["properties"].(map[string]map[string]any)
		for _, name := range spec["required"].([]string) {
			if v[name] == nil {
				return false
			}
		}
		for name, child := range v {
			if props[name] == nil || !valid(child, props[name]) {
				return false
			}
		}
	case []any:
		for _, child := range v {
			if !valid(child, spec["items"].(map[string]any)) {
				return false
			}
		}
	case string:
		if options, ok := spec["enum"].([]string); ok && !slices.Contains(options, v) {
			return false
		}
	case float64:
		maximum, limited := spec["maximum"].(int)
		return v >= float64(spec["minimum"].(int)) && (!limited || v <= float64(maximum))
	}
	return true
}

// Arguments derives a closed schema and its matching decoder from the same tool input.
func Arguments[T any]() (string, func(string) (T, map[string]any, error)) {
	spec := schema(reflect.TypeFor[T]())
	encoded, err := json.Marshal(spec)
	if err != nil {
		panic(err)
	}
	return string(encoded), func(raw string) (T, map[string]any, error) {
		var args T
		var input map[string]any
		if len(raw) > 32<<10 || json.Unmarshal([]byte(raw), &args) != nil || json.Unmarshal([]byte(raw), &input) != nil || input == nil || !valid(input, spec) {
			return args, nil, ErrArguments
		}
		return args, input, nil
	}
}

// Define binds the typed application handler to one immutable mode and a redacted approval preview.
func Define[T any](appMode, title, description string, effect Effect, run func(context.Context, Actor, T) (Result, error)) Action {
	if run == nil {
		panic("missing application handler: " + appMode)
	}
	encoded, decode := Arguments[T]()
	fields := reflect.VisibleFields(reflect.TypeFor[T]())
	return Action{
		AppMode: appMode, ToolName: ToolPrefix + strings.ReplaceAll(appMode, ".", "_"), Title: title, Description: description, Effect: effect, Schema: encoded,
		Bind: func(raw string) (Call, error) {
			args, input, err := decode(raw)
			if err != nil {
				return Call{}, err
			}
			call := Call{Execute: func(ctx context.Context, actor Actor) (Result, error) { return run(ctx, actor, args) }}
			if effect != Read {
				call.Preview = make(map[string]any)
				for _, field := range fields {
					name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
					if v, ok := input[name]; ok {
						switch field.Tag.Get("preview") {
						case "true":
							call.Preview[name] = v
						case "length":
							call.Preview[name+"Length"] = utf8.RuneCountInString(v.(string))
						case "count":
							call.Preview[name+"Count"] = len(v.([]any))
						}
					}
				}
			}
			return call, nil
		},
	}
}

// List binds a read-only collection to its existing service and persists only the count.
func List[T any](mode, title, description string, read func(context.Context, int64) ([]T, error)) Action {
	return Define(mode, title, description, Read, func(ctx context.Context, a Actor, _ struct{}) (Result, error) {
		records, err := read(ctx, a.UserID)
		return Result{Data: records, Receipt: map[string]int{"count": len(records)}}, err
	})
}

// Changed reports a completed mutation without recording application content.
func Changed(id string, err error) (Result, error) {
	if err != nil {
		return Result{}, err
	}
	record := map[string]string{"id": id}
	return Result{Data: record, Receipt: record}, nil
}

// Affected reports the submitted target count after an atomic operation succeeds.
func Affected(count int, err error) (Result, error) {
	if err != nil {
		return Result{}, err
	}
	record := map[string]int{"count": count}
	return Result{Data: record, Receipt: record}, nil
}

// Page 统一列表分页口径，模型读取当前页，历史只保留摘要；size 为查询时使用的每页条数。
func Page[T any](records []T, total int64, page, size int) Result {
	return Result{Data: map[string]any{"records": records, "total": total, "page": page, "hasMore": int64(page*size) < total}, Receipt: map[string]any{"page": page, "count": len(records), "total": total}}
}

// Excerpt 截断长正文并保留明确的省略标识。
func Excerpt(s string) string {
	for i := range s {
		if i >= 12000 {
			return s[:i] + "… [truncated]"
		}
	}
	return s
}

// View holds shared, serialized rule fields; each module validates its own filter language.
type View struct {
	ID      string `json:"id,omitempty" preview:"true" help:"Omit for create. Supply id and version for an update."`
	Version int    `json:"version,omitempty" preview:"true"`
	Name    string `json:"name" preview:"true"`
	Icon    string `json:"icon" preview:"true"`
	Sort    string `json:"sort" preview:"true"`
	Filter  string `json:"filterJson" preview:"true" help:"Serialized JSON rule, using the structure returned by the views tool."`
}

// ReadValue exposes a public service projection and keeps its data out of history.
func ReadValue[T any](mode, title, description string, read func(context.Context, int64) (T, error)) Action {
	return Define(mode, title, description, Read, func(ctx context.Context, a Actor, _ struct{}) (Result, error) {
		data, err := read(ctx, a.UserID)
		return Result{Data: data, Receipt: map[string]bool{"ok": err == nil}}, err
	})
}

// Open returns a trusted same-origin interaction for a browser-managed step.
func Open(href, label string) Result {
	return Result{Data: map[string]string{"status": AwaitingUser, "label": label}, Receipt: map[string]string{"kind": "app_link", "href": href, "label": label}}
}

// Browser registers a native flow whose credentials, device APIs or file handles stay in the browser.
func Browser(mode, title, description, href string) Action {
	return Define(mode, title, description, Read, func(_ context.Context, _ Actor, _ struct{}) (Result, error) {
		return Open(href, title), nil
	})
}

// DecodeAttachment reads an import payload directly from the selected file without copying its records through the model.
func DecodeAttachment(ctx context.Context, a Actor, number int, target any) error {
	if number < 1 || number > len(a.Files) {
		return ErrAttachment
	}
	data, _, err := a.Files[number-1].Read(ctx)
	if err != nil {
		return err
	}
	if json.Unmarshal(data, target) != nil {
		return ErrArguments
	}
	return nil
}
