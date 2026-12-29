package repository

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/devin/oh-my-workbench-assets/api/contracts/rules"
	asset_domain "github.com/devin/oh-my-workbench-assets/api/internal/domain/assets"
	"github.com/devin/oh-my-workbench/packages/rules/go"
)

const assetsKindSQL = `CASE WHEN e.kind='folder' THEN '文件夹' WHEN e.content_type LIKE 'image/%' THEN '图片' WHEN e.content_type LIKE 'video/%' THEN '视频' WHEN e.content_type LIKE 'audio/%' THEN '音频' WHEN e.name ~* '\.(csv|xls|xlsx|tsv)$' THEN '表格' WHEN e.name ~* '\.(md|txt|pdf|doc|docx|ppt|pptx|json)$' THEN '文档' WHEN e.name ~* '\.(zip|rar|7z|tar|gz)$' THEN '压缩包' ELSE '其他' END`

var assetFilters = rules.MustSQLFilter(ruleconfig.Assets, map[string]string{
	"name":         "e.name",
	"kind":         assetsKindSQL,
	"connectionId": "CAST(e.connection_id AS text)",
	"parentId":     "e.parent_id",
	"size":         "COALESCE(b.size_bytes,0)",
	"starred":      "e.starred",
	"createdAt":    "(e.created_at AT TIME ZONE 'Asia/Shanghai')::date",
	"updatedAt":    "(e.updated_at AT TIME ZONE 'Asia/Shanghai')::date",
	"lastOpenedAt": "(e.last_opened_at AT TIME ZONE 'Asia/Shanghai')::date",
})

type AssetFilter struct {
	rules.SQLExpr
	connections, folders map[int64]bool
}

// CompileAssetFilter collects references while compiling, including those in negated branches.
func CompileAssetFilter(document json.RawMessage) (AssetFilter, error) {
	filter := AssetFilter{connections: map[int64]bool{}, folders: map[int64]bool{}}
	expr, err := assetFilters.Compile(document, nil, filter.condition)
	if err != nil {
		return AssetFilter{}, asset_domain.ErrRule
	}
	filter.SQLExpr = expr
	return filter, nil
}

// condition binds storage identifiers, file sizes and literal name fragments.
func (f *AssetFilter) condition(c rules.SQLCondition) (rules.SQLExpr, error) {
	if c.Op == rules.IsNull {
		return c.Scalar()
	}
	var expr rules.SQLExpr
	var err error
	switch c.Field {
	case "size":
		n, e := c.Value.Int64()
		if e != nil || n < 0 || n > asset_domain.MaxFileSize {
			return rules.SQLExpr{}, asset_domain.ErrRule
		}
		expr, err = c.Compare(n)
	case "starred":
		expr, err = c.Scalar()
	default:
		text := c.Value.Text()
		if !asset_domain.ValidText(text, 200) {
			return rules.SQLExpr{}, asset_domain.ErrRule
		}
		if c.Field == "connectionId" {
			id, e := asset_domain.ParseID(text)
			if e != nil {
				return rules.SQLExpr{}, e
			}
			f.connections[id] = true
		}
		if c.Field == "parentId" {
			if text == "root" {
				if c.Op == rules.NotEqual {
					return rules.SQLExpr{SQL: c.Column + " IS NOT NULL"}, nil
				}
				return rules.SQLExpr{SQL: c.Column + " IS NULL"}, nil
			}
			id, e := asset_domain.ParseID(text)
			if e != nil {
				return rules.SQLExpr{}, e
			}
			f.folders[id] = true
			// An inequality must also include entries with no parent.
			if c.Op == rules.NotEqual {
				return rules.SQLExpr{SQL: c.Column + " IS DISTINCT FROM ?", Args: []any{id}}, nil
			}
			expr, err = c.Compare(id)
		} else if c.Op == rules.Contains {
			expr = rules.SQLExpr{SQL: c.Column + " ILIKE ? ESCAPE '\\'", Args: []any{"%" + assetsEscapeLike(text) + "%"}}
		} else {
			expr, err = c.Scalar()
		}
	}
	if err != nil {
		return rules.SQLExpr{}, err
	}
	expr.SQL = fmt.Sprintf("COALESCE(%s,FALSE)", expr.SQL)
	return expr, nil
}

func assetsEscapeLike(value string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(value)
}
