package assets

import (
	"strconv"

	asset_dto "github.com/devin/oh-my-workbench-assets/api/internal/domain/dto/assets"
	asset_resp "github.com/devin/oh-my-workbench-assets/api/internal/domain/resp/assets"
	"github.com/devin/oh-my-workbench-assets/api/internal/repository"
)

func fromBase(v repository.AssetBase) asset_resp.BaseResponse {
	return asset_resp.BaseResponse{ID: v.ID, CreatedAt: v.CreatedAt, UpdatedAt: v.UpdatedAt}
}

func fromConnection(v repository.AssetConnection) asset_resp.ConnectionResponse {
	return asset_resp.ConnectionResponse{
		BaseResponse:    fromBase(v.AssetBase),
		Name:            v.Name,
		Endpoint:        v.Endpoint,
		PublicEndpoint:  v.PublicEndpoint,
		AddressingStyle: v.AddressingStyle,
		Region:          v.Region,
		Bucket:          v.Bucket,
		Prefix:          v.Prefix,
		Enabled:         v.Enabled,
		Locked:          v.Locked,
		LastCheckedAt:   v.LastCheckedAt,
		LastError:       v.LastError,
		Version:         v.Version,
		Status:          v.Status,
	}
}

func fromConnectionStats(v asset_dto.ConnectionStats) asset_resp.ConnectionStatsResponse {
	return asset_resp.ConnectionStatsResponse{ID: v.ID, Total: v.Total, Size: v.Size}
}

func fromContentAccess(v asset_dto.ContentAccess) asset_resp.ContentAccessResponse {
	return asset_resp.ContentAccessResponse{URL: v.URL, ExpiresAt: v.ExpiresAt, CacheKey: v.CacheKey}
}

func fromEntry(v repository.AssetEntry) asset_resp.EntryResponse {
	out := asset_resp.EntryResponse{
		BaseResponse:    fromBase(v.AssetBase),
		ConnectionID:    v.ConnectionID,
		ParentID:        nil,
		Kind:            v.Kind,
		Name:            v.Name,
		ContentType:     v.ContentType,
		Starred:         v.Starred,
		LastOpenedAt:    v.LastOpenedAt,
		TrashedAt:       v.TrashedAt,
		Version:         v.Version,
		Locked:          v.Locked,
		InheritedLocked: v.InheritedLocked,
		LegacyID:        v.LegacyID,
		Size:            v.Size,
		FileCount:       v.FileCount,
		Hidden:          v.Hidden,
		Origin:          "remote",
		Thumbnail:       nil,
	}
	if v.ParentID != nil {
		value := strconv.FormatInt(*v.ParentID, 10)
		out.ParentID = &value
	}
	if v.Thumbnail != nil {
		value := fromThumbnail(*v.Thumbnail)
		out.Thumbnail = &value
	}
	return out
}

func fromOperation(v repository.AssetOperation) asset_resp.OperationResponse {
	return asset_resp.OperationResponse{BaseResponse: fromBase(v.AssetBase), Kind: v.Kind, Status: v.Status, RequestKey: v.RequestKey, LastError: v.LastError}
}

func fromPart(v repository.AssetUploadPart) asset_resp.UploadPartResponse {
	return asset_resp.UploadPartResponse{BaseResponse: fromBase(v.AssetBase), PartNumber: v.PartNumber, SizeBytes: v.SizeBytes, SHA256: v.SHA256, Status: v.Status}
}

func fromPreview(v repository.AssetPreview) asset_resp.PreviewResponse {
	return asset_resp.PreviewResponse{BaseResponse: fromBase(v.AssetBase), RendererVersion: v.RendererVersion, Status: v.Status, SizeBytes: v.SizeBytes, LastError: v.LastError}
}

func fromQueryResult(v repository.AssetPage) asset_resp.EntryPageResponse {
	return asset_resp.EntryPageResponse{Entries: mapSlice(v.Entries, fromEntry), Total: v.Total, NextCursor: v.NextCursor, HasMore: v.HasMore}
}

func fromStatistics(v asset_dto.Statistics) asset_resp.StatisticsResponse {
	return asset_resp.StatisticsResponse{
		Total:     v.Total,
		Size:      v.Size,
		Images:    v.Images,
		Documents: v.Documents,
		Daily:     v.Daily,
		Storage:   mapSlice(v.Storage, fromConnectionStats),
	}
}

func fromThumbnail(v asset_dto.Thumbnail) asset_resp.ThumbnailResponse {
	return asset_resp.ThumbnailResponse{Status: v.Status, Version: v.Version}
}

func fromUpload(v repository.AssetUpload) asset_resp.UploadResponse {
	out := asset_resp.UploadResponse{
		BaseResponse:   fromBase(v.AssetBase),
		ConnectionID:   v.ConnectionID,
		ParentID:       v.ParentID,
		FileName:       v.FileName,
		ContentType:    v.ContentType,
		ExpectedSHA256: v.ExpectedSHA256,
		SizeBytes:      v.SizeBytes,
		PartSize:       v.PartSize,
		PartCount:      v.PartCount,
		RequestKey:     v.RequestKey,
		Status:         v.Status,
		ExpiresAt:      v.ExpiresAt,
		LastError:      v.LastError,
		Version:        v.Version,
		Parts:          mapSlice(v.Parts, fromPart),
		Entry:          nil,
	}
	if v.Entry != nil {
		value := fromEntry(*v.Entry)
		out.Entry = &value
	}
	return out
}

func fromView(v repository.AssetView) asset_resp.ViewResponse {
	return asset_resp.ViewResponse{
		BaseResponse: fromBase(v.AssetBase),
		Name:         v.Name,
		Icon:         v.Icon,
		BuiltinKey:   v.BuiltinKey,
		FilterQuery:  v.FilterQuery,
		Sort:         v.Sort,
		Version:      v.Version,
	}
}

func mapSlice[T, U any](values []T, convert func(T) U) []U {
	if values == nil {
		return nil
	}
	out := make([]U, len(values))
	for i, v := range values {
		out[i] = convert(v)
	}
	return out
}

func fromThumbnailPointer(v *asset_dto.Thumbnail) *asset_resp.ThumbnailResponse {
	if v == nil {
		return nil
	}
	out := fromThumbnail(*v)
	return &out
}
