package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
	"gitea.mixdep.ru/mix/wynd/internal/push"
)

// Встроенный канал уведомлений (план 76): тот же сигнал, что у Web Push, но
// клиент забирает его сам из журнала сервера. Два режима:
//   - pull — GET /api/v1/notify/pending?since=ID, пачка новых сигналов;
//   - FGS  — GET /api/v1/notify/stream?since=ID, SSE: пачка, затем живые кадры.
//
// Настройки уведомлений проверяются на сервере при рассылке (точки записи в
// журнал), клиент получает только свои сигналы. Курсор — id последнего
// прочитанного сигнала; при первой установке клиент ставит его на текущий
// максимум (GET /api/v1/notify/pending без since отдаёт latest).

// notifyPendingLimit — максимум пачки; остальное заберёт следующий заход.
const notifyPendingLimit = 100

// handleNotifyPending — pull встроенного канала: сигналы аккаунта после
// курсора. since опущен — отдаётся только текущий максимум (первая установка
// ставит на него курсор, без пачки старых).
func (s *Server) handleNotifyPending(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if s.Push == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	sinceRaw := r.URL.Query().Get("since")
	if sinceRaw == "" {
		latest, err := s.Push.LatestSignalID(r.Context(), sess.AccountID)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"latest": latest, "signals": []push.Signal{}})
		return
	}
	since, err := strconv.ParseInt(sinceRaw, 10, 64)
	if err != nil || since < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_since"})
		return
	}
	stored, err := s.Push.SignalsSince(r.Context(), sess.AccountID, since, notifyPendingLimit)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Курсор больше последнего — база восстановлена из бэкапа, старые сигналы
	// не догоняются (как cursor > max_seq у /sync, план 42 BKP-3): клиент
	// получает пустую пачку и максимум, чтобы переставить курсор.
	out := make([]map[string]any, 0, len(stored))
	for _, st := range stored {
		out = append(out, map[string]any{"id": st.ID, "signal": st.Signal})
	}
	writeJSON(w, http.StatusOK, map[string]any{"signals": out})
}

// handleNotifyStream — FGS встроенного канала: SSE-поток сигналов аккаунта.
// Первый кадр hello с максимумом журнала, затем пачка после курсора и живые
// сигналы рамкой event: notify, как у /sync.
func (s *Server) handleNotifyStream(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if s.Push == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "unavailable"})
		return
	}
	since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if err != nil || since < 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_since"})
		return
	}
	latest, err := s.Push.LatestSignalID(r.Context(), sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Курсор больше последнего — база восстановлена из бэкапа: клиент
	// переставляет курсор на максимум, как у /sync (план 42, BKP-3).
	if since > latest {
		since = latest
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, chronicle.ErrInvalid)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	rc := http.NewResponseController(w)
	write := func(format string, args ...any) bool {
		_ = rc.SetWriteDeadline(time.Now().Add(sseWriteDeadline))
		if _, err := fmt.Fprintf(w, format, args...); err != nil {
			return false
		}
		flusher.Flush()
		return true
	}

	if !write("event: hello\ndata: {\"latest\":%d}\n\n", latest) {
		return
	}
	// Пачка после курсора — до подключения к живым сигналам, чтобы ничего
	// не потерялось между чтением журнала и подпиской.
	stored, err := s.Push.SignalsSince(r.Context(), sess.AccountID, since, notifyPendingLimit)
	if err != nil {
		return
	}
	for _, st := range stored {
		data, _ := json.Marshal(st.Signal)
		if !write("event: notify\ndata: {\"id\":%d,\"signal\":%s}\n\n", st.ID, data) {
			return
		}
	}

	// Живые сигналы — тот же канал, что у /sync: сигнал пишется в журнал в
	// точке рассылки, живой кадр только ускоряет доставку.
	notifyCh := make(chan push.Signal, 16)
	s.registerLiveNotify(sess.AccountID, notifyCh)
	defer s.unregisterLiveNotify(sess.AccountID, notifyCh)

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case sig := <-notifyCh:
			data, _ := json.Marshal(sig)
			if !write("event: notify\ndata: {\"signal\":%s}\n\n", data) {
				return
			}
		case <-time.After(sseHeartbeat):
			if !write(":\n\n") {
				return
			}
		}
	}
}
