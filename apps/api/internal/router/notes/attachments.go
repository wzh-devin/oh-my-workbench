package notes

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	note_domain "github.com/devin/oh-my-workbench/api/internal/domain/notes"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	note_service "github.com/devin/oh-my-workbench/api/internal/service/notes"
)

// attachments 注册笔记附件默认转存配置、上传与安全代理读取路由。
func (h *Router) attachments(r *gin.RouterGroup) {
	r.GET("/storage", func(c *gin.Context) {
		view, err := h.service.AttachmentStorage(c.Request.Context(), auth_router.CurrentUserID(c))
		result(c, view, err)
	})

	r.POST("/storage", func(c *gin.Context) {
		var input note_service.SaveAttachmentStorageInput
		if !bind(c, &input) {
			return
		}
		view, err := h.service.SaveAttachmentStorage(c.Request.Context(), auth_router.CurrentUserID(c), input)
		result(c, view, err)
	})

	r.POST("/attachments", func(c *gin.Context) {
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, note_service.MaxAttachmentBytes+(512<<10))
		header, err := c.FormFile("file")
		if err != nil {
			fail(c, note_domain.ErrInvalid)
			return
		}
		file, err := header.Open()
		if err != nil {
			fail(c, note_domain.ErrInvalid)
			return
		}
		defer file.Close()

		contentType := header.Header.Get("Content-Type")
		out, err := h.service.UploadAttachment(c.Request.Context(), auth_router.CurrentUserID(c), header.Filename, contentType, file, header.Size)
		result(c, out, err)
	})

	r.GET("/attachments/local/*key", func(c *gin.Context) {
		key := strings.TrimLeft(c.Param("key"), "/")
		stream, contentType, size, name, err := h.service.OpenLocalAttachment(c.Request.Context(), auth_router.CurrentUserID(c), key)
		if err != nil {
			fail(c, err)
			return
		}
		defer stream.Close()
		serveAttachmentStream(c, stream, contentType, size, name)
	})

	r.GET("/attachments/s3/:connectionId/*key", func(c *gin.Context) {
		connID, err := strconv.ParseInt(c.Param("connectionId"), 10, 64)
		if err != nil || connID <= 0 {
			fail(c, note_domain.ErrInvalid)
			return
		}
		key := strings.TrimLeft(c.Param("key"), "/")
		stream, contentType, size, name, err := h.service.OpenS3Attachment(c.Request.Context(), auth_router.CurrentUserID(c), connID, key)
		if err != nil {
			fail(c, err)
			return
		}
		defer stream.Close()
		serveAttachmentStream(c, stream, contentType, size, name)
	})
}

func serveAttachmentStream(c *gin.Context, stream io.Reader, contentType string, size int64, fileName string) {
	disposition := "attachment"
	lower := strings.ToLower(contentType)
	if strings.HasPrefix(lower, "image/") || lower == "application/pdf" {
		disposition = "inline"
	}
	c.Header("Cache-Control", "private, max-age=86400")
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", fmt.Sprintf("%s; filename*=UTF-8''%s", disposition, url.PathEscape(fileName)))
	if size >= 0 {
		c.Header("Content-Length", strconv.FormatInt(size, 10))
	}
	c.Status(http.StatusOK)
	_, _ = io.Copy(c.Writer, stream)
}
