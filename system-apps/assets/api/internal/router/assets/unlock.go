package assets

import (
	asset_resp "github.com/devin/oh-my-workbench-assets/api/internal/domain/resp/assets"
	"github.com/devin/oh-my-workbench/packages/verification/go"
	"github.com/gin-gonic/gin"
)

// challenge binds verification to the current gateway session.
func (h *Router) challenge(c *gin.Context) {
	target, err := h.service.Challenge(c.MustGet(IdentityKey).(*verification.Identity))
	finish(c, target, err)
}

// unlock accepts only a signed, unused workbench proof for this session.
func (h *Router) unlock(c *gin.Context) {
	var in struct {
		Proof string `json:"proof"`
	}
	if !read(c, &in) {
		return
	}
	until, err := h.service.Unlock(c.MustGet(IdentityKey).(*verification.Identity), in.Proof)
	finish(c, asset_resp.UnlockResponse{ExpiresAt: until}, err)
}

// lock revokes the current session's lease.
func (h *Router) lock(c *gin.Context) {
	finish(c, nil, h.service.Lock(c.Request.Context(), c.GetInt64(OwnerKey), c.GetString(SessionKey)))
}
