package appruntime

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"slices"
	"strings"
	"time"

	"github.com/google/go-containerregistry/pkg/name"
	v1 "github.com/google/go-containerregistry/pkg/v1"
	"github.com/google/go-containerregistry/pkg/v1/types"

	subapp_domain "github.com/devin/oh-my-workbench/api/internal/domain/subapp"
)

// Registry reads only metadata from explicitly approved, read-only HTTPS repositories.
type Registry struct {
	Repositories []string
	Transport    http.RoundTripper
}

const maxImageMetadata = 4 << 20

// approved checks the canonical repository both when creating a release and when preparing it on a node.
func (r Registry) approved(image string) (name.Reference, error) {
	ref, err := name.ParseReference(image, name.StrictValidation)
	if err != nil || !slices.Contains(r.Repositories, ref.Context().Name()) {
		return nil, fmt.Errorf("%w：镜像仓库未获准", subapp_domain.ErrManifestInvalid)
	}
	return ref, nil
}

// PinnedReference reconstructs the immutable node reference without resolving the original tag again.
func (r Registry) PinnedReference(image string, pin subapp_domain.ImagePin) (string, error) {
	ref, err := r.approved(image)
	if err != nil {
		return "", err
	}
	if pin.Platform != "linux/"+runtime.GOARCH {
		return "", fmt.Errorf("%w：发布平台与节点架构不符", subapp_domain.ErrManifestInvalid)
	}
	if original, ok := ref.(name.Digest); ok && original.DigestStr() != pin.ImageDigest && original.DigestStr() != pin.IndexDigest {
		return "", fmt.Errorf("%w：清单与已固定的镜像摘要不符", subapp_domain.ErrManifestInvalid)
	}
	fixed, err := name.NewDigest(ref.Context().Name()+"@"+pin.ImageDigest, name.StrictValidation)
	if err != nil {
		return "", fmt.Errorf("%w：无效的平台镜像摘要", subapp_domain.ErrManifestInvalid)
	}
	return fixed.Name(), nil
}

// Resolve fixes a tag or digest to the node's Linux image. Neither redirects nor registry credentials are delegated to uploads.
func (r Registry) Resolve(ctx context.Context, image string) (subapp_domain.ImagePin, error) {
	var pin subapp_domain.ImagePin
	ref, err := r.approved(image)
	if err != nil {
		return pin, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	client := http.Client{Transport: r.Transport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	base := "https://" + ref.Context().RegistryStr() + "/v2/" + ref.Context().RepositoryStr()
	// Verify every referenced object against the received bytes, including the config that identifies the actual platform.
	fetch := func(endpoint, identifier string, dst any) (string, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+endpoint+identifier, nil)
		if err != nil {
			return "", err
		}
		req.Header.Set("Accept", strings.Join([]string{string(types.OCIImageIndex), string(types.DockerManifestList), string(types.OCIManifestSchema1), string(types.DockerManifestSchema2), string(types.OCIConfigJSON), string(types.DockerConfigJSON)}, ", "))
		resp, err := client.Do(req)
		if err != nil {
			return "", fmt.Errorf("read image metadata: %w", err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			if resp.StatusCode == http.StatusNotFound {
				return "", fmt.Errorf("%w：镜像或摘要不存在", subapp_domain.ErrManifestInvalid)
			}
			return "", fmt.Errorf("registry returned HTTP %d", resp.StatusCode)
		}
		raw, err := io.ReadAll(io.LimitReader(resp.Body, maxImageMetadata+1))
		if err != nil {
			return "", err
		}
		digest := fmt.Sprintf("sha256:%x", sha256.Sum256(raw))
		header := resp.Header.Get("Docker-Content-Digest")
		if (strings.Contains(identifier, ":") && identifier != digest) || (header != "" && header != digest) {
			return "", fmt.Errorf("%w：镜像内容与摘要不符", subapp_domain.ErrManifestInvalid)
		}
		if len(raw) > maxImageMetadata || json.Unmarshal(raw, dst) != nil {
			return "", fmt.Errorf("%w：镜像元数据无效", subapp_domain.ErrManifestInvalid)
		}
		return digest, nil
	}
	type document struct {
		SchemaVersion int             `json:"schemaVersion"`
		MediaType     types.MediaType `json:"mediaType"`
		Manifests     []v1.Descriptor `json:"manifests"`
		Config        v1.Descriptor   `json:"config"`
	}
	var doc document
	digest, err := fetch("/manifests/", ref.Identifier(), &doc)
	if err != nil {
		return pin, err
	}
	platform := v1.Platform{OS: "linux", Architecture: runtime.GOARCH}
	wrongPlatform := fmt.Errorf("%w：需要 %s 镜像", subapp_domain.ErrManifestInvalid, platform.String())
	if doc.MediaType.IsIndex() && doc.SchemaVersion == 2 {
		pin.IndexDigest = digest
		idx := slices.IndexFunc(doc.Manifests, func(d v1.Descriptor) bool {
			return d.MediaType.IsImage() && d.Platform != nil && d.Platform.Satisfies(platform)
		})
		if idx < 0 {
			return pin, wrongPlatform
		}
		selected := doc.Manifests[idx].Digest.String()
		doc = document{}
		digest, err = fetch("/manifests/", selected, &doc)
		if err != nil {
			return pin, err
		}
	}
	if doc.SchemaVersion != 2 || !doc.MediaType.IsImage() || !doc.Config.MediaType.IsConfig() || doc.Config.Digest.Algorithm != "sha256" {
		return pin, fmt.Errorf("%w：需要 OCI 或 Docker v2 镜像", subapp_domain.ErrManifestInvalid)
	}
	var config v1.Platform
	if _, err := fetch("/blobs/", doc.Config.Digest.String(), &config); err != nil {
		return pin, err
	}
	if !config.Satisfies(platform) {
		return pin, wrongPlatform
	}
	pin.ImageDigest, pin.Platform = digest, platform.String()
	return pin, nil
}
