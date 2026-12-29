package assets

const (
	MaxFileSize        int64 = 10 << 30
	MultipartThreshold int64 = 32 << 20
	PartSize           int64 = 8 << 20
)

const (
	UploadStatusUploading  = "uploading"
	UploadStatusCompleting = "completing"
	UploadStatusVerifying  = "verifying"
	UploadStatusCompleted  = "completed"
)
