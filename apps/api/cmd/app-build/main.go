// Command app-build turns a source checkout into a pinned, deployable application bundle.
package main

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"

	"github.com/devin/oh-my-workbench/api/internal/deployer/protocol"
	"github.com/devin/oh-my-workbench/api/internal/domain/subapp"
	strict_json "sigs.k8s.io/json"
)

// main accepts only platform-selected output and image locations, never commands from the project.
func main() {
	out := flag.String("out", "", "platform bundle directory")
	registry := flag.String("registry", "omw.local/system", "registry and repository prefix")
	expected := flag.String("id", "", "required system application ID")
	packageURL := flag.String("package-url", "", "HTTPS download URL for an optional single-app catalog")
	check := flag.String("check", "", "run this check in a fresh sandbox before image assembly")
	image := flag.String("check-image", "", "approved tool image for -check")
	settings := flag.String("check-environment", "", "JSON file with image, cpuMilli, memoryMiB, offline and env for -check")
	socket := flag.String("deployer-socket", os.Getenv("DEPLOYER_SOCKET"), "private sandbox runtime socket")
	listen := flag.String("listen", "", "private Unix socket for manual builds")
	projects := flag.String("projects", "", "restrict local builds to this directory tree")
	local := flag.Bool("local", false, "allow explicitly selected local projects on this node")
	ids := flag.String("apps", "", "comma-separated allowed application IDs")
	hosts := flag.String("git-hosts", "github.com,gitlab.com", "approved Git hosts")
	repos := flag.String("repositories", "", "approved image repositories")
	operation := flag.String("system-operation", "", "one private system source operation")
	revision := flag.String("revision", "", "reviewed local source digest")
	flag.Parse()
	if *operation != "" {
		runSystemOperation(*operation, *projects, *expected, *revision)
		return
	}
	if *listen != "" {
		if err := serveBuilder(*listen, *projects, *ids, *hosts, *repos, *local); err != nil {
			log.Fatal(err)
		}
		return
	}
	if (*check != "" && !filepath.IsAbs(*socket)) || ((*image != "" || *settings != "") && *check == "") {
		log.Fatal("沙箱检查需要 -check 和绝对路径的 -deployer-socket 或 DEPLOYER_SOCKET")
	}
	checks := buildCheck{socket: *socket, command: *check, environment: protocol.Environment{Image: *image}}
	if *settings != "" {
		if *image != "" {
			log.Fatal("-check-environment 与 -check-image 只能指定其一")
		}
		file, err := os.Open(*settings)
		if err != nil {
			log.Fatal(err)
		}
		err = protocol.Decode(file, &checks.environment)
		file.Close()
		if err != nil {
			log.Fatal(err)
		}
		if err := checks.environment.Validate(); err != nil {
			log.Fatal(err)
		}
	}
	if *packageURL != "" {
		u, err := url.Parse(*packageURL)
		if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
			log.Fatal("无效的发布包 HTTPS 地址")
		}
	}
	if flag.NArg() != 1 || *out == "" {
		log.Fatal("app-build -out <directory> [-registry <prefix>] [-id <id>] [-package-url <https-url>] <project>")
	}
	if err := build(flag.Arg(0), *out, *registry, *expected, *packageURL, checks); err != nil {
		log.Fatal(err)
	}
}

// runSystemOperation executes one deployer request and reserves stdout for the node protocol.
func runSystemOperation(operation, root, id, revision string) {
	input := subapp.NodeBuild{Slug: id, Revision: revision, Source: subapp.ContainerSource{Kind: subapp.SourceLocal, Root: filepath.Join(root, id)}}
	switch operation {
	case subapp.NodeCheck, subapp.NodePreview, subapp.NodeValidate:
	case subapp.NodeBuildSource:
		if !input.ValidRevision() {
			log.Fatal("missing source digest")
		}
	default:
		log.Fatal("invalid system source operation")
	}
	if !subapp.SlugPattern.MatchString(id) || !filepath.IsAbs(root) || root == "/" {
		log.Fatal("invalid system project")
	}
	node := builder{projects: root, local: true, repos: []string{"omw.local/system/" + id}}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Minute)
	defer cancel()
	enc := json.NewEncoder(os.Stdout)
	result, err := node.execute(ctx, input, operation, func(message string) {
		if operation == subapp.NodeBuildSource && enc.Encode(subapp.NodeResult{Progress: message}) != nil {
			cancel()
		}
	})
	if err != nil {
		result = subapp.NodeResult{Error: err.Error()}
	}
	if err := enc.Encode(result); err != nil {
		log.Fatal(err)
	}
}

// excluded keeps local credentials and developer dependencies out of the context even with a permissive COPY.
func excluded(name string) bool {
	switch name {
	case ".git", ".secrets", "node_modules", ".env", ".npmrc", "id_rsa", "id_ed25519":
		return true
	}
	return strings.HasPrefix(name, "._") || strings.HasPrefix(name, ".env.") || strings.HasSuffix(name, ".key") || strings.HasSuffix(name, ".pem")
}

// projectPath resolves project files and build paths from the project root, including symlink targets.
func projectPath(root, name string) (string, error) {
	if !filepath.IsLocal(name) {
		return "", errors.New("构建路径必须相对于应用根目录")
	}
	resolved, err := filepath.EvalSymlinks(filepath.Join(root, name))
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(root, resolved)
	if err != nil || !filepath.IsLocal(rel) {
		return "", errors.New("构建路径超出应用目录")
	}
	for _, part := range strings.Split(rel, string(filepath.Separator)) {
		if excluded(strings.ToLower(part)) {
			return "", errors.New("构建路径指向已排除的文件")
		}
	}
	return resolved, nil
}

// stage copies only the selected context. Docker still applies the project's .dockerignore within this boundary.
func stage(context, dest string) error {
	source, err := os.OpenRoot(context)
	if err != nil {
		return err
	}
	defer source.Close()
	return filepath.WalkDir(context, func(path string, entry os.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if path == context {
			return nil
		}
		name := strings.ToLower(entry.Name())
		if excluded(name) {
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		rel, err := filepath.Rel(context, path)
		if err != nil {
			return err
		}
		target := filepath.Join(dest, rel)
		if entry.IsDir() {
			return os.Mkdir(target, 0755)
		}
		if entry.Type()&os.ModeSymlink != 0 {
			resolved, err := projectPath(context, rel)
			if err != nil {
				return err
			}
			link, err := filepath.Rel(filepath.Dir(path), resolved)
			if err != nil {
				return err
			}
			return os.Symlink(link, target)
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return fmt.Errorf("不支持的构建文件 %s", rel)
		}
		in, err := source.Open(rel)
		if err != nil {
			return err
		}
		defer in.Close()
		file, err := os.OpenFile(target, os.O_CREATE|os.O_EXCL|os.O_WRONLY, info.Mode().Perm())
		if err != nil {
			return err
		}
		_, err = io.Copy(file, in)
		return errors.Join(err, file.Close())
	})
}

// actions reads an opt-in image artifact without running application code on the host or starting the container.
func actions(image, path string) (result []subapp.ActionDecl, err error) {
	if !strings.HasPrefix(path, "/") || filepath.Clean(path) != path || path == "/" {
		return nil, errors.New("无效的操作清单路径")
	}
	raw, err := exec.Command("docker", "create", "--network", "none", image).Output()
	if err != nil {
		return nil, err
	}
	id := strings.TrimSpace(string(raw))
	defer func() { err = errors.Join(err, exec.Command("docker", "rm", "-v", id).Run()) }()
	cmd := exec.Command("docker", "cp", id+":"+path, "-")
	stream, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err = cmd.Start(); err != nil {
		return nil, err
	}
	data, readErr := io.ReadAll(io.LimitReader(stream, 2<<20))
	stream.Close()
	if err = errors.Join(readErr, cmd.Wait()); err != nil {
		return nil, err
	}
	archive := tar.NewReader(bytes.NewReader(data))
	header, err := archive.Next()
	if err != nil || header.Typeflag != tar.TypeReg || header.Size > 1<<20 {
		return nil, errors.New("镜像操作清单无效")
	}
	data, err = io.ReadAll(archive)
	if err != nil {
		return nil, err
	}
	issues, err := strict_json.UnmarshalStrict(data, &result)
	if err != nil || len(issues) > 0 || result == nil {
		return nil, errors.New("镜像操作声明无效")
	}
	return result, nil
}

// readProjectFile applies the build exclusions and confines each read to the project root.
func readProjectFile(root, name string, limit int64) ([]byte, error) {
	resolved, err := projectPath(root, name)
	if err != nil {
		return nil, err
	}
	relative, err := filepath.Rel(root, resolved)
	if err != nil {
		return nil, err
	}
	dir, err := os.OpenRoot(root)
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	info, err := dir.Stat(relative)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("%s 必须是常规文件", name)
	}
	file, err := dir.Open(relative)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	raw, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > limit {
		return nil, fmt.Errorf("%s 超出 %d 字节限制", name, limit)
	}
	return raw, nil
}

// readProject freezes local icons into the same release metadata for preview and build.
func readProject(root string) (subapp.Project, error) {
	raw, err := readProjectFile(root, "omw.json", subapp.MaxManifestBytes)
	if err != nil {
		return subapp.Project{}, err
	}
	project, err := subapp.ParseProject(raw)
	if err != nil || !strings.HasSuffix(project.Icon, ".png") {
		return project, err
	}
	data, err := readProjectFile(root, project.Icon, subapp.MaxIconBytes)
	if err != nil {
		return project, fmt.Errorf("读取应用图标失败：%w", err)
	}
	project.Icon = subapp.IconPNGPrefix + base64.StdEncoding.EncodeToString(data)
	return project, nil
}

// build validates the source contract, builds one Linux image and publishes the bundle metadata last.
func build(dir, out, registry, expected, packageURL string, check buildCheck) error {
	abs, err := filepath.Abs(dir)
	if err != nil {
		return err
	}
	root, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return err
	}
	p, err := readProject(root)
	if err != nil {
		return err
	}
	if expected != "" && expected != p.ID {
		return errors.New("omw.json 的 id 与指定应用不符")
	}
	if packageURL != "" && p.ID == "catalog" {
		return errors.New("catalog.json 与应用元数据同名，请单独生成分发目录")
	}
	dockerfile, err := projectPath(root, p.Build.Dockerfile)
	if err != nil {
		return err
	}
	context, err := projectPath(root, p.Build.Context)
	if err != nil {
		return err
	}
	info, err := os.Stat(dockerfile)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("Dockerfile 必须是常规文件")
	}
	repo := registry + "/" + p.ID
	// Workspace IDs are dynamic. Only the dedicated repository is admitted by node policy.
	if registry == subapp.WorkspaceRepository {
		repo = registry
	}
	tag := repo + ":build-" + rand.Text()
	manifest, err := p.Manifest(tag)
	if err != nil {
		return err
	}
	if err = buildImage(context, dockerfile, repo, &manifest, check); err != nil {
		return err
	}
	raw, err := json.Marshal(manifest)
	if err != nil {
		return err
	}
	if _, err = subapp.ParseManifest(raw); err != nil {
		return err
	}
	if err = publish(out, p, raw, packageURL); err != nil {
		return err
	}
	fmt.Println(manifest.Components.API.Image)
	return nil
}

// buildImage pins the image and imports only a single source of actions before the release is validated.
func buildImage(context, dockerfile, repo string, manifest *subapp.Manifest, check buildCheck) error {
	api := manifest.Components.API
	tag := api.Image
	temp, err := os.MkdirTemp("", "omw-build-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(temp)
	if err = stage(context, temp); err != nil {
		return err
	}
	if check.command != "" {
		if err := check.run(temp); err != nil {
			return err
		}
	}
	input, err := os.Open(dockerfile)
	if err != nil {
		return err
	}
	defer input.Close()
	cmd := exec.Command("docker", "build", "--platform", "linux/"+runtime.GOARCH, "--provenance=false", "-t", tag, "-f", "-", temp)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = input, os.Stderr, os.Stderr
	if err = cmd.Run(); err != nil {
		return err
	}
	raw, err := exec.Command("docker", "image", "inspect", "--format", "{{json .}}", tag).Output()
	if err != nil {
		return err
	}
	var image struct {
		RepoDigests []string
		Config      struct{ Labels map[string]string }
	}
	if err = json.Unmarshal(raw, &image); err != nil {
		return err
	}
	for _, pin := range image.RepoDigests {
		if strings.HasPrefix(pin, repo+"@sha256:") {
			api.Image = pin
			break
		}
	}
	if api.Image == tag {
		return errors.New("缺少本机镜像摘要")
	}
	// Keep a single rollback tag per digest across repeated builds.
	stable := repo + ":sha256-" + strings.TrimPrefix(api.Image, repo+"@sha256:")
	if err = exec.Command("docker", "image", "tag", tag, stable).Run(); err != nil {
		return err
	}
	if err = exec.Command("docker", "image", "rm", tag).Run(); err != nil {
		return err
	}
	// An image label describes implementations. Only the application project can opt into scoped access.
	if path, ok := image.Config.Labels[subapp.ActionManifestLabel]; ok && len(manifest.Scopes) > 0 {
		if len(manifest.Actions) > 0 {
			return errors.New("omw.json 与镜像不能同时提供 actions 声明")
		}
		manifest.Actions, err = actions(api.Image, path)
		if err != nil {
			return err
		}
	}
	return nil
}

// publish preserves the system bundle identity and derives release versions from the immutable package.
func publish(out string, p subapp.Project, raw []byte, packageURL string) error {
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	file, err := writer.Create("manifest.json")
	if err != nil {
		return err
	}
	if _, err = file.Write(raw); err != nil {
		return err
	}
	if err = writer.Close(); err != nil {
		return err
	}
	if err = os.MkdirAll(out, 0700); err != nil {
		return err
	}
	base := filepath.Join(out, p.ID)
	var meta subapp.SystemBundle
	previous, err := os.ReadFile(base + ".json")
	if errors.Is(err, os.ErrNotExist) {
		n, err := rand.Int(rand.Reader, big.NewInt(1<<62))
		if err != nil {
			return err
		}
		meta.Installation = n.Int64() + 1
	} else if err != nil {
		return err
	} else if json.Unmarshal(previous, &meta) != nil || meta.Installation <= 0 {
		return errors.New("无效的系统应用制品编号")
	}
	meta.SHA256 = fmt.Sprintf("%x", sha256.Sum256(buf.Bytes()))
	meta.Version = meta.SHA256[:16]
	data, err := json.Marshal(meta)
	if err != nil {
		return err
	}
	if err = writeArtifact(base+".zip", buf.Bytes()); err != nil {
		return err
	}
	if err = writeArtifact(base+".json", data); err != nil {
		return err
	}
	if packageURL != "" {
		item := map[string]string{"id": p.ID, "name": p.Name, "summary": p.Description, "url": packageURL, "version": meta.Version, "sha256": meta.SHA256}
		if p.Icon != "" {
			item["icon"] = p.Icon
		}
		catalog, err := json.Marshal(map[string]any{"schemaVersion": subapp.SchemaVersion, "items": []map[string]string{item}})
		if err != nil {
			return err
		}
		return writeArtifact(filepath.Join(out, "catalog.json"), catalog)
	}
	return nil
}

// writeArtifact replaces one complete file. Readers verify the ZIP digest against the metadata before import.
func writeArtifact(path string, data []byte) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".publish-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	_, err = file.Write(data)
	if err = errors.Join(err, file.Close()); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}
