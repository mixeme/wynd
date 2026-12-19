package api

import (
	"context"
	"log"
	"net/http"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

func (s *Server) handleCircleMembers(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	members, err := s.Chronicle.ListMembers(r.Context(), circleID, sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// account_id — учётка на сервере, а не лицо в круге: обычному участнику
	// она не нужна, а связывать лица в разных кругах по ней он не должен
	// (аудит 2026-09-22). Владельцу и тем, кто правит настройки, она нужна
	// для передачи владения, исключения и прав.
	showAccounts := false
	for _, m := range members {
		if m.AccountID == sess.AccountID && (m.IsOwner || m.CanSettings) {
			showAccounts = true
			break
		}
	}
	arrived := ""
	out := make([]map[string]any, len(members))
	for i, m := range members {
		out[i] = map[string]any{
			"identity_id":  m.IdentityID,
			"name":         m.Name,
			"status":       string(m.Status),
			"can_settings": m.CanSettings,
			"is_owner":     m.IsOwner,
			"joined_at":    m.JoinedAt.UTC().Format(time.RFC3339),
			"can_read":     m.CanRead,
			"can_write":    m.CanWrite,
		}
		if m.AvatarBlobID != "" {
			out[i]["avatar_blob_id"] = m.AvatarBlobID
		}
		if m.NotJoined {
			out[i]["not_joined"] = true
			// «Ещё не вошли» (6.6): после переноса или после оживления.
			if arrived == "" {
				arrived, _ = s.Chronicle.CircleArrivedKind(r.Context(), circleID)
			}
			if arrived != "" {
				out[i]["arrived"] = arrived
			}
		}
		if showAccounts {
			out[i]["account_id"] = m.AccountID
			if m.LeftLine != "" {
				out[i]["left_line"] = m.LeftLine
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"members": out})
}

// handleInviteWaiting — «Позвать всех письмом» и «позвать одного» (6.6):
// письмо тем, кто приехал с кругом и на этом сервере ещё не входил. Почты
// владелец не видит — письма шлёт сервер.
func (s *Server) handleInviteWaiting(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	if err := s.Chronicle.RequireOwner(r.Context(), circleID, sess.AccountID); err != nil {
		writeDomainError(w, err)
		return
	}
	body, ok := bindJSON[struct {
		IdentityID string `json:"identity_id"`
	}](w, r)
	if !ok {
		return
	}
	members, err := s.Chronicle.ListMembers(r.Context(), circleID, sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	var ids []string
	for _, m := range members {
		if m.NotJoined && m.Status == chronicle.StatusActive && (body.IdentityID == "" || body.IdentityID == m.IdentityID) {
			ids = append(ids, m.AccountID)
		}
	}
	writeJSON(w, http.StatusOK, map[string]int{"invited": s.inviteNotJoined(circleID, sess.AccountID, ids)})
}

type patchCircleBody struct {
	Name              *string `json:"name"`
	EditWindowSec     *int64  `json:"edit_window_sec"`
	Color             *string `json:"color"`
	InviteWho         *string `json:"invite_who"`
	InviteKindDefault *string `json:"invite_kind_default"`
	AvatarBlobID      *string `json:"avatar_blob_id"`
}

func (s *Server) handlePatchCircle(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[patchCircleBody](w, r)
	if !ok {
		return
	}
	// Один вызов домена: значения проверяются до первой записи, изменения
	// применяются одной транзакцией (QLT-3).
	if body.AvatarBlobID != nil && *body.AvatarBlobID != "" {
		if err := s.Blobs.ValidateOwnedComplete(r.Context(), sess.AccountID, []string{*body.AvatarBlobID}); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	in := chronicle.PatchCircleInput{
		Name:              body.Name,
		Color:             body.Color,
		InviteWho:         body.InviteWho,
		InviteKindDefault: body.InviteKindDefault,
		AvatarBlobID:      body.AvatarBlobID,
	}
	if body.EditWindowSec != nil {
		in.EditWindow = &chronicle.EditWindow{Seconds: body.EditWindowSec}
	}
	if err := s.Chronicle.PatchCircle(r.Context(), circleID, sess.AccountID, in, time.Now().UTC()); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type updateIdentityBody struct {
	Name         *string `json:"name"`
	AvatarBlobID *string `json:"avatar_blob_id"`
	Gender       *string `json:"gender"`
}

type sharePlaceBody struct {
	SharePlace *bool `json:"share_place"`
}

// handleSetSharePlace — «Место со снимков» участника в круге (6.1). Одна
// настройка на все устройства: в 0.12.0 она жила в браузере и терялась на
// втором телефоне.
func (s *Server) handleSetSharePlace(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[sharePlaceBody](w, r)
	if !ok {
		return
	}
	if body.SharePlace == nil {
		writeDomainError(w, chronicle.ErrInvalid)
		return
	}
	if err := s.Chronicle.SetSharePlace(r.Context(), circleID, sess.AccountID, *body.SharePlace, time.Now().UTC()); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"share_place": *body.SharePlace})
}

func (s *Server) handleUpdateIdentity(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[updateIdentityBody](w, r)
	if !ok {
		return
	}
	if body.AvatarBlobID != nil && *body.AvatarBlobID != "" {
		if err := s.Blobs.ValidateOwnedComplete(r.Context(), sess.AccountID, []string{*body.AvatarBlobID}); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	in := chronicle.UpdateIdentityInput{Name: body.Name, AvatarBlobID: body.AvatarBlobID}
	if body.Gender != nil {
		g, err := chronicle.ParseGender(*body.Gender)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		in.Gender = &g
	}
	announced, err := s.Chronicle.UpdateIdentity(r.Context(), circleID, sess.AccountID, in, time.Now().UTC())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Новое фото — событие круга: уведомляем, если строка в ленту записана
	// (имя и пол строки не дают). Право на уведомление решает «События круга».
	if announced {
		s.notifyCircle(circleID, sess.AccountID, "event")
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// handleIdentityProfile — профиль участника для оверлейной карточки:
// имя, фото, обложка, почта, дата вступления, число и дата последней записи.
func (s *Server) handleIdentityProfile(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	identityID := r.PathValue("identity_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	profile, err := s.Chronicle.MemberProfile(r.Context(), circleID, sess.AccountID, identityID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"profile": profile})
}

// handleSetIdentityCover ставит/снимает личную обложку участника в круге.
func (s *Server) handleSetIdentityCover(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[struct {
		CoverBlobID string `json:"cover_blob_id"`
	}](w, r)
	if !ok {
		return
	}
	if body.CoverBlobID != "" {
		if err := s.Blobs.ValidateOwnedComplete(r.Context(), sess.AccountID, []string{body.CoverBlobID}); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	now := time.Now().UTC()
	if err := s.Chronicle.SetIdentityCover(r.Context(), circleID, sess.AccountID, body.CoverBlobID, now); err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type setMemberBody struct {
	CanSettings bool `json:"can_settings"`
}

func (s *Server) handleSetMember(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	targetID := r.PathValue("account_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[setMemberBody](w, r)
	if !ok {
		return
	}
	err := s.Chronicle.SetMemberCanSettings(r.Context(), circleID, sess.AccountID, targetID, body.CanSettings, time.Now().UTC())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleIdentityHistory(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	mem, err := s.Chronicle.MembershipForAccount(r.Context(), circleID, sess.AccountID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	names, err := s.Chronicle.ListIdentityNames(r.Context(), mem.IdentityID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	out := make([]map[string]any, len(names))
	for i, n := range names {
		out[i] = map[string]any{
			"name":         n.Name,
			"effective_at": n.EffectiveAt.UTC().Format(time.RFC3339),
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"names":  out,
		"gender": string(s.Chronicle.IdentityGender(r.Context(), mem.IdentityID)),
	})
}

type transferOwnerBody struct {
	TransferPast      bool   `json:"transfer_past"`
	NewOwnerAccountID string `json:"new_owner_account_id"`
}

func (s *Server) handleTransferOwnership(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[transferOwnerBody](w, r)
	if !ok {
		return
	}
	if s.refuseWhileMoving(w, r, circleID) {
		return
	}
	err := s.Chronicle.TransferOwnership(r.Context(), circleID, sess.AccountID, body.NewOwnerAccountID, time.Now().UTC(), body.TransferPast)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	if ids, err := s.Chronicle.OwnershipRevokedArchiveIDs(r.Context(), circleID); err == nil {
		for _, id := range ids {
			if cancel, ok := s.fullBuilds.Load(id); ok {
				cancel.(context.CancelFunc)()
			}
			s.deleteFullArchiveFiles(id)
		}
	} else {
		log.Printf("transfer %s: clean revoked archives: %v", circleID, err)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type excludeMemberBody struct {
	AccountID string `json:"account_id"`
}

func (s *Server) handleExcludeMember(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[excludeMemberBody](w, r)
	if !ok {
		return
	}
	now := time.Now().UTC()
	err := s.Chronicle.Exclude(r.Context(), circleID, sess.AccountID, body.AccountID, now)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	// Исключённый не оставляет живой ссылки в круг: по ней человек вошёл бы
	// уже без пригласившего (аудит 2026-09-22, SEC-9).
	if err := s.Auth.RevokeCircleInvitesBy(r.Context(), circleID, body.AccountID, now); err != nil {
		log.Printf("excludeMember: revoke invites %s/%s: %v", circleID, body.AccountID, err)
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

type deleteCircleBody struct {
	Name string `json:"name"`
}

func (s *Server) handleDeleteCircle(w http.ResponseWriter, r *http.Request) {
	circleID := r.PathValue("circle_id")
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[deleteCircleBody](w, r)
	if !ok {
		return
	}
	if s.refuseWhileMoving(w, r, circleID) {
		return
	}
	// Полные архивы круга уходят вместе с ним: строки — каскадом, файлы и
	// идущие сборки — здесь (план 51).
	archives, err := s.Chronicle.FullArchivesWithFiles(r.Context(), circleID)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	blobIDs, err := s.Chronicle.DeleteCircle(r.Context(), circleID, sess.AccountID, body.Name, time.Now().UTC())
	if err != nil {
		writeDomainError(w, err)
		return
	}
	for _, a := range archives {
		if cancel, ok := s.fullBuilds.Load(a.ID); ok {
			cancel.(context.CancelFunc)()
		}
		s.deleteFullArchiveFiles(a.ID)
	}
	// Файлы освобождаются после коммита; их судьба не меняет ответ (BLB-4).
	if s.Blobs != nil {
		if err := s.Blobs.ReleaseBlobs(r.Context(), blobIDs); err != nil {
			log.Printf("delete circle %s: release blobs: %v", circleID, err)
		}
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
