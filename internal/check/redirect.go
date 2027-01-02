package check

import (
	"context"
	"net/http"
	"time"

	"github.com/mixeme/ngxside"
)

// ProbeHTTPRedirect returns the HTTP status of a permanent HTTP→HTTPS redirect (301 or 308).
// Other outcomes return 0.
//
// Проба идёт на порт 80 хоста из public_url. При нестандартном HTTPS-порту
// проверка неприменима и не выполняется: HTTP-запрос в HTTPS-порт давал
// ложное «не перенаправляет» (план 42, CHK-4).
func ProbeHTTPRedirect(ctx context.Context, publicURL string) int {
	code, _ := ngxside.ProbeHTTPRedirect(ctx, &http.Client{Timeout: 10 * time.Second}, publicURL)
	return code
}

// RedirectApplies reports whether the HTTP→HTTPS row makes sense for publicURL.
func RedirectApplies(publicURL string) bool {
	return ngxside.RedirectApplies(publicURL)
}

func probeHTTPRedirectAt(ctx context.Context, hostport string) int {
	code, _ := ngxside.ProbeHTTPRedirectURL(ctx, &http.Client{Timeout: 10 * time.Second}, "http://"+hostport+"/api/v1/instance")
	return code
}
