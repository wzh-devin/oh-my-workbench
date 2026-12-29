package workbench

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/devin/oh-my-workbench/api/internal/domain/appaction"
	"github.com/gin-gonic/gin"

	workbench_req "github.com/devin/oh-my-workbench/api/internal/domain/req/workbench"
	workbench_domain "github.com/devin/oh-my-workbench/api/internal/domain/workbench"
	"github.com/devin/oh-my-workbench/api/internal/platform/logging"
	auth_router "github.com/devin/oh-my-workbench/api/internal/router/auth"
	workbench_service "github.com/devin/oh-my-workbench/api/internal/service/workbench"
	"github.com/devin/oh-my-workbench/api/internal/shared/response"
)

type Router struct{ service *workbench_service.Service }

func NewRouter(service *workbench_service.Service) *Router { return &Router{service} }

func finish(c *gin.Context, v any, e error) {
	if e == nil {
		response.Success(c, v)
		return
	}
	if errors.Is(e, workbench_domain.ErrInvalid) {
		response.Fail(c, 400, e.Error())
		return
	}
	logging.Error(c.Request.Context(), "workbench.failed", e)
	response.Fail(c, 503, "工作台数据暂不可用，请重试")
}

// RegisterRoutes attaches dashboard queries and explicit user commands to the authenticated group.
func (h *Router) RegisterRoutes(r *gin.RouterGroup) {
	r.GET("/statistics", h.statistics)
	r.POST("/tasks", h.taskCommand)
	r.GET("/issues", h.issues)
	r.GET("/records/page", h.records)
	r.POST("/notifications/page", h.notifications)
	r.POST("/notifications/readAll", h.readAll)
}

func (h *Router) statistics(c *gin.Context) {
	v, e := h.service.Statistics(c.Request.Context(), auth_router.CurrentUserID(c))
	finish(c, v, e)
}

func (h *Router) issues(c *gin.Context) {
	v, e := h.service.Issues(c.Request.Context(), auth_router.CurrentUserID(c))
	finish(c, v, e)
}

func (h *Router) records(c *gin.Context) {
	p, ep := strconv.Atoi(c.DefaultQuery("pageNum", "1"))
	n, en := strconv.Atoi(c.DefaultQuery("pageSize", "10"))
	if ep != nil || en != nil {
		finish(c, nil, workbench_domain.ErrInvalid)
		return
	}
	v, e := h.service.Records(c.Request.Context(), auth_router.CurrentUserID(c), workbench_req.RecordPageRequest{PageNum: p, PageSize: n, Kind: c.DefaultQuery("kind", "all"), Search: c.Query("search"), Sort: c.DefaultQuery("sort", "timestamp:desc")})
	finish(c, v, e)
}

func (h *Router) notifications(c *gin.Context) {
	var input workbench_req.RecordPageRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 2<<20)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		finish(c, nil, workbench_domain.ErrInvalid)
		return
	}
	v, e := h.service.Notifications(c.Request.Context(), auth_router.CurrentUserID(c), input)
	finish(c, v, e)
}

func (h *Router) readAll(c *gin.Context) {
	var input workbench_req.RecordPageRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 1024)
	decoder := json.NewDecoder(c.Request.Body)
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF {
		finish(c, nil, workbench_domain.ErrInvalid)
		return
	}
	finish(c, nil, h.service.ReadAll(c.Request.Context(), auth_router.CurrentUserID(c), input))
}

// taskCommand requires a fresh installation pin and unique request ID for each user gesture.
func (h *Router) taskCommand(c *gin.Context) {
	var in workbench_req.TaskCommandRequest
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 68<<10)
	if c.ContentType() != gin.MIMEJSON || c.ShouldBindJSON(&in) != nil {
		response.Fail(c, 400, "操作参数无效")
		return
	}
	result, err := h.service.TaskCommand(c.Request.Context(), auth_router.CurrentUserID(c), in)
	switch {
	case errors.Is(err, appaction.ErrConflict), errors.Is(err, appaction.ErrReplay):
		response.Fail(c, 409, "操作已处理或授权已变化，请刷新后核对")
	case errors.Is(err, appaction.ErrArguments):
		response.Fail(c, 400, "待办参数无效")
	case err != nil && !errors.Is(err, workbench_domain.ErrInvalid):
		response.Fail(c, 502, "无法确认操作结果，请到应用中核对")
	default:
		finish(c, result, err)
	}
}
