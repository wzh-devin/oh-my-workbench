package agent

import "encoding/json"

type ProviderSnapshot struct {
	ProviderID     string
	ConfigRevision int32
	Protocol       string
	Config         json.RawMessage
	Credentials    json.RawMessage `json:"-"`
}

type ModelSnapshot struct {
	Provider       ProviderSnapshot
	ModelConfigID  string
	ModelID        string
	ConfigRevision int32
	Config         json.RawMessage
	Checks         []string
	ToolCalling    *bool // 聊天时显式配置优先，nil 保留旧模型的行为。
}

type CatalogModel struct {
	ModelID string
	Name    string
	Config  json.RawMessage
}

type TestCheck struct {
	Name      string
	Status    string
	TestedAt  string
	ErrorCode string
	Message   string
}

type TestResult struct {
	AdapterRevision string
	Checks          []TestCheck
}
