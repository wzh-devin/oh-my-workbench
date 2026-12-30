package main

import (
	"context"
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

	"github.com/devin/oh-my-workbench-notes/api/internal/domain/appaction"
	domain "github.com/devin/oh-my-workbench-notes/api/internal/domain/notes"
	"github.com/devin/oh-my-workbench-notes/api/internal/repository"
	router "github.com/devin/oh-my-workbench-notes/api/internal/router/notes"
	service "github.com/devin/oh-my-workbench-notes/api/internal/service/notes"
	"github.com/devin/oh-my-workbench/packages/verification/go"
	"github.com/gin-gonic/gin"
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

type gateway struct {
	verifier *verification.Verifier
	db       *gorm.DB
	notes    *service.Service
}

// main starts the notes API and its private operations.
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

// serve initializes the database and serves the React editor, browser API and private actions.
func serve() error {
	for _, key := range []string{"PORT", "DATABASE_URL", "TZ"} {
		if os.Getenv(key) == "" {
			return fmt.Errorf("missing %s", key)
		}
	}
	loc, err := time.LoadLocation(os.Getenv("TZ"))
	if err != nil || loc == time.Local {
		return errors.New("invalid TZ")
	}
	time.Local = loc
	verifier, err := verification.NewFromEnv()
	if err != nil {
		return err
	}
	g := gateway{verifier: verifier}
	g.db, err = database()
	if err != nil {
		return errors.New("cannot open notes database")
	}
	db, err := g.db.DB()
	if err != nil {
		return err
	}
	defer db.Close()
	db.SetMaxOpenConns(12)
	goose.SetLogger(log.New(os.Stdout, "", log.LstdFlags))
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
	r.Use(router.RequestLog(os.Stdout, os.Stderr))
	r.GET("/ready", func(c *gin.Context) {
		ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
		defer cancel()
		if err := db.PingContext(ctx); err != nil {
			c.Error(err)
			c.Status(503)
			return
		}
		c.Status(200)
	})
	r.Use(g.authenticate)
	// Serve the editor behind the same gateway identity check as its API.
	r.GET("/", func(c *gin.Context) { c.Header("Cache-Control", "no-store"); c.File("web/index.html") })
	r.Static("/assets", "web/assets")
	r.GET("/api/session", func(c *gin.Context) {
		c.JSON(200, gin.H{"id": fmt.Sprint(c.GetInt64(router.OwnerKey)), "timeZone": time.Local.String()})
	})
	g.notes, err = service.NewService(g.db, []byte(os.Getenv("NOTES_KEYRING")))
	if err != nil {
		return err
	}
	router.NewRouter(g.notes).RegisterRoutes(r.Group("/api/notes"))
	r.POST("/__actions/:mode", g.invoke)
	server := http.Server{Addr: ":" + os.Getenv("PORT"), Handler: r, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 25 * time.Second, WriteTimeout: 35 * time.Second, IdleTimeout: 60 * time.Second}
	return server.ListenAndServe()
}

// authenticate resolves the workspace owner only after the SDK authenticates this route.
func (g *gateway) authenticate(c *gin.Context) {
	who, err := g.verifier.Authenticate(c.GetHeader(verification.IdentityHeader), c.Param("mode"))
	if err != nil {
		c.Error(err)
		if errors.Is(err, verification.ErrPurpose) {
			c.AbortWithStatus(http.StatusForbidden)
		} else {
			c.AbortWithStatus(http.StatusUnauthorized)
		}
		return
	}
	c.Set(router.IdentityKey, who)
	db := g.db.WithContext(c.Request.Context())
	var owner int64
	// One database belongs to one workspace. Delegated calls may never choose or initialize its owner.
	if who.Via == verification.Application {
		if err := db.Raw("SELECT id FROM note_owner WHERE singleton").Scan(&owner).Error; err != nil {
			c.AbortWithError(503, err)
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
		if err := db.Raw("SELECT id FROM note_owner WHERE singleton").Scan(&owner).Error; err != nil {
			c.AbortWithError(503, err)
			return
		}
		if owner == 0 {
			if err := db.Exec("INSERT INTO note_owner(id) VALUES (?) ON CONFLICT DO NOTHING", id).Error; err != nil {
				c.AbortWithError(503, err)
				return
			}
			if err := db.Raw("SELECT id FROM note_owner WHERE singleton").Scan(&owner).Error; err != nil {
				c.AbortWithError(503, err)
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
		svc := g.notes.WithStore(repository.New(tx))
		for _, op := range svc.Actions() {
			if op.Mode != c.Param("mode") {
				continue
			}
			c.Set(router.OperationKey, op.Mode+" · "+op.Title)
			if op.Effect != appaction.Read && op.Effect != appaction.Sensitive {
				row := tx.Exec("INSERT INTO note_action(request_id) VALUES (?) ON CONFLICT DO NOTHING", in.RequestID)
				if row.Error != nil {
					return row.Error
				}
				if row.RowsAffected != 1 {
					return appaction.ErrReplay
				}
			}
			var err error
			result, err = op.Run(ctx, appaction.Actor{RequestID: in.RequestID, UserID: c.GetInt64(router.OwnerKey)}, in.Input)
			return err
		}
		return domain.ErrNotFound
	})
	if err != nil {
		c.Error(err)
	}
	switch {
	case err == nil:
		c.JSON(200, gin.H{"requestId": in.RequestID, "result": result.Data})
	case errors.Is(err, domain.ErrLocked) || errors.Is(err, appaction.ErrLocked):
		c.Status(403)
	case errors.Is(err, appaction.ErrNotFound) || errors.Is(err, domain.ErrNotFound):
		c.Status(404)
	case errors.Is(err, appaction.ErrArguments) || errors.Is(err, domain.ErrInvalid):
		c.Status(400)
	case errors.Is(err, appaction.ErrReplay) || errors.Is(err, domain.ErrConflict) || errors.Is(err, appaction.ErrConflict) || errors.Is(err, domain.ErrViewName):
		c.Status(409)
	default:
		c.Status(503)
	}
}
