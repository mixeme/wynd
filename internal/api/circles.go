package api

import (
	"errors"
	"log"
	"net/http"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/auth"
	"gitea.mixdep.ru/mix/wynd/internal/blob"
	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

func (s *Server) handleListCircles(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	circles, err := s.Chronicle.ListAccountCircles(r.Context(), sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Раскладка улочки (A2): закрепления и группы учётки на этом сервере.
	pins, err := s.Chronicle.AccountPins(r.Context(), sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	groups, err := s.Chronicle.AccountGroups(r.Context(), sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]map[string]any, len(circles))
	for i, c := range circles {
		item := map[string]any{
			"id":            c.ID,
			"name":          c.Name,
			"color":         c.Color,
			"status":        string(c.Status),
			"unread":        c.Unread,
			"last_read_seq": c.LastReadSeq,
		}
		if c.AvatarBlobID != "" {
			item["circle_avatar_blob_id"] = c.AvatarBlobID
		}
		if c.LastSummary != "" && c.LastAt != nil {
			item["last_summary"] = c.LastSummary
			item["last_at"] = c.LastAt.UTC().Format(time.RFC3339)
		}
		if banner, err := s.archiveCycleJSON(r.Context(), c.ID, sess.AccountID); err == nil && banner != nil {
			item["archive_cycle"] = banner
		}
		if at, ok := pins[c.ID]; ok {
			item["pinned_at"] = at.UTC().Format(time.RFC3339Nano)
		}
		// Новые отклики (3.17): число на вкладке, точка на улочке.
		if n, err := s.Chronicle.UnreadResponses(r.Context(), c.ID, sess.AccountID); err == nil {
			item["responses_unread"] = n
		}
		// Места нет (C42, кадры 3.10, 3.11): вместо строки ввода — полоса,
		// которая называет, кто может помочь.
		if c.Status == chronicle.StatusActive {
			s.addSpaceFull(r, item, c.ID, sess.AccountID)
		}
		// Круг уходит с сервера (2.5): строка вместо последней записи.
		s.addFrozen(r, item, c.ID, sess.AccountID)
		out[i] = item
	}
	groupsOut := make([]map[string]any, len(groups))
	for i, g := range groups {
		groupsOut[i] = map[string]any{"name": g.Name, "circle_ids": g.CircleIDs}
	}
	writeJSON(w, http.StatusOK, map[string]any{"circles": out, "groups": groupsOut})
}

type createCircleBody struct {
	Name          string  `json:"name"`
	OwnerName     string  `json:"owner_name"`
	OwnerGender   string  `json:"owner_gender"`
	EditWindowSec *int64  `json:"edit_window_sec"`
	Color         *string `json:"color"`
}

func (s *Server) handleCreateCircle(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[createCircleBody](w, r)
	if !ok {
		return
	}
	window := chronicle.UnlimitedWindow()
	if body.EditWindowSec != nil {
		// Та же проверка, что и в PatchCircle: отрицательное окно правок
		// круга — invalid. При создании её не было (аудит 2026-09-22).
		if *body.EditWindowSec < 0 {
			writeError(w, chronicle.ErrInvalid)
			return
		}
		window = chronicle.EditWindow{Seconds: body.EditWindowSec}
	}
	color := "ochre"
	if body.Color != nil {
		color = *body.Color
	}
	ownerGender, err := chronicle.ParseGender(body.OwnerGender)
	if err != nil {
		writeError(w, err)
		return
	}
	circle, _, _, err := s.Chronicle.CreateCircle(r.Context(), chronicle.CreateCircleInput{
		Name: body.Name, OwnerAccountID: sess.AccountID, OwnerName: body.OwnerName,
		OwnerGender: ownerGender, Color: color, EditWindow: window, Now: time.Now().UTC(),
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id": circle.ID, "name": circle.Name, "color": circle.Color,
	})
}

type createCircleInviteBody struct {
	Kind    string `json:"kind"`
	MaxUses int    `json:"max_uses"`
	TTLSec  int    `json:"ttl_sec"`
}

func (s *Server) handleCreateCircleInvite(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if err := s.Chronicle.RequireCanInvite(r.Context(), circleID, sess.AccountID); err != nil {
		writeDomainError(w, err)
		return
	}
	body, ok := bindJSON[createCircleInviteBody](w, r)
	if !ok {
		return
	}
	kind := auth.InviteSingle
	if body.Kind == "multi" {
		kind = auth.InviteMulti
	}
	if kind == auth.InviteMulti {
		settings, err := s.Chronicle.GetInviteSettings(r.Context(), circleID)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		if settings.InviteKindDefault == "single" {
			writeDomainError(w, chronicle.ErrInvalid)
			return
		}
	}
	maxUses := body.MaxUses
	if maxUses < 1 {
		maxUses = 1
	}
	ttl := 3 * 24 * time.Hour
	if body.TTLSec > 0 {
		ttl = time.Duration(body.TTLSec) * time.Second
	}
	inv, err := s.Auth.CreateInvite(r.Context(), auth.CreateInviteInput{
		CircleID: circleID, Kind: kind, MaxUses: maxUses, TTL: ttl,
		CreatedByAccountID: sess.AccountID, Now: time.Now().UTC(),
	})
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"id":         inv.ID,
		"token":      inv.Token,
		"expires_at": inv.ExpiresAt.UTC().Format(time.RFC3339),
		"max_uses":   inv.MaxUses,
	})
}

func (s *Server) handleListCircleInvites(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if err := s.Chronicle.RequireCanInvite(r.Context(), circleID, sess.AccountID); err != nil {
		writeDomainError(w, err)
		return
	}
	invites, err := s.Auth.ListCircleInvites(r.Context(), circleID, time.Now().UTC())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"invites": invites})
}

func (s *Server) handleRevokeCircleInvite(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	inviteID := r.PathValue("id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if err := s.Chronicle.RequireCanInvite(r.Context(), circleID, sess.AccountID); err != nil {
		writeDomainError(w, err)
		return
	}
	if err := s.Auth.RevokeCircleInvite(r.Context(), circleID, inviteID); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type leaveCircleBody struct {
	RetainAccess bool `json:"retain_access"`
}

func (s *Server) handleLeaveCircle(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	var body leaveCircleBody
	if r.ContentLength != 0 {
		if err := readJSON(r, &body); err != nil {
			writeError(w, err)
			return
		}
	}
	now := time.Now().UTC()
	var err error
	if body.RetainAccess {
		err = s.Chronicle.LeaveWithAccess(r.Context(), circleID, sess.AccountID, now)
	} else {
		err = s.Chronicle.Leave(r.Context(), circleID, sess.AccountID, now)
	}
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Ушедший не оставляет живой ссылки в круг (SEC-9).
	if err := s.Auth.RevokeCircleInvitesBy(r.Context(), circleID, sess.AccountID, now); err != nil {
		log.Printf("leaveCircle: revoke invites %s/%s: %v", circleID, sess.AccountID, err)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type readCursorBody struct {
	Seq int64 `json:"seq"`
}

func (s *Server) handleSetReadCursor(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[readCursorBody](w, r)
	if !ok {
		return
	}
	err := s.Chronicle.SetReadCursor(r.Context(), sess.AccountID, circleID, body.Seq, time.Now().UTC())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// addSpaceFull ставит space_full: "circle" — упёрлась квота круга, "server" —
// потолок сервера; при "circle" — кто владелец и не вы ли это.
// addFrozen — круг замер под полный архив с удалением (3.16, 2.5): когда и
// чьим решением.
func (s *Server) addFrozen(r *http.Request, item map[string]any, circleID, accountID string) {
	frozen, err := s.Chronicle.CircleFrozenAt(r.Context(), circleID)
	if err != nil || frozen == nil {
		return
	}
	item["frozen_at"] = frozen.UTC().Format(time.RFC3339)
	if name, err := s.Chronicle.OwnerName(r.Context(), circleID); err == nil {
		item["owner_name"] = name
	}
	if owner, err := s.Chronicle.CircleOwnerAccount(r.Context(), circleID); err == nil {
		item["you_own"] = owner == accountID
	}
	// Замер под перенос (план 53): переезжает (3.14) или уже принят новым
	// сервером (3.15, 2.4) — тогда с его адресом и почтой, которой входить.
	if m, err := s.Chronicle.LiveMove(r.Context(), circleID); err == nil && m != nil {
		move := map[string]any{"status": m.Status}
		if m.Status == chronicle.MoveAccepted {
			move["dest_url"] = m.DestURL
			move["dest_name"] = m.DestName
		}
		if email, err := s.Chronicle.AccountEmail(r.Context(), accountID); err == nil {
			move["email"] = email
		}
		item["move"] = move
	}
}

func (s *Server) addSpaceFull(r *http.Request, item map[string]any, circleID, accountID string) {
	err := s.Blobs.CheckWriteQuota(r.Context(), circleID, 1)
	switch {
	case err == nil:
		return
	case errors.Is(err, blob.ErrInstanceQuotaExceeded):
		item["space_full"] = "server"
	case errors.Is(err, blob.ErrQuotaExceeded):
		item["space_full"] = "circle"
		if owner, err := s.Chronicle.CircleOwnerAccount(r.Context(), circleID); err == nil {
			item["you_own"] = owner == accountID
		}
		if name, err := s.Chronicle.OwnerName(r.Context(), circleID); err == nil {
			item["owner_name"] = name
		}
	default:
		log.Printf("circles: space of %s: %v", circleID, err)
	}
}
