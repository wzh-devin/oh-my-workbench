package repository

import (
	"context"

	asset_domain "github.com/devin/oh-my-workbench/api/internal/domain/assets"
)

// 锁只保存在被加锁的存储、目录或文件上；子树沿父链继承，加锁和解锁不改写子孙记录。

// AssetLockedByAncestor reports whether a folder above e is locked, using an in-memory directory map.
func AssetLockedByAncestor(e AssetEntry, entries map[int64]AssetEntry) bool {
	for depth := 0; e.ParentID != nil && depth <= 64; depth++ {
		parent, ok := entries[*e.ParentID]
		if !ok {
			return false
		}
		if parent.Locked {
			return true
		}
		e = parent
	}
	return false
}

// lockedFolders returns which of the given folders are locked themselves or by an ancestor.
// The walk starts from distinct parents, so one listed folder costs one short primary-key chain.
func (r *AssetEntryRepository) lockedFolders(userID int64, folders []int64) (map[int64]bool, error) {
	locked := map[int64]bool{}
	if len(folders) == 0 {
		return locked, nil
	}
	var origins []int64
	err := r.db.Raw(`WITH RECURSIVE chain AS (
    SELECT id AS origin,parent_id,locked,1 AS depth FROM omw_asset_entry WHERE user_id=? AND id IN ?
    UNION ALL SELECT c.origin,p.parent_id,p.locked,c.depth+1 FROM chain c JOIN omw_asset_entry p ON p.id=c.parent_id AND p.user_id=? WHERE NOT c.locked AND c.depth<=64
   ) SELECT DISTINCT origin FROM chain WHERE locked`, userID, folders, userID).Scan(&origins).Error
	for _, id := range origins {
		locked[id] = true
	}
	return locked, err
}

// lockedConnections returns the user's locked storage connections.
func (r *AssetEntryRepository) lockedConnections(userID int64) (map[int64]bool, error) {
	var ids []int64
	err := r.db.Model(&AssetConnection{}).Where("user_id=? AND locked", userID).Pluck("id", &ids).Error
	locked := map[int64]bool{}
	for _, id := range ids {
		locked[id] = true
	}
	return locked, err
}

// AttachLocks marks entries that inherit a lock and withholds their thumbnails.
// Call it after thumbnails are attached so a locked entry never exposes a derived image.
func (r *AssetEntryRepository) AttachLocks(ctx context.Context, userID int64, entries []AssetEntry) error {
	if len(entries) == 0 {
		return nil
	}
	tx := New(r.db.WithContext(ctx), nil).AssetEntry
	connections, err := tx.lockedConnections(userID)
	if err != nil {
		return err
	}
	parents := []int64{}
	seen := map[int64]bool{}
	for _, e := range entries {
		if e.ParentID != nil && !seen[*e.ParentID] {
			seen[*e.ParentID] = true
			parents = append(parents, *e.ParentID)
		}
	}
	folders, err := tx.lockedFolders(userID, parents)
	if err != nil {
		return err
	}
	for i := range entries {
		e := &entries[i]
		e.InheritedLocked = connections[e.ConnectionID] || (e.ParentID != nil && folders[*e.ParentID])
		if e.Locked || e.InheritedLocked {
			e.Thumbnail = nil
		}
	}
	return nil
}

// Locked reports whether an entry is locked itself, by a folder above it or by its storage.
func (r *AssetEntryRepository) Locked(ctx context.Context, userID int64, e AssetEntry, c AssetConnection) (bool, error) {
	if e.Locked || c.Locked {
		return true, nil
	}
	if e.ParentID == nil {
		return false, nil
	}
	folders, err := New(r.db.WithContext(ctx), nil).AssetEntry.lockedFolders(userID, []int64{*e.ParentID})
	return folders[*e.ParentID], err
}

// LockEntry switches a folder or file lock with version CAS; it keeps the modification time unchanged.
func (r *AssetEntryRepository) LockEntry(ctx context.Context, userID, id int64, version int, locked bool) (AssetEntry, error) {
	var saved AssetEntry
	err := r.Write(ctx, userID, func(tx *Store) error {
		e, err := tx.AssetEntry.entry(userID, id)
		if err != nil {
			return err
		}
		if e.Version != version {
			return asset_domain.ErrConflict
		}
		if e.TrashedAt != nil {
			return asset_domain.ErrNotFound
		}
		e.Locked = locked
		e.Version++
		if err := tx.db.Omit("updated_at").Save(&e).Error; err != nil {
			return err
		}
		saved = e
		return nil
	})
	if err != nil {
		return saved, err
	}
	entries := []AssetEntry{saved}
	err = r.AttachLocks(ctx, userID, entries)
	return entries[0], err
}

// LockConnection switches a storage lock with version CAS; every entry in the storage inherits it.
func (r *AssetConnectionRepository) LockConnection(ctx context.Context, userID, id int64, version int, locked bool) (AssetConnection, error) {
	var c AssetConnection
	err := r.AssetEntry.Write(ctx, userID, func(tx *Store) error {
		var err error
		c, err = tx.AssetConnection.FindConnection(userID, id)
		if err != nil {
			return err
		}
		if c.Version != version {
			return asset_domain.ErrConflict
		}
		c.Locked = locked
		c.Version++
		return tx.AssetConnection.SaveConnection(&c)
	})
	return AssetConnectionView(c), err
}
