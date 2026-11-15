package jsonconfig

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
)

var ErrInvalid = errors.New("JSON 配置无效")

func Parse(raw json.RawMessage) (map[string]json.RawMessage, error) {
	var value map[string]json.RawMessage
	if json.Unmarshal(raw, &value) != nil || value == nil {
		return nil, ErrInvalid
	}
	return value, nil
}

func Marshal(value map[string]json.RawMessage) (json.RawMessage, error) {
	if value == nil {
		return nil, ErrInvalid
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return nil, ErrInvalid
	}
	return raw, nil
}

func IsNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func String(value map[string]json.RawMessage, key string) string {
	var result string
	if json.Unmarshal(value[key], &result) != nil {
		return ""
	}
	return result
}

// Merge 保留未提交字段，对象递归合并、数组替换、null 删除键，不修改输入。
func Merge(current json.RawMessage, patch map[string]json.RawMessage) (json.RawMessage, error) {
	value, err := Parse(current)
	if err != nil {
		return nil, err
	}
	for key, raw := range patch {
		if IsNull(raw) {
			delete(value, key)
			continue
		}
		if child, err := Parse(raw); err == nil {
			base := value[key]
			if _, err := Parse(base); err != nil {
				base = json.RawMessage(`{}`)
			}
			merged, err := Merge(base, child)
			if err != nil {
				return nil, err
			}
			value[key] = merged
		} else {
			if !json.Valid(raw) {
				return nil, ErrInvalid
			}
			value[key] = bytes.Clone(raw)
		}
	}
	return Marshal(value)
}

// Select 仅在比较或计算摘要时规范化选定字段；不经 float64 转换。
func Select(raw json.RawMessage, keys ...string) (json.RawMessage, error) {
	value, err := Parse(raw)
	if err != nil {
		return nil, err
	}
	selected := make(map[string]json.RawMessage, len(keys))
	for _, key := range keys {
		if raw, ok := value[key]; ok && !IsNull(raw) {
			selected[key] = raw
		}
	}
	encoded, err := Marshal(selected)
	if err != nil {
		return nil, err
	}
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.UseNumber()
	var normalized any
	if decoder.Decode(&normalized) != nil || decoder.Decode(new(any)) != io.EOF {
		return nil, ErrInvalid
	}
	return json.Marshal(normalized)
}
