package notes

import (
	"fmt"
	"io"
	"mime"
	"net/http"
	"strings"

	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/gin-gonic/gin"
)

// attachments issues same-origin references and forces potentially active content to download.
func (h *Router) attachments(r *gin.RouterGroup) {
	const limit = 25 << 20
	r.POST("/:id/attachments", func(c *gin.Context) {
		c.Set(OperationKey, "上传附件")
		user, id, session, ok := ids(c)
		if !ok {
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit+(512<<10))
		header, err := c.FormFile("file")
		if err != nil || header.Size > limit || header.Size == 0 || len(header.Filename) > 255 || strings.ContainsAny(header.Filename, "\r\n\x00") {
			fail(c, domain.ErrInvalid)
			return
		}
		f, err := header.Open()
		if err != nil {
			fail(c, err)
			return
		}
		defer f.Close()
		data, err := io.ReadAll(f)
		if err != nil {
			fail(c, err)
			return
		}
		fileID, err := h.service.UploadAttachment(c.Request.Context(), user, id, session, header.Filename, data)
		if err != nil {
			fail(c, err)
			return
		}
		kind := http.DetectContentType(data)
		result(c, gin.H{"url": fmt.Sprintf("/api/notes/%d/attachments/%d", id, fileID), "name": header.Filename, "size": len(data), "isImage": strings.HasPrefix(kind, "image/"), "contentType": kind}, nil)
	})
	r.GET("/:id/attachments/:file", func(c *gin.Context) {
		c.Set(OperationKey, "读取附件")
		user, id, _, ok := ids(c)
		if !ok {
			return
		}
		fileID, err := domain.ParseID(c.Param("file"))
		if err != nil {
			fail(c, err)
			return
		}
		name, data, err := h.service.OpenAttachment(c.Request.Context(), user, id, fileID, c.GetString(SessionKey))
		if err != nil {
			fail(c, err)
			return
		}
		kind := http.DetectContentType(data)
		disposition := "attachment"
		if strings.HasPrefix(kind, "image/") {
			disposition = "inline"
		} else {
			kind = "application/octet-stream"
		}
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Content-Security-Policy", "default-src 'none'; sandbox")
		c.Header("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": name}))
		c.Data(200, kind, data)
	})
}
