package migrations

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"slices"

	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

//go:embed *.sql
var files embed.FS

// legacyVersions are the original business migrations, including the shared notebook/asset lock change.
// Exclusion never inserts synthetic Goose history or drops an existing business table.
var legacyVersions = []int64{
	20261029180000, 20261029233000,
	20261030120000, 20261030140000, 20261030143000,
	20261030160000, 20261031010000, 20261101000000, 20261102130000,
	20261103170000, 20261103193000, 20261211120000,
}

// Up applies the original history, or just the platform migrations when explicitly selected.
func Up(ctx context.Context, db *sql.DB, options ...goose.ProviderOption) error {
	locker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		return fmt.Errorf("创建数据库迁移锁失败: %w", err)
	}
	fullHistory := len(options) == 0
	options = append(options, goose.WithSessionLocker(locker))
	provider, err := goose.NewProvider(goose.DialectPostgres, db, files, options...)
	if err != nil {
		return fmt.Errorf("初始化数据库迁移失败: %w", err)
	}
	// A fresh platform-only database intentionally skips older business versions. Only the
	// listed migrations may be backfilled when the original applications are re-enabled.
	current, err := provider.GetDBVersion(ctx)
	if err != nil {
		return fmt.Errorf("读取数据库版本失败: %w", err)
	}
	if current >= 20261216110000 && fullHistory {
		status, err := provider.Status(ctx)
		if err != nil {
			return fmt.Errorf("读取迁移历史失败: %w", err)
		}
		backfill := false
		for _, migration := range status {
			if migration.State != goose.StatePending || migration.Source.Version >= current {
				continue
			}
			if !slices.Contains(legacyVersions, migration.Source.Version) {
				return fmt.Errorf("平台迁移历史缺失: %d", migration.Source.Version)
			}
			backfill = true
		}
		if backfill {
			provider, err = goose.NewProvider(goose.DialectPostgres, db, files, goose.WithSessionLocker(locker), goose.WithAllowOutofOrder(true))
			if err != nil {
				return fmt.Errorf("初始化业务迁移失败: %w", err)
			}
		}
	}
	if _, err := provider.Up(ctx); err != nil {
		return fmt.Errorf("执行数据库迁移失败: %w", err)
	}
	return nil
}

// PlatformOnly skips the in-process business schema while keeping the platform in the same Goose ledger.
var PlatformOnly = goose.WithExcludeVersions(legacyVersions)
