package cursor

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
)

var ErrInvalid = errors.New("游标无效")

// Position 描述一种可解析的游标位置。
type Position interface {
	Valid() bool
}

// Options 由服务端构造。
// Scope 包含列表类型、排序规则及筛选条件摘要。
type Options struct {
	Limit  int
	Cursor string
	Scope  string
}

type envelope[P any] struct {
	Version  int    `json:"version"`
	Scope    string `json:"scope"`
	Position *P     `json:"position"`
}

func Encode[P Position](scope string, position P) (string, error) {
	data, err := json.Marshal(envelope[P]{
		Version:  1,
		Scope:    scope,
		Position: &position,
	})
	if err != nil {
		return "", err
	}

	return base64.RawURLEncoding.EncodeToString(data), nil
}

func Decode[P Position](token string, scope string) (*P, error) {
	if token == "" {
		return nil, nil
	}

	data, err := base64.RawURLEncoding.DecodeString(token)
	if err != nil {
		return nil, ErrInvalid
	}

	var value envelope[P]
	if err := json.Unmarshal(data, &value); err != nil {
		return nil, ErrInvalid
	}

	if value.Version != 1 ||
		value.Scope != scope ||
		value.Position == nil ||
		!(*value.Position).Valid() {
		return nil, ErrInvalid
	}

	return value.Position, nil
}

// Query 用于按确定顺序读取的键集分页。
// Limit 已由请求 binding 校验。
// fetch 必须按指定顺序读取，且最多返回 count 条记录。
func Query[T any, P Position](
	ctx context.Context,
	options Options,
	fetch func(context.Context, int, *P) ([]T, error),
	position func(T) P,
) ([]T, string, error) {
	after, err := Decode[P](options.Cursor, options.Scope)
	if err != nil {
		return nil, "", err
	}

	items, err := fetch(ctx, options.Limit+1, after)
	if err != nil {
		return nil, "", err
	}

	if items == nil {
		items = make([]T, 0)
	}

	if len(items) <= options.Limit {
		return items, "", nil
	}

	items = items[:options.Limit]

	next, err := Encode(
		options.Scope,
		position(items[len(items)-1]),
	)
	if err != nil {
		return nil, "", err
	}

	return items, next, nil
}
