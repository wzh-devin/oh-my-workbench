package repository

import "gorm.io/gorm"

type Store struct {
	db              *gorm.DB
	AssetAccess     AssetAccessRepository
	AssetBlob       AssetBlobRepository
	AssetConnection AssetConnectionRepository
	AssetEntry      AssetEntryRepository
	AssetOperation  AssetOperationRepository
	AssetPreview    AssetPreviewRepository
	AssetUpload     AssetUploadRepository
	AssetUploadPart AssetUploadPartRepository
	AssetView       AssetViewRepository
}

// New binds application repositories to a database or transaction.
func New(db *gorm.DB) *Store {
	s := &Store{db: db}

	s.AssetBlob = AssetBlobRepository{s}
	s.AssetConnection = AssetConnectionRepository{s}
	s.AssetEntry = AssetEntryRepository{s}
	s.AssetOperation = AssetOperationRepository{s}
	s.AssetPreview = AssetPreviewRepository{s}
	s.AssetUpload = AssetUploadRepository{s}
	s.AssetUploadPart = AssetUploadPartRepository{s}
	s.AssetView = AssetViewRepository{s}
	return s
}
