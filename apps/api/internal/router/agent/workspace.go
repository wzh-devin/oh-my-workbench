package agent

import (
	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/gin-gonic/gin"
)

func (h *Router) saveWorkspace(c *gin.Context) {
	var input agent_req.SaveWorkspaceRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.SaveWorkspace(c.Request.Context(), input)
	finish(c, value, err)
}

// listWorkspaceCatalog 仅在用户主动刷新时跳过公共目录缓存。
func (h *Router) listWorkspaceCatalog(c *gin.Context) {
	var input agent_req.WorkspaceProviderRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.ListWorkspaceCatalog(c.Request.Context(), input, c.Query("refresh") == "true")
	finish(c, value, err)
}
func (h *Router) testWorkspaceModel(c *gin.Context) {
	var input agent_req.TestWorkspaceModelRequest
	if !read(c, &input) {
		return
	}
	value, err := h.service.TestWorkspaceModel(c.Request.Context(), input)
	finish(c, value, err)
}
