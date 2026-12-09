package agent

import (
	"net/http"
	"net/url"
	"regexp"
	"strconv"

	agent_req "github.com/devin/oh-my-workbench/api/internal/domain/req/agent"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	workspace_service "github.com/devin/oh-my-workbench/api/internal/service/workspace"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
	"github.com/gin-gonic/gin"
)

var serviceIDPattern = regexp.MustCompile(`^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$`)

// workspaceServices validates IDs, controls and cursor parameters at the authenticated API boundary.
func (h *WorkspaceRouter) workspaceServices(c *gin.Context) {
	id, ok := parseWorkspaceID(c, c.Param("id"))
	if !ok {
		return
	}
	serviceID, action := c.Param("serviceId"), c.Param("action")
	var page agent_req.WorkspaceServiceLogRequest
	if serviceID != "" && !serviceIDPattern.MatchString(serviceID) ||
		action != "" && action != workspace_service.ServicePause && action != workspace_service.ServiceResume &&
			action != workspace_service.ServiceRestart && action != workspace_service.ServiceKill ||
		c.ShouldBindQuery(&page) != nil {
		response.Fail(c, http.StatusBadRequest, "服务请求参数无效")
		return
	}
	query := url.Values{
		"cursor": {strconv.FormatInt(page.Cursor, 10)},
		"tail":   {strconv.FormatBool(page.Tail)},
	}
	if page.LogVersion != nil {
		query.Set("logVersion", strconv.Itoa(*page.LogVersion))
	}
	data, status, err := h.service.Services(c.Request.Context(), id, workspace_service.ServiceRequest{
		ID: serviceID, Action: action, SessionID: page.SessionID, Query: query.Encode(),
	})
	if status == 0 && err != nil {
		failWorkspace(c, err)
		return
	}
	switch status {
	case http.StatusOK:
		response.Success(c, data)
	case http.StatusNotFound:
		response.Fail(c, status, "服务已过期或不存在")
	case http.StatusConflict:
		response.Fail(c, status, "服务状态已变化或启动目录不可用，请刷新后重试")
	case http.StatusServiceUnavailable:
		response.Fail(c, status, "工作区未配置沙箱")
	case http.StatusNotImplemented:
		response.Fail(c, status, "沙箱不支持常驻服务，请更新沙箱镜像")
	case http.StatusGone, http.StatusRequestedRangeNotSatisfiable:
		response.Fail(c, status, "日志位置已失效，请重新载入日志")
	default:
		if err != nil {
			logging.Error(c.Request.Context(), "workspace.services_unavailable", err)
		}
		response.Fail(c, http.StatusBadGateway, "无法获取沙箱服务状态，请重试")
	}
}
