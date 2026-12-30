package api

import (
	"encoding/json"
	"net/http"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

// Серверные задачи оживления из архива (C253): просьба места и заливка файлов —
// с устройства, сборка круга из таблиц и залитых блобов — фоновым воркером на
// сервере. Карточки на «Принять круг» читают эти задачи и их итог.

func reviveTaskJSON(t chronicle.ReviveTask) map[string]any {
	uploaded := t.UploadedBytes
	if t.Status == chronicle.ReviveTaskCollecting || t.Status == chronicle.ReviveTaskDone {
		uploaded = t.TotalBytes
	}
	if uploaded < 0 {
		uploaded = 0
	}
	if t.TotalBytes > 0 && uploaded > t.TotalBytes {
		uploaded = t.TotalBytes
	}
	out := map[string]any{
		"id":             t.ID,
		"status":         t.Status,
		"circle_name":    t.CircleName,
		"total_bytes":    t.TotalBytes,
		"uploaded_bytes": uploaded,
		"created_at":     t.CreatedAt.UTC().Format(time.RFC3339),
	}
	if t.CircleColor != "" {
		out["circle_color"] = t.CircleColor
	}
	if t.Error != "" {
		out["error"] = t.Error
	}
	if t.Status == chronicle.ReviveTaskDone && t.CircleID != "" {
		out["result"] = map[string]any{
			"circle_id":    t.CircleID,
			"posts":        t.ResultPosts,
			"names":        t.ResultNames,
			"bytes":        t.ResultBytes,
			"verified":     t.ResultVerified,
			"invited":      t.ResultInvited,
			"not_joined":   t.ResultNotJoined,
			"already_here": t.ResultAlreadyHere,
		}
	}
	return out
}

func (s *Server) handleListReviveTasks(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	tasks, err := s.Chronicle.ListReviveTasks(r.Context(), sess.AccountID)
	if err != nil {
		writeError(w, err)
		return
	}
	out := make([]map[string]any, 0, len(tasks))
	for _, t := range tasks {
		out = append(out, reviveTaskJSON(t))
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": out})
}

func (s *Server) handleCreateReviveTask(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[struct {
		CircleName   string `json:"circle_name"`
		CircleColor  string `json:"circle_color"`
		TotalBytes   int64  `json:"total_bytes"`
		OperationKey string `json:"operation_key"`
	}](w, r)
	if !ok {
		return
	}
	t, err := s.Chronicle.CreateReviveTask(r.Context(), sess.AccountID, body.CircleName, body.CircleColor, body.TotalBytes, body.OperationKey)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, reviveTaskJSON(t))
}

// handleStartReviveTask — все файлы на сервере: сохраняем таблицы и карту
// блобов в задаче, переводим её в collecting и запускаем фоновую сборку. Ответ
// уходит сразу, не дожидаясь вставки круга и сверки гигабайтных файлов.
func (s *Server) handleStartReviveTask(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	existing, err := s.Chronicle.GetReviveTask(r.Context(), id, sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	var body reviveBody
	if err := readJSON(r, &body); err != nil {
		writeError(w, err)
		return
	}
	if _, _, _, err := body.convertForRevive(); err != nil {
		writeDomainError(w, err)
		return
	}
	payload, err := json.Marshal(body)
	if err != nil {
		writeError(w, err)
		return
	}
	if existing.Status == chronicle.ReviveTaskCollecting || existing.Status == chronicle.ReviveTaskDone {
		writeJSON(w, http.StatusOK, reviveTaskJSON(existing))
		return
	}
	t, started, err := s.Chronicle.StartReviveTask(r.Context(), id, sess.AccountID, string(payload))
	if err != nil {
		writeDomainError(w, err)
		return
	}
	if started {
		s.runReviveTask(t.ID)
	}
	writeJSON(w, http.StatusOK, reviveTaskJSON(t))
}
