package api

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"time"
)

// Фоновая сборка задачи оживления (C253). В отличие от старого POST /revive,
// работа идёт в context.Background() со своим сроком и не обрывается закрытием
// вкладки или уходом клиента с экрана.

const defaultReviveTimeout = 30 * time.Minute

func (s *Server) reviveTimeout() time.Duration {
	if s.ReviveTimeout > 0 {
		return s.ReviveTimeout
	}
	return defaultReviveTimeout
}

// ResumeReviveTasks — при запуске сервера: сборки, прерванные остановкой,
// продолжаются. Если круг уже успел вставиться (circle_id в той же транзакции),
// просто закрываем карточку, второй круг не создаём.
func (s *Server) ResumeReviveTasks(ctx context.Context) {
	tasks, err := s.Chronicle.CollectingReviveTasks(ctx)
	if err != nil {
		log.Printf("revive tasks resume: %v", err)
		return
	}
	for _, t := range tasks {
		if t.CircleID != "" {
			if err := s.Chronicle.MarkReviveTaskAlreadyDone(ctx, t.ID); err != nil {
				log.Printf("revive task %s close after crash: %v", t.ID, err)
			}
			continue
		}
		s.runReviveTask(t.ID)
	}
}

// runReviveTask запускает воркер задачи, если он ещё не идёт в этом процессе.
func (s *Server) runReviveTask(id string) {
	if _, loaded := s.reviveRuns.LoadOrStore(id, struct{}{}); loaded {
		return
	}
	go func() {
		defer s.reviveRuns.Delete(id)
		ctx, cancel := context.WithTimeout(context.Background(), s.reviveTimeout())
		defer cancel()
		s.runReviveTaskBody(ctx, id)
	}()
}

func (s *Server) runReviveTaskBody(ctx context.Context, id string) (err error) {
	// Повреждённый архив не должен ронять сервер и оставлять карточку вечной сборкой.
	defer func() {
		if r := recover(); r != nil {
			log.Printf("revive task %s panic recovered", id)
			err = &reviveError{code: "archive_invalid"}
		}
		if err != nil {
			code := "failed"
			var re *reviveError
			if errors.As(err, &re) {
				code = re.code
			}
			if ferr := s.Chronicle.FailReviveTask(context.Background(), id, code); ferr != nil {
				log.Printf("revive task %s fail write: %v", id, ferr)
			}
		}
	}()

	t, err := s.Chronicle.GetReviveTaskInternal(ctx, id)
	if err != nil {
		return err
	}
	if t.Status != "collecting" {
		return nil
	}
	var body reviveBody
	if err := json.Unmarshal([]byte(t.PayloadJSON), &body); err != nil {
		return &reviveError{code: "archive_invalid"}
	}
	tables, newMember, greeting, err := body.convertForRevive()
	if err != nil {
		return err
	}
	out, err := s.reviveFromTables(ctx, reviveRequest{
		TaskID:        t.ID,
		NewMember:     newMember,
		Greeting:      greeting,
		GreetingDay:   entryDayOf(body.NewMember),
		AccountID:     t.AccountID,
		FormatVersion: body.Manifest.FormatVersion,
		SchemaVersion: body.Manifest.SchemaVersion,
		Posts:         body.Manifest.Posts,
		Tables:        tables,
		BlobMap:       body.BlobMap,
		SendInvites:   body.SendInvites,
	})
	if err != nil {
		log.Printf("revive task %s failed: %v", id, err)
		return err
	}
	if err := s.Chronicle.CompleteReviveTask(ctx, id, out.Posts, out.Names, out.Bytes, out.Verified, out.Invited, out.NotJoined, out.AlreadyHere); err != nil {
		return err
	}
	return nil
}
