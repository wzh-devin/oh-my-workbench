package main

import (
	"context"
	"crypto/ed25519"
	"crypto/tls"
	"crypto/x509"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"
	_ "time/tzdata"

	"github.com/devin/oh-my-workbench-mail/api/internal/domain/appaction"
	domain "github.com/devin/oh-my-workbench-mail/api/internal/domain/mail"
	"github.com/devin/oh-my-workbench-mail/api/internal/platform/outbound"
	"github.com/devin/oh-my-workbench-mail/api/internal/repository"
	router "github.com/devin/oh-my-workbench-mail/api/internal/router/mail"
	service "github.com/devin/oh-my-workbench-mail/api/internal/service/mail"
	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

//go:embed migrations/[0-9]*.sql
var migrations embed.FS

const (
	browser      = "browser"
	agent        = "agent"
	application  = "application"
	workbench    = "workbench"
	egressHeader = "X-Omw-Egress-Target"
	egressPath   = "/__omw/egress"
)

type identity struct {
	jwt.RegisteredClaims
	Workbench  string `json:"workbench"`
	Session    string `json:"sid"`
	Deployment string `json:"dep"`
	Via        string `json:"via"`
	Mode       string `json:"mode"`
	Caller     string `json:"caller"`
}
type gateway struct {
	installation, deployment string
	keys                     map[string]ed25519.PublicKey
	db                       *gorm.DB
	mail                     *service.Service
}

// main starts the mail API and its private operations.
func main() {
	if err := serve(); err != nil {
		log.Fatal(err)
	}
}

// database configures the PostgreSQL driver without exposing credentials in startup errors.
func database() (*gorm.DB, error) {
	cfg, err := pgx.ParseConfig(os.Getenv("DATABASE_URL"))
	if err != nil {
		return nil, errors.New("invalid DATABASE_URL")
	}
	// An IP-based URL is routed through the private gateway alias. Verify the original address even on TLS fallback.
	original := os.Getenv("OMW_DATABASE_HOST")
	var roots *x509.CertPool
	if value := os.Getenv("DATABASE_CA"); value != "" {
		pem, err := base64.StdEncoding.DecodeString(value)
		roots = x509.NewCertPool()
		if err != nil || !roots.AppendCertsFromPEM(pem) {
			return nil, errors.New("invalid DATABASE_CA")
		}
	}
	for _, conn := range append(cfg.Fallbacks, &pgconn.FallbackConfig{TLSConfig: cfg.TLSConfig}) {
		if conn.TLSConfig == nil {
			continue
		}
		if roots != nil {
			conn.TLSConfig.RootCAs = roots
		}
		if original != "" {
			conn.TLSConfig.ServerName = original
		}
	}
	db, err := gorm.Open(postgres.New(postgres.Config{Conn: stdlib.OpenDB(*cfg)}), &gorm.Config{Logger: logger.Discard})
	if err == nil {
		return db, nil
	}
	// pgx errors may contain credentials or the original DSN. Report only known causes.
	var pg *pgconn.PgError
	var dns *net.DNSError
	var cert *tls.CertificateVerificationError
	var op net.Error
	switch {
	case errors.As(err, &pg):
		reason := "检查数据库配置与访问权限"
		switch pg.Code {
		case "28P01", "28000":
			reason = "认证失败，请检查 DATABASE_URL 的账号、密码和访问规则"
		case "3D000":
			reason = "数据库不存在，请先创建应用专属数据库"
		case "53300":
			reason = "连接数已满，请检查数据库连接上限"
		}
		return nil, fmt.Errorf("PostgreSQL SQLSTATE %s · %s", pg.Code, reason)
	case errors.As(err, &dns):
		return nil, errors.New("PostgreSQL 域名解析失败，请检查 DATABASE_URL 主机名和部署网络目标")
	case errors.As(err, &cert):
		return nil, errors.New("PostgreSQL 证书校验失败，请检查 DATABASE_CA 和主机名")
	case errors.Is(err, syscall.ECONNREFUSED):
		return nil, errors.New("PostgreSQL 拒绝连接，请检查端口和监听地址")
	case errors.As(err, &op) && op.Timeout():
		return nil, errors.New("PostgreSQL 连接超时，请从部署网关检查数据库地址、端口与防火墙")
	default:
		return nil, errors.New("PostgreSQL 连接未建立，请检查网关到数据库的连通性和 DATABASE_URL 的 sslmode")
	}
}

// serve initializes the database and serves the React application, browser API and private actions.
func serve() error {
	for _, key := range []string{"PORT", "MAIL_ENCRYPTION_KEY", "DATABASE_URL", "TZ", "OMW_APP_ID", "OMW_DEPLOYMENT_ID", "OMW_IDENTITY_JWKS"} {
		if os.Getenv(key) == "" {
			return fmt.Errorf("missing %s", key)
		}
	}
	loc, err := time.LoadLocation(os.Getenv("TZ"))
	if err != nil || loc == time.Local {
		return errors.New("invalid TZ")
	}
	time.Local = loc
	g := gateway{installation: os.Getenv("OMW_APP_ID"), deployment: os.Getenv("OMW_DEPLOYMENT_ID"), keys: map[string]ed25519.PublicKey{}}
	var set struct {
		Keys []struct{ Kid, Kty, Crv, Alg, X string }
	}
	if err = json.Unmarshal([]byte(os.Getenv("OMW_IDENTITY_JWKS")), &set); err != nil || len(set.Keys) == 0 {
		return errors.New("invalid identity key set")
	}
	for _, key := range set.Keys {
		raw, err := base64.RawURLEncoding.DecodeString(key.X)
		if err != nil || key.Alg != "EdDSA" || key.Kty != "OKP" || key.Crv != "Ed25519" || len(raw) != ed25519.PublicKeySize || key.Kid == "" || g.keys[key.Kid] != nil {
			return errors.New("invalid verification key")
		}
		g.keys[key.Kid] = ed25519.PublicKey(raw)
	}
	// The gateway may roll back a slow connection before the driver returns an error.
	fmt.Println("正在连接 PostgreSQL，若长时间停留在此步骤，请从部署网关检查 DATABASE_URL 的地址和端口")
	g.db, err = database()
	if err != nil {
		return fmt.Errorf("mail 启动失败 · %w", err)
	}
	db, err := g.db.DB()
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(12)
	goose.SetBaseFS(migrations)
	if err := goose.SetDialect("postgres"); err != nil {
		return err
	}
	fmt.Println("PostgreSQL 已连接，正在检查数据库迁移")
	if err := goose.Up(db, "migrations"); err != nil {
		if strings.Contains(err.Error(), "missing migrations before current version") {
			return fmt.Errorf("数据库迁移历史不匹配，请核对 DATABASE_URL。首次部署请使用独立空库，勿与工作台共用数据库。%w", err)
		}
		return fmt.Errorf("数据库迁移失败 · %w", err)
	}
	fmt.Println("数据库迁移完成，正在初始化服务")
	if _, err = os.Stat("web/index.html"); err != nil {
		return err
	}
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.GET("/ready", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		if db.PingContext(ctx) != nil {
			c.Status(503)
			return
		}
		c.Status(200)
	})
	if _, err := outbound.NewDialer(""); err != nil {
		return err
	}
	// Only confirm the address of a configured mail proxy on the reserved gateway path.
	r.HEAD(egressPath, func(c *gin.Context) {
		target := c.GetHeader(egressHeader)
		if !g.mail.AllowsProxyTarget(c.Request.Context(), target) {
			c.Status(http.StatusForbidden)
			return
		}
		c.Header(egressHeader, target)
		c.Status(http.StatusNoContent)
	})
	r.Use(g.authenticate)
	// Serve the application behind the same gateway identity check as its API.
	r.GET("/", func(c *gin.Context) { c.Header("Cache-Control", "no-store"); c.File("web/index.html") })
	r.GET("/mail-worker.js", func(c *gin.Context) { c.File("web/mail-worker.js") })
	r.Static("/assets", "web/assets")
	r.GET("/api/session", func(c *gin.Context) {
		c.JSON(200, gin.H{"id": fmt.Sprint(c.GetInt64(router.OwnerKey)), "timeZone": time.Local.String(), "tasks": os.Getenv("OMW_ACTION_URL") != "" && os.Getenv("OMW_APP_TOKEN") != ""})
	})
	g.mail, err = service.NewService(repository.New(g.db), service.Options{EncryptionKey: os.Getenv("MAIL_ENCRYPTION_KEY"), VAPIDPublicKey: os.Getenv("VAPID_PUBLIC_KEY"), VAPIDPrivateKey: os.Getenv("VAPID_PRIVATE_KEY"), VAPIDSubject: os.Getenv("VAPID_SUBJECT")})
	if err != nil {
		return err
	}
	router.NewRouter(g.mail).RegisterRoutes(r.Group("/api/mail"))
	r.POST("/__actions/:mode", g.invoke)
	addr := net.JoinHostPort(os.Getenv("MAIL_LISTEN_HOST"), os.Getenv("PORT"))
	server := http.Server{Addr: addr, Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 5 * time.Minute, WriteTimeout: 5 * time.Minute, IdleTimeout: 60 * time.Second}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	workersDone := make(chan struct{})
	go func() { defer close(workersDone); g.mail.Run(ctx) }()
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		<-ctx.Done()
		drain, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := server.Shutdown(drain); err != nil {
			log.Print(err)
		}
	}()
	err = server.ListenAndServe()
	stop()
	<-stopped
	<-workersDone
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

// parseIdentity verifies both ordinary requests and short-lived proofs with the deployment's public keys.
func (g *gateway) parseIdentity(raw string) (identity, error) {
	var who identity
	_, err := jwt.ParseWithClaims(raw, &who, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		key, ok := g.keys[kid]
		if !ok {
			return nil, errors.New("unknown key")
		}
		return key, nil
	}, jwt.WithValidMethods([]string{"EdDSA"}), jwt.WithIssuer("omw-gateway"), jwt.WithAudience(g.installation), jwt.WithExpirationRequired())
	if err != nil || who.Deployment != g.deployment {
		return identity{}, appaction.ErrLocked
	}
	return who, nil
}

// authenticate trusts only the gateway signature, never a caller-supplied user header or body.
func (g *gateway) authenticate(c *gin.Context) {
	who, err := g.parseIdentity(c.GetHeader("X-Omw-Identity"))
	if err != nil {
		c.AbortWithStatus(401)
		return
	}
	mode := c.Param("mode")
	if (mode == "" && (who.Via != browser || len(who.Session) != 64 || who.Workbench == "")) || (mode != "" && (who.Via != agent && who.Via != application && who.Via != workbench || who.Mode != mode || who.ID == "")) {
		c.AbortWithStatus(403)
		return
	}
	db := g.db.WithContext(c.Request.Context())
	var owner int64
	// One database belongs to one workspace. Delegated calls may never choose or initialize its owner.
	if who.Via == application {
		if who.Caller == "" || who.Subject != "app:"+who.Caller {
			c.AbortWithStatus(403)
			return
		}
		if err := db.Raw("SELECT id FROM mail_owner WHERE singleton").Scan(&owner).Error; err != nil {
			c.AbortWithStatus(503)
			return
		}
		if owner == 0 {
			c.AbortWithStatus(403)
			return
		}
	} else {
		id, err := strconv.ParseInt(who.Subject, 10, 64)
		if err != nil || id < 1 {
			c.AbortWithStatus(403)
			return
		}
		if err := db.Raw("SELECT id FROM mail_owner WHERE singleton").Scan(&owner).Error; err != nil {
			c.AbortWithStatus(503)
			return
		}
		if owner == 0 {
			if err := db.Exec("INSERT INTO mail_owner(id) VALUES (?) ON CONFLICT DO NOTHING", id).Error; err != nil {
				c.AbortWithStatus(503)
				return
			}
			if err := db.Raw("SELECT id FROM mail_owner WHERE singleton").Scan(&owner).Error; err != nil {
				c.AbortWithStatus(503)
				return
			}
		}
		if owner != id {
			c.AbortWithStatus(403)
			return
		}
	}
	c.Set(router.OwnerKey, owner)
	c.Set(router.SessionKey, who.Session)
	c.Set(router.WorkbenchKey, who.Workbench)
	c.Set("request", who.ID)
	c.Next()
}

// invoke rejects replay before dispatching writes.
func (g *gateway) invoke(c *gin.Context) {
	var in struct {
		RequestID string          `json:"requestId"`
		Input     json.RawMessage `json:"input"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 512<<10)
	if c.ShouldBindJSON(&in) != nil || in.RequestID != c.GetString("request") {
		c.Status(400)
		return
	}
	ctx := c.Request.Context()
	var result appaction.Result
	err := appaction.ErrNotFound
	for _, op := range g.mail.Actions() {
		if op.Mode != c.Param("mode") {
			continue
		}
		if op.Effect != appaction.Read && op.Effect != appaction.Sensitive {
			// Reserve before dispatch because network side effects cannot be rolled back.
			row := g.db.WithContext(ctx).Exec("INSERT INTO mail_action(request_id) VALUES (?) ON CONFLICT DO NOTHING", in.RequestID)
			if row.Error != nil {
				c.Status(503)
				return
			}
			if row.RowsAffected != 1 {
				c.Status(409)
				return
			}
		}
		result, err = op.Run(ctx, appaction.Actor{RequestID: in.RequestID, UserID: c.GetInt64(router.OwnerKey)}, in.Input)
		break
	}
	switch {
	case err == nil:
		c.JSON(200, gin.H{"requestId": in.RequestID, "result": result.Data})
	case errors.Is(err, appaction.ErrLocked):
		c.Status(403)
	case errors.Is(err, appaction.ErrNotFound) || errors.Is(err, domain.ErrNotFound):
		c.Status(404)
	case errors.Is(err, appaction.ErrArguments) || errors.Is(err, domain.ErrInvalid):
		c.Status(400)
	case errors.Is(err, domain.ErrConflict) || errors.Is(err, appaction.ErrConflict):
		c.Status(409)
	default:
		c.Status(503)
	}
}
