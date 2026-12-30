package main

import (
	"context"
	"crypto/ed25519"
	"crypto/x509"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
	_ "time/tzdata"

	"github.com/devin/oh-my-workbench-todos/api/internal/domain/appaction"
	domain "github.com/devin/oh-my-workbench-todos/api/internal/domain/todos"
	"github.com/devin/oh-my-workbench-todos/api/internal/repository"
	router "github.com/devin/oh-my-workbench-todos/api/internal/router/todos"
	service "github.com/devin/oh-my-workbench-todos/api/internal/service/todos"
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
	browser     = "browser"
	agent       = "agent"
	application = "application"
	workbench   = "workbench"
)

type identity struct {
	jwt.RegisteredClaims
	Deployment string `json:"dep"`
	Via        string `json:"via"`
	Mode       string `json:"mode"`
	Caller     string `json:"caller"`
}
type gateway struct {
	installation, deployment string
	keys                     map[string]ed25519.PublicKey
	db                       *gorm.DB
}

// main starts the todo service with platform-provided runtime settings.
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
	return gorm.Open(postgres.New(postgres.Config{Conn: stdlib.OpenDB(*cfg)}), &gorm.Config{Logger: logger.Discard})
}

// serve initializes only this application's database, then exposes the UI, API and private actions.
func serve() error {
	for _, key := range []string{"PORT", "DATABASE_URL", "TZ", "OMW_APP_ID", "OMW_DEPLOYMENT_ID", "OMW_IDENTITY_JWKS"} {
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
	g.db, err = database()
	if err != nil {
		return errors.New("cannot open todo database")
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
	if err := goose.Up(db, "migrations"); err != nil {
		return err
	}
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
	r.Use(g.authenticate)
	r.GET("/", func(c *gin.Context) { c.Header("Cache-Control", "no-store"); c.File("web/index.html") })
	r.Static("/assets", "web/assets")
	r.GET("/api/session", func(c *gin.Context) {
		c.JSON(200, gin.H{"id": fmt.Sprint(c.GetInt64(router.OwnerKey)), "timeZone": time.Local.String()})
	})
	svc := service.NewService(repository.New(g.db))
	router.NewRouter(svc).RegisterRoutes(r.Group("/api/todos"))
	r.POST("/__actions/:mode", g.invoke)
	server := http.Server{Addr: ":" + os.Getenv("PORT"), Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 25 * time.Second, WriteTimeout: 35 * time.Second, IdleTimeout: 60 * time.Second}
	return server.ListenAndServe()
}

// authenticate trusts only the gateway signature, never a caller-supplied user header or body.
func (g *gateway) authenticate(c *gin.Context) {
	var who identity
	_, err := jwt.ParseWithClaims(c.GetHeader("X-Omw-Identity"), &who, func(t *jwt.Token) (any, error) {
		kid, _ := t.Header["kid"].(string)
		key, ok := g.keys[kid]
		if !ok {
			return nil, errors.New("unknown key")
		}
		return key, nil
	}, jwt.WithValidMethods([]string{"EdDSA"}), jwt.WithIssuer("omw-gateway"), jwt.WithAudience(g.installation), jwt.WithExpirationRequired())
	if err != nil || who.Deployment != g.deployment {
		c.AbortWithStatus(401)
		return
	}
	mode := c.Param("mode")
	if (mode == "" && who.Via != browser) || (mode != "" && (who.Via != agent && who.Via != application && who.Via != workbench || who.Mode != mode || who.ID == "")) {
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
		if err := db.Raw("SELECT id FROM todo_owner WHERE singleton").Scan(&owner).Error; err != nil {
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
		if err := db.Raw("SELECT id FROM todo_owner WHERE singleton").Scan(&owner).Error; err != nil {
			c.AbortWithStatus(503)
			return
		}
		if owner == 0 {
			if err := db.Exec("INSERT INTO todo_owner(id) VALUES (?) ON CONFLICT DO NOTHING", id).Error; err != nil {
				c.AbortWithStatus(503)
				return
			}
			if err := db.Raw("SELECT id FROM todo_owner WHERE singleton").Scan(&owner).Error; err != nil {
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
	c.Set("request", who.ID)
	c.Next()
}

// invoke commits the replay barrier and the mutation together, even if the response is lost.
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
	err := g.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		svc := service.NewService(repository.New(tx))
		for _, op := range svc.Actions() {
			if op.Mode != c.Param("mode") {
				continue
			}
			if op.Effect != appaction.Read && op.Effect != appaction.Sensitive {
				row := tx.Exec("INSERT INTO todo_action(request_id) VALUES (?) ON CONFLICT DO NOTHING", in.RequestID)
				if row.Error != nil {
					return row.Error
				}
				if row.RowsAffected != 1 {
					return domain.ErrConflict
				}
			}
			var err error
			result, err = op.Run(ctx, appaction.Actor{UserID: c.GetInt64(router.OwnerKey)}, in.Input)
			return err
		}
		return domain.ErrNotFound
	})
	switch {
	case err == nil:
		c.JSON(200, gin.H{"requestId": in.RequestID, "result": result.Data})
	case errors.Is(err, appaction.ErrNotFound) || errors.Is(err, domain.ErrNotFound):
		c.Status(404)
	case errors.Is(err, appaction.ErrArguments) || errors.Is(err, domain.ErrInvalid) || errors.Is(err, domain.ErrRule):
		c.Status(400)
	case errors.Is(err, domain.ErrConflict) || errors.Is(err, appaction.ErrConflict) || errors.Is(err, domain.ErrListName) || errors.Is(err, domain.ErrViewName):
		c.Status(409)
	default:
		c.Status(503)
	}
}
