package assets

import (
	"io"
	"time"

	s3_dto "github.com/devin/oh-my-workbench-assets/api/internal/domain/dto/s3"
)

type Content struct {
	Reader            io.ReadSeekCloser
	Name, Type, ETag  string
	Size              int64
	ModifiedAt        time.Time
	ConnectionID      int64         `json:"-"`
	ConnectionVersion int           `json:"-"`
	PublicEndpoint    string        `json:"-"`
	Storage           s3_dto.Config `json:"-"`
	ObjectKey         string
	ObjectVersionID   string
}

type ContentAccess struct {
	URL       string     `json:"url"`
	ExpiresAt *time.Time `json:"expiresAt"`
	CacheKey  string     `json:"cacheKey"`
}
