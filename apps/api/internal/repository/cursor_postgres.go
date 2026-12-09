package repository

import (
	"context"

	"github.com/devin/oh-my-workbench/api/internal/shared/cursor"
	"gorm.io/gorm"
)

// query 应包含业务筛选和确定的排序，不包含分页条件。
// after 根据解码后的位置追加键集条件。
func postgresCursorPage[T any, P cursor.Position](
	ctx context.Context,
	query *gorm.DB,
	options cursor.Options,
	after func(*gorm.DB, P) *gorm.DB,
	position func(T) P,
) ([]T, string, error) {
	return cursor.Query(
		ctx,
		options,
		func(
			queryCtx context.Context,
			count int,
			value *P,
		) ([]T, error) {
			db := query.WithContext(queryCtx)

			if value != nil {
				db = after(db, *value)
			}

			items := make([]T, 0)
			err := db.Limit(count).Find(&items).Error
			return items, err
		},
		position,
	)
}
