package api

import (
	"context"
	"log"
	"net/http"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/auth"
	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
	"gitea.mixdep.ru/mix/wynd/internal/push"
)

type notifyPrefsBody struct {
	Posts        *bool   `json:"posts"`
	CommentsMine *bool   `json:"comments_mine"`
	CommentsAll  *bool   `json:"comments_all"`
	Reactions    *bool   `json:"reactions"`
	Events       *bool   `json:"events"`
	MuteUntil    *string `json:"mute_until"`
}

// applyNotifyPrefsBody накладывает присланные поля на текущие настройки.
// Ошибка — только на mute_until: он хранится строкой, и неразобранное
// значение молча означало бы «не заглушено» (аудит 2026-09-22).
func applyNotifyPrefsBody(prefs auth.NotifyPrefs, body notifyPrefsBody) (auth.NotifyPrefs, error) {
	if body.Posts != nil {
		prefs.Posts = *body.Posts
	}
	if body.CommentsMine != nil {
		prefs.CommentsMine = *body.CommentsMine
	}
	if body.CommentsAll != nil {
		prefs.CommentsAll = *body.CommentsAll
	}
	if body.Reactions != nil {
		prefs.Reactions = *body.Reactions
	}
	if body.Events != nil {
		prefs.Events = *body.Events
	}
	if body.MuteUntil != nil {
		if *body.MuteUntil == "" {
			prefs.MuteUntil = nil
		} else {
			t, err := time.Parse(time.RFC3339, *body.MuteUntil)
			if err != nil {
				return prefs, chronicle.ErrInvalid
			}
			v := t.UTC().Format(time.RFC3339)
			prefs.MuteUntil = &v
		}
	}
	prefs.Mentions = true
	return prefs, nil
}

func (s *Server) handleGetAccountNotifyPrefs(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	prefs, err := s.Auth.AccountNotifyPrefs(r.Context(), sess.AccountID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) handleSetAccountNotifyPrefs(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[notifyPrefsBody](w, r)
	if !ok {
		return
	}
	prefs, err := s.Auth.AccountNotifyPrefs(r.Context(), sess.AccountID)
	if err != nil {
		writeError(w, err)
		return
	}
	prefs, err = applyNotifyPrefsBody(prefs, body)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := s.Auth.SaveAccountNotifyPrefs(r.Context(), sess.AccountID, prefs); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) handleGetCircleNotifyPrefs(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	circleID := r.PathValue("circle_id")
	prefs, err := s.Auth.CircleNotifyPrefs(r.Context(), sess.AccountID, circleID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) handleSetCircleNotifyPrefs(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	circleID := r.PathValue("circle_id")
	// Строка настроек заводится только для своего круга: иначе участник
	// насыпал строк по произвольным circle_id (аудит 2026-09-22).
	if err := s.Chronicle.RequireReader(r.Context(), circleID, sess.AccountID); err != nil {
		writeDomainError(w, err)
		return
	}
	body, ok := bindJSON[notifyPrefsBody](w, r)
	if !ok {
		return
	}
	base, err := s.Auth.AccountNotifyPrefs(r.Context(), sess.AccountID)
	if err != nil {
		writeError(w, err)
		return
	}
	prefs, err := s.Auth.CircleNotifyPrefs(r.Context(), sess.AccountID, circleID)
	if err != nil {
		writeError(w, err)
		return
	}
	prefs, err = applyNotifyPrefsBody(prefs, body)
	if err != nil {
		writeError(w, err)
		return
	}
	if err := s.Auth.SaveCircleNotifyPrefs(r.Context(), sess.AccountID, circleID, prefs, base); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

// notifyBudget — потолок на весь цикл рассылки одного сигнала. Раньше это были
// 10 с на всех адресатов при последовательной доставке: один молчащий
// endpoint глушил уведомления остальным (аудит 2026-09-22). Срок на одну
// доставку — deliverTimeout в push.deliver.
const notifyBudget = 2 * time.Minute

// registerLiveNotify — поток /sync аккаунта слушает живые сигналы
// уведомлений; unregisterLiveNotify — при выходе из потока (план 66).
func (s *Server) registerLiveNotify(accountID string, ch chan push.Signal) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	set, ok := s.liveNotify[accountID]
	if !ok {
		set = make(map[chan push.Signal]struct{})
		s.liveNotify[accountID] = set
	}
	set[ch] = struct{}{}
}

func (s *Server) unregisterLiveNotify(accountID string, ch chan push.Signal) {
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	set, ok := s.liveNotify[accountID]
	if !ok {
		return
	}
	delete(set, ch)
	if len(set) == 0 {
		delete(s.liveNotify, accountID)
	}
}

// liveSignal — тот же сигнал живому потоку аккаунта. Не блокирует и не ждёт:
// слушателей нет (браузер без окна, поток закрылся) — сигнал пропадает, как
// пуш без подписок. Буфер канала гасит короткую пачку, переполнение — тоже.
func (s *Server) liveSignal(accountID string, sig push.Signal) {
	if s == nil || accountID == "" {
		return
	}
	s.liveMu.Lock()
	defer s.liveMu.Unlock()
	for ch := range s.liveNotify[accountID] {
		select {
		case ch <- sig:
		default:
		}
	}
}

// recordSignal пишет сигнал в журнал встроенного канала (план 76) — рядом с
// живой лентой и доставкой, но независимо от них: журнал ведётся и без
// VAPID-ключей, и без подписок, чтобы встроенный клиент забирал сигналы сам.
// Ошибку только журналируем: недоставка одного сигнала не валит рассылку.
func (s *Server) recordSignal(ctx context.Context, accountID string, sig push.Signal) {
	if s == nil || s.Push == nil || accountID == "" {
		return
	}
	if _, err := s.Push.AppendSignal(ctx, accountID, sig, time.Now()); err != nil {
		log.Printf("recordSignal %s: %v", accountID, err)
	}
}

// pushSignal — тот же сигнал, но заголовок уведомления это имя круга.
// Текст журнала по-прежнему не уходит в push-сервис.
// postID — у комментария и реакции: пуш открывает саму запись.
func (s *Server) pushSignal(ctx context.Context, circleID, signalType string, postID ...string) push.Signal {
	sig := push.Signal{CircleID: circleID, Type: signalType, Count: 1}
	if len(postID) > 0 {
		sig.PostID = postID[0]
	}
	if s == nil || s.Chronicle == nil || circleID == "" {
		return sig
	}
	name, err := s.Chronicle.CircleName(ctx, circleID)
	if err != nil {
		log.Printf("push title %s: %v", circleID, err)
		return sig
	}
	sig.Title = name
	return sig
}

func (s *Server) notifyAccounts(circleID, actorAccountID, signalType string, accountIDs []string) {
	if s == nil || s.Push == nil || len(accountIDs) == 0 {
		return
	}
	s.notifyWG.Add(1)
	go func() {
		defer s.notifyWG.Done()
		ctx, cancel := context.WithTimeout(context.Background(), notifyBudget)
		defer cancel()
		now := time.Now().UTC()
		for _, accountID := range accountIDs {
			if accountID == "" || accountID == actorAccountID {
				continue
			}
			prefs, err := s.Auth.CircleNotifyPrefs(ctx, accountID, circleID)
			if err != nil {
				log.Printf("notifyAccounts: prefs %s/%s: %v", accountID, circleID, err)
				continue
			}
			if !auth.NotifyPrefAllows(prefs, signalType, now) {
				continue
			}
			sig := s.pushSignal(ctx, circleID, signalType)
			s.recordSignal(ctx, accountID, sig)
			s.liveSignal(accountID, sig)
			if err := s.Push.SendSignal(ctx, accountID, sig); err != nil {
				log.Printf("notifyAccounts: push %s/%s: %v", accountID, circleID, err)
			}
		}
	}()
}

func (s *Server) notifyMemberInvited(circleID, targetAccountID string) {
	if s == nil || s.Push == nil || targetAccountID == "" {
		return
	}
	s.notifyWG.Add(1)
	go func() {
		defer s.notifyWG.Done()
		ctx, cancel := context.WithTimeout(context.Background(), notifyBudget)
		defer cancel()
		now := time.Now().UTC()
		prefs, err := s.Auth.AccountNotifyPrefs(ctx, targetAccountID)
		if err != nil {
			log.Printf("notifyMemberInvited: prefs %s: %v", targetAccountID, err)
			return
		}
		if !auth.NotifyPrefAllows(prefs, "invite", now) {
			return
		}
		sig := s.pushSignal(ctx, circleID, "invite")
		s.recordSignal(ctx, targetAccountID, sig)
		s.liveSignal(targetAccountID, sig)
		if err := s.Push.SendSignal(ctx, targetAccountID, sig); err != nil {
			log.Printf("notifyMemberInvited: push %s: %v", targetAccountID, err)
		}
	}()
}

func (s *Server) notifyCircle(circleID, actorAccountID, signalType string) {
	s.notifyCirclePost(circleID, actorAccountID, signalType, "")
}

// notifyCirclePost — то же, что notifyCircle, но пуш ведёт в запись postID.
func (s *Server) notifyCirclePost(circleID, actorAccountID, signalType, postID string) {
	if s == nil || s.Push == nil {
		return
	}
	s.notifyWG.Add(1)
	go func() {
		defer s.notifyWG.Done()
		ctx, cancel := context.WithTimeout(context.Background(), notifyBudget)
		defer cancel()
		now := time.Now().UTC()
		ids, err := s.Chronicle.CircleMemberAccountIDs(ctx, circleID)
		if err != nil {
			log.Printf("notifyCircle: members %s: %v", circleID, err)
			return
		}
		for _, accountID := range ids {
			if accountID == actorAccountID {
				continue
			}
			prefs, err := s.Auth.CircleNotifyPrefs(ctx, accountID, circleID)
			if err != nil {
				log.Printf("notifyCircle: prefs %s/%s: %v", accountID, circleID, err)
				continue
			}
			if !auth.NotifyPrefAllows(prefs, signalType, now) {
				continue
			}
			sig := s.pushSignal(ctx, circleID, signalType, postID)
			s.recordSignal(ctx, accountID, sig)
			s.liveSignal(accountID, sig)
			if err := s.Push.SendSignal(ctx, accountID, sig); err != nil {
				log.Printf("notifyCircle: push %s/%s: %v", accountID, circleID, err)
			}
		}
	}()
}

func (s *Server) notifyComment(circleID, actorAccountID, postID string) {
	if s == nil || s.Push == nil {
		return
	}
	s.notifyWG.Add(1)
	go func() {
		defer s.notifyWG.Done()
		ctx, cancel := context.WithTimeout(context.Background(), notifyBudget)
		defer cancel()
		now := time.Now().UTC()
		postAuthorID, err := s.Chronicle.PostAuthorAccountID(ctx, circleID, postID)
		if err != nil {
			log.Printf("notifyComment: author %s/%s: %v", circleID, postID, err)
			return
		}
		ids, err := s.Chronicle.CircleMemberAccountIDs(ctx, circleID)
		if err != nil {
			log.Printf("notifyComment: members %s: %v", circleID, err)
			return
		}
		for _, accountID := range ids {
			if accountID == actorAccountID {
				continue
			}
			prefs, err := s.Auth.CircleNotifyPrefs(ctx, accountID, circleID)
			if err != nil {
				log.Printf("notifyComment: prefs %s/%s: %v", accountID, circleID, err)
				continue
			}
			if !auth.NotifyCommentAllows(prefs, accountID == postAuthorID, now) {
				continue
			}
			sig := s.pushSignal(ctx, circleID, "comment", postID)
			s.recordSignal(ctx, accountID, sig)
			s.liveSignal(accountID, sig)
			if err := s.Push.SendSignal(ctx, accountID, sig); err != nil {
				log.Printf("notifyComment: push %s/%s: %v", accountID, circleID, err)
			}
		}
	}()
}

type pushSubscribeBody struct {
	Endpoint string `json:"endpoint"`
	P256dh   string `json:"p256dh"`
	Auth     string `json:"auth"`
}

func (s *Server) handlePushSubscribe(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[pushSubscribeBody](w, r)
	if !ok {
		return
	}
	if err := s.Push.EnsureKeys(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	if err := s.Push.Subscribe(r.Context(), push.SubscribeInput{
		AccountID: sess.AccountID,
		Endpoint:  body.Endpoint,
		P256dh:    body.P256dh,
		Auth:      body.Auth,
		UserAgent: r.UserAgent(),
		Now:       time.Now().UTC(),
	}); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handlePushUnsubscribe(w http.ResponseWriter, r *http.Request) {
	sess, ok := requireSession(w, r)
	if !ok {
		return
	}
	body, ok := bindJSON[pushSubscribeBody](w, r)
	if !ok {
		return
	}
	if err := s.Push.Unsubscribe(r.Context(), sess.AccountID, body.Endpoint); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}
