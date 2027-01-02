package check

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/proxy"
	"github.com/mixeme/ngxside"
)

// Status is the outcome of a single instance check.
type Status string

const (
	StatusOK   Status = "ok"
	StatusWarn Status = "warn"
	StatusFail Status = "fail"
	StatusNA   Status = "na"
)

// ExternalReport is supplied by the admin browser running outside the server network.
type ExternalReport struct {
	HTTPSOK           bool   `json:"https_ok"`
	HTTPSMS           int    `json:"https_ms"`
	RedirectPermanent bool   `json:"redirect_permanent"`
	RedirectStatus    int    `json:"redirect_status,omitempty"`
	FromOutside       bool   `json:"from_outside"`
	ProxyHTTPS        bool   `json:"proxy_https"`
	ProxyBodyLimitOK  bool   `json:"proxy_body_limit_ok"`
	ProxySSEOK        bool   `json:"proxy_sse_ok"`
	ProxyStreamOK     bool   `json:"proxy_stream_ok"`
	ProxyReadTimeout  int    `json:"proxy_read_timeout_sec,omitempty"`
	PWAOK             bool   `json:"pwa_ok"`
	ClientIP          string `json:"client_ip"`
	XForwardedFor     string `json:"x_forwarded_for"`
	XRealIP           string `json:"x_real_ip"`
	// ProbeInstance — метка процесса из GET /probe, PageHost — имя, под
	// которым браузер открыл панель.
	ProbeInstance string `json:"probe_instance,omitempty"`
	PageHost      string `json:"page_host,omitempty"`
}

// Input drives RunChecks.
type Input struct {
	Loopback        bool
	PublicURL       string
	DataDir         string
	ServerEgressIP  string
	SMTPTestSentAt  *time.Time
	SMTPLastError   string
	VAPIDConfigured bool
	LastRoutineAt   *time.Time
	LastBackupAt    *time.Time
	// UsedBytes и LimitBytes — занятое и предел сервера, как на шкале
	// «Хранилища». LimitBytes ≤ 0 — предел не прочитан.
	UsedBytes  int64
	LimitBytes int64
	External   *ExternalReport
	// ReachedThisServer: браузер открыл панель по имени из public_url и
	// получил из /probe метку этого процесса.
	ReachedThisServer bool
	TLS               *TLSInfo
	Now               time.Time
}

// Result is one row in the admin check list.
type Result struct {
	ID     string `json:"id"`
	Status Status `json:"status"`
	Title  string `json:"title"`
	Detail string `json:"detail"`
	// At — момент, о котором строка (суточная рутина): клиент пишет его
	// днём и временем своего часового пояса, Detail — запасной текст.
	At *time.Time `json:"at,omitempty"`
}

// RunChecks evaluates instance health and returns a fixed-order result list.
func RunChecks(ctx context.Context, in Input) []Result {
	now := in.Now.UTC()
	if now.IsZero() {
		now = time.Now().UTC()
	}
	in.Now = now
	return []Result{
		checkDomain(ctx, in),
		checkHTTPSOutside(in),
		checkHTTPRedirect(in),
		checkCertLE(in),
		checkCertChain(in),
		checkProxyClient(in),
		checkProxyBodyLimit(in),
		checkProxyHeaders(in),
		checkProxySSE(in),
		checkProxyTimeout(in),
		checkMail(in),
		checkVAPIDKeys(in),
		checkPWA(in),
		checkClocks(ctx, now),
		checkDiskSpace(in.DataDir),
		checkServerLimit(in),
		checkDailyRoutine(in, now),
		checkBackup(in, now),
	}
}

func checkClocks(ctx context.Context, _ time.Time) Result {
	r := Result{
		ID:     "clocks",
		Title:  "Часы",
		Status: StatusOK,
	}
	local := time.Now().UTC()
	drift, err := ntpDrift(ctx, local)
	if err != nil {
		r.Detail = fmt.Sprintf("серверное время %s; NTP недоступен", local.Format(time.RFC3339))
		return r
	}
	r.Detail = fmt.Sprintf("расходятся с NTP на %.1f с", drift.Seconds())
	if drift < 0 {
		drift = -drift
	}
	switch {
	case drift > 30*time.Second:
		r.Status = StatusFail
	case drift > 5*time.Second:
		r.Status = StatusWarn
	}
	return r
}

// DiskUsage returns free and total bytes for the filesystem containing path.
func DiskUsage(path string) (free, total uint64, err error) {
	return diskUsage(path)
}

func checkDiskSpace(dataDir string) Result {
	r := Result{ID: "disk_space", Title: "Место"}
	if dataDir == "" {
		r.Status = StatusWarn
		r.Detail = "каталог данных не задан"
		return r
	}
	free, total, err := DiskUsage(dataDir)
	if err != nil {
		r.Status = StatusWarn
		r.Detail = fmt.Sprintf("не удалось проверить: %v", err)
		return r
	}
	r.Detail = fmt.Sprintf("свободно %s из %s", formatGB(free), formatGB(total))
	switch {
	case free < DiskCriticalBytes:
		r.Status = StatusFail
	case free < DiskLowBytes:
		r.Status = StatusWarn
	default:
		r.Status = StatusOK
	}
	return r
}

// checkServerLimit — занятое против предела сервера из «Хранилища» (A10, ч. 2):
// с порога 90% — предупреждение, у предела — новое в круги не добавить.
func checkServerLimit(in Input) Result {
	r := Result{ID: "server_limit", Title: "Предел сервера"}
	if in.LimitBytes <= 0 {
		r.Status = StatusWarn
		r.Detail = "не удалось прочитать предел"
		return r
	}
	r.Detail = fmt.Sprintf("занято %s из %s", formatSize(in.UsedBytes), formatSize(in.LimitBytes))
	switch {
	case ServerFull(in.UsedBytes, in.LimitBytes):
		r.Status = StatusFail
	case ServerNearlyFull(in.UsedBytes, in.LimitBytes):
		r.Status = StatusWarn
	default:
		r.Status = StatusOK
	}
	return r
}

func checkMail(in Input) Result {
	r := Result{ID: "mail", Title: "Письмо"}
	if in.SMTPTestSentAt == nil || in.SMTPTestSentAt.IsZero() {
		r.Status = StatusWarn
		r.Detail = "ещё не отправлялось"
		return r
	}
	if strings.TrimSpace(in.SMTPLastError) != "" {
		r.Status = StatusFail
		r.Detail = "не ушло: " + strings.TrimSpace(in.SMTPLastError)
		return r
	}
	r.Status = StatusOK
	r.Detail = "ушло " + formatMailAgo(in.Now, *in.SMTPTestSentAt)
	return r
}

func formatMailAgo(now, then time.Time) string {
	d := now.UTC().Sub(then.UTC())
	if d < 0 {
		d = 0
	}
	mins := int(d.Minutes())
	if mins < 1 {
		return "только что"
	}
	if mins < 60 {
		return fmt.Sprintf("%d мин. назад", mins)
	}
	hours := int(d.Hours())
	if hours < 24 {
		return fmt.Sprintf("%d ч. назад", hours)
	}
	return then.UTC().Format("2.01.2006")
}

func checkVAPIDKeys(in Input) Result {
	r := Result{ID: "vapid_keys", Title: "VAPID-ключи"}
	if in.VAPIDConfigured {
		r.Status = StatusOK
		r.Detail = "ключи созданы"
		return r
	}
	r.Status = StatusWarn
	r.Detail = "ключи не заданы"
	return r
}

func checkPWA(in Input) Result {
	r := Result{ID: "pwa", Title: "Манифест и service worker"}
	if in.Loopback {
		r.Status = StatusNA
		r.Detail = "на loopback не применимо"
		return r
	}
	if in.External == nil {
		r.Status = StatusWarn
		r.Detail = "ожидается проверка из браузера"
		return r
	}
	if in.External.PWAOK {
		r.Status = StatusOK
		r.Detail = "манифест отдаётся, service worker зарегистрирован"
		return r
	}
	r.Status = StatusWarn
	r.Detail = "манифест или service worker недоступны"
	return r
}

func checkDailyRoutine(in Input, now time.Time) Result {
	r := Result{ID: "daily_routine", Title: "Суточная рутина"}
	if in.LastRoutineAt == nil || in.LastRoutineAt.IsZero() {
		r.Status = StatusWarn
		r.Detail = "ещё не выполнялась"
		return r
	}
	age := now.Sub(in.LastRoutineAt.UTC())
	if age > RoutineMaxAge {
		r.Status = StatusWarn
		r.Detail = fmt.Sprintf("последний запуск %s", in.LastRoutineAt.UTC().Format(time.RFC3339))
		r.At = in.LastRoutineAt
		return r
	}
	r.Status = StatusOK
	r.Detail = fmt.Sprintf("последний запуск %s", in.LastRoutineAt.UTC().Format(time.RFC3339))
	r.At = in.LastRoutineAt
	return r
}

func checkBackup(in Input, now time.Time) Result {
	r := Result{ID: "backup", Title: "Бэкап"}
	if in.LastBackupAt == nil || in.LastBackupAt.IsZero() {
		r.Status = StatusWarn
		r.Detail = "ещё не создавалась"
		return r
	}
	age := now.Sub(in.LastBackupAt.UTC())
	if age > BackupMaxAge {
		r.Status = StatusWarn
		r.Detail = fmt.Sprintf("последняя копия %s", in.LastBackupAt.UTC().Format(time.RFC3339))
		return r
	}
	r.Status = StatusOK
	r.Detail = fmt.Sprintf("последняя копия %s", in.LastBackupAt.UTC().Format(time.RFC3339))
	return r
}

func sideInput(in Input) ngxside.EvalInput {
	return ngxside.EvalInput{
		PublicURL:             in.PublicURL,
		Loopback:              in.Loopback,
		External:              sideReport(in.External),
		MinReadTimeoutSeconds: proxy.ReadTimeoutSeconds,
	}
}

func sideReport(ext *ExternalReport) *ngxside.ExternalReport {
	if ext == nil {
		return nil
	}
	return &ngxside.ExternalReport{
		HTTPSOK:           ext.HTTPSOK,
		HTTPSMS:           ext.HTTPSMS,
		RedirectPermanent: ext.RedirectPermanent,
		RedirectStatus:    ext.RedirectStatus,
		FromOutside:       ext.FromOutside,
		ProxyHTTPS:        ext.ProxyHTTPS,
		ProxyBodyLimitOK:  ext.ProxyBodyLimitOK,
		ProxySSEOK:        ext.ProxySSEOK,
		ProxyStreamOK:     ext.ProxyStreamOK,
		ProxyReadTimeout:  ext.ProxyReadTimeout,
		ClientIP:          ext.ClientIP,
		XForwardedFor:     ext.XForwardedFor,
		XRealIP:           ext.XRealIP,
	}
}

func checkHTTPSOutside(in Input) Result {
	r := Result{ID: "https_outside", Title: "HTTPS снаружи"}
	d := ngxside.EvalHTTPSOutside(sideInput(in))
	switch d.Code {
	case ngxside.CodeLoopbackSkip:
		r.Status, r.Detail = StatusNA, "на loopback не применимо"
	case ngxside.CodeNoReport:
		r.Status, r.Detail = StatusWarn, "ожидается проверка из браузера"
	case ngxside.CodeNotFromOutside:
		r.Status, r.Detail = StatusWarn, "браузер не подтвердил доступ из другой сети"
	case ngxside.CodeHTTPSFailed:
		r.Status, r.Detail = StatusFail, "HTTPS снаружи недоступен"
	default:
		r.Status = StatusOK
		r.Detail = fmt.Sprintf("200 за %d мс; ваш браузер вышел из другой сети", in.External.HTTPSMS)
	}
	return r
}

func checkHTTPRedirect(in Input) Result {
	r := Result{ID: "http_redirect", Title: "HTTP → HTTPS"}
	d := ngxside.EvalHTTPRedirect(sideInput(in))
	switch d.Code {
	case ngxside.CodeLoopbackSkip:
		r.Status, r.Detail = StatusNA, "на loopback не применимо"
	case ngxside.CodeNonHTTPSURL:
		r.Status, r.Detail = StatusWarn, "public_url без HTTPS"
	case ngxside.CodeNonStandardPortSkip:
		r.Status, r.Detail = StatusNA, "HTTPS на нестандартном порту — перенаправление с 80 не проверяется"
	case ngxside.CodeNoReport:
		r.Status, r.Detail = StatusWarn, "ожидается проверка сервера"
	case ngxside.CodeRedirectOK:
		code := in.External.RedirectStatus
		if code == 0 {
			code = 308
		}
		r.Status, r.Detail = StatusOK, fmt.Sprintf("%d, постоянный", code)
	default:
		r.Status, r.Detail = StatusFail, "HTTP не перенаправляет на HTTPS"
	}
	return r
}

func checkProxyClient(in Input) Result {
	d := ngxside.EvalProxyClientIP(sideInput(in))
	return proxyDecision(in, "proxy_client", "Настоящий адрес клиента", d, func(code string) string {
		switch code {
		case ngxside.CodeClientIPHeadersLost:
			return "X-Forwarded-For не приходит: лимит запросов кода по адресу общий на всех"
		case ngxside.CodeClientIPLoopback:
			return "сервер видит клиента как 127.0.0.1 — лимит кодов общий"
		default:
			return "X-Forwarded-For доходит до Wynd"
		}
	})
}

func checkProxyHeaders(in Input) Result {
	d := ngxside.EvalProxyHeaders(sideInput(in))
	return proxyDecision(in, "proxy_headers", "Протокол", d, func(code string) string {
		if code == ngxside.CodeForwardedProtoOK {
			return "X-Forwarded-Proto: https — ссылки в письмах верные"
		}
		return "ожидается X-Forwarded-Proto: https"
	})
}

func checkProxyBodyLimit(in Input) Result {
	d := ngxside.EvalProxyBodyLimit(sideInput(in))
	return proxyDecision(in, "proxy_body_limit", "Потолок тела запроса", d, func(code string) string {
		if code == ngxside.CodeBodyLimitOK {
			return "лимит достаточен для загрузок"
		}
		return "лимит тела запроса слишком мал — фото вернётся с 413"
	})
}

func checkProxySSE(in Input) Result {
	d := ngxside.EvalProxySSE(sideInput(in))
	return proxyDecision(in, "proxy_sse", "Буферизация", d, func(code string) string {
		if code == ngxside.CodeSSEOK {
			return "выключена, SSE доходит сразу"
		}
		return "SSE буферизуется или обрывается"
	})
}

func checkProxyTimeout(in Input) Result {
	d := ngxside.EvalProxyTimeout(sideInput(in))
	return proxyDecision(in, "proxy_timeout", "Таймаут", d, func(code string) string {
		if code == ngxside.CodeStreamBroken {
			return "прокси обрывает длинную отдачу — загрузка может не дойти"
		}
		sec := in.External.ProxyReadTimeout
		if sec <= 0 {
			sec = proxy.ReadTimeoutSeconds
		}
		return fmt.Sprintf("%d с, длинная загрузка не рвётся", sec)
	})
}

func proxyDecision(in Input, id, title string, d ngxside.Decision, detail func(code string) string) Result {
	r := Result{ID: id, Title: title}
	switch d.Code {
	case ngxside.CodeLoopbackSkip:
		r.Status, r.Detail = StatusNA, "на loopback не применимо"
	case ngxside.CodeNonHTTPSURL:
		r.Status, r.Detail = StatusWarn, "public_url без HTTPS"
	case ngxside.CodeNoReport:
		r.Status, r.Detail = StatusWarn, "ожидается проверка из браузера"
	default:
		switch d.Status {
		case ngxside.StatusPass:
			r.Status = StatusOK
		case ngxside.StatusFail:
			r.Status = StatusFail
		default:
			r.Status = StatusWarn
		}
		r.Detail = detail(d.Code)
	}
	return r
}

// formatGB — «34,9 ГБ», «150 ГБ»: десятичная запятая, без «,0».
func formatGB(n uint64) string {
	s := strings.Replace(fmt.Sprintf("%.1f", bytesToGB(n)), ".", ",", 1)
	return strings.TrimSuffix(s, ",0") + " ГБ"
}

// formatSize — «12 КБ», «2,4 ГБ», «37 ГБ»: единицы, как в «Хранилище» и в
// письмах, чтобы малое занятое не читалось как «0 ГБ».
func formatSize(n int64) string {
	units := []string{"Б", "КБ", "МБ", "ГБ", "ТБ"}
	if n <= 0 {
		return "0 Б"
	}
	v, i := float64(n), 0
	for v >= 1024 && i < len(units)-1 {
		v /= 1024
		i++
	}
	if v >= 10 || i == 0 {
		return fmt.Sprintf("%d %s", int64(math.Round(v)), units[i])
	}
	return strings.Replace(fmt.Sprintf("%.1f %s", v, units[i]), ".", ",", 1)
}

func bytesToGB(n uint64) float64 {
	return float64(n) / (1024 * 1024 * 1024)
}
