package agent

import (
	"net/http"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
)

// registerSandboxes shares the workspace session boundary. Neither the Docker socket nor lease tokens reach the browser.
func (h *WorkspaceRouter) registerSandboxes(group *gin.RouterGroup) {
	group.Use(func(c *gin.Context) { c.Set("logging.sensitive_body", true) })
	group.GET("", func(c *gin.Context) {
		result, err := h.service.SandboxCatalog(c.Request.Context())
		if err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, result)
	})
	group.GET("/running", func(c *gin.Context) {
		result, err := h.service.RunningSandboxes(c.Request.Context())
		if err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, result)
	})
	group.POST("/profiles", func(c *gin.Context) {
		var req struct {
			ID          int64                 `json:"id,string,omitempty" binding:"omitempty,gt=0"`
			Version     int                   `json:"version" binding:"min=0"`
			Name        string                `json:"name" binding:"required,max=64"`
			Environment *protocol.Environment `json:"environment" binding:"required"`
		}
		if !readWorkspaceJSON(c, &req, 64<<10) {
			return
		}
		if err := h.service.SaveProfile(c.Request.Context(), req.ID, req.Version, req.Name, *req.Environment); err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, gin.H{"ok": true})
	})
	group.Match([]string{http.MethodPatch, http.MethodDelete}, "/profiles", func(c *gin.Context) {
		var req struct {
			ID      int64 `json:"id,string" binding:"required,gt=0"`
			Version int   `json:"version" binding:"required,gt=0"`
			Enabled *bool `json:"enabled"`
		}
		if !readWorkspaceJSON(c, &req, 1024) {
			return
		}
		if (c.Request.Method == http.MethodDelete) != (req.Enabled == nil) {
			response.Fail(c, 400, "请选择有效的环境操作")
			return
		}
		if err := h.service.ManageProfile(c.Request.Context(), req.ID, req.Version, req.Enabled); err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, gin.H{"ok": true})
	})
	group.Match([]string{http.MethodPost, http.MethodPatch, http.MethodDelete}, "/images", func(c *gin.Context) {
		var req protocol.ImageGrant
		if !readWorkspaceJSON(c, &req, 2048) {
			return
		}
		op := protocol.RegisterImage
		switch c.Request.Method {
		case http.MethodPatch:
			op = protocol.DescribeImage
		case http.MethodDelete:
			op = protocol.RemoveImage
		}
		if err := h.service.ChangeImage(c.Request.Context(), op, req); err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, gin.H{"ok": true})
	})
	group.POST("/images/packages", func(c *gin.Context) {
		var req struct {
			Name string `json:"name" binding:"required,max=255"`
		}
		if !readWorkspaceJSON(c, &req, 1024) {
			return
		}
		inventory, err := h.service.ImagePackages(c.Request.Context(), req.Name)
		if err != nil {
			response.Fail(c, http.StatusBadRequest, "无法读取镜像内置环境，请确认节点上仍有该镜像")
			return
		}
		response.Success(c, inventory)
	})
	group.POST("/probe", func(c *gin.Context) {
		var req protocol.Environment
		if !readWorkspaceJSON(c, &req, 64<<10) {
			return
		}
		output, err := h.service.ProbeSandbox(c.Request.Context(), req)
		if err != nil {
			response.Fail(c, http.StatusBadRequest, "试运行失败，请检查本地镜像、Shell、tar 和资源配置")
			return
		}
		response.Success(c, gin.H{"output": output})
	})
	group.POST("/workspaces/:id/packages", func(c *gin.Context) {
		id, ok := parseWorkspaceID(c, c.Param("id"))
		var req protocol.PackageRequest
		if !ok || !readWorkspaceJSON(c, &req, 4096) {
			return
		}
		if !req.Valid(false) {
			response.Fail(c, http.StatusBadRequest, "请检查包名、版本、安装范围和项目相对路径")
			return
		}
		inventory, err := h.service.Packages(c.Request.Context(), id, req)
		if err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, inventory)
	})
	group.POST("/workspaces/:id/start", func(c *gin.Context) {
		id, ok := parseWorkspaceID(c, c.Param("id"))
		if !ok {
			return
		}
		if err := h.service.StartSandbox(c.Request.Context(), id); err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, gin.H{"ok": true})
	})
	group.POST("/workspaces/:id/stop", func(c *gin.Context) {
		id, ok := parseWorkspaceID(c, c.Param("id"))
		var req struct {
			Container string `json:"container" binding:"required,len=64,hexadecimal"`
		}
		if !ok || !readWorkspaceJSON(c, &req, 1024) {
			return
		}
		if err := h.service.StopSandbox(c.Request.Context(), id, req.Container); err != nil {
			failWorkspace(c, err)
			return
		}
		response.Success(c, gin.H{"ok": true})
	})
}
