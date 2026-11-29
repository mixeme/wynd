package chronicle_test

import (
	"errors"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

// C177: начало и отмена переноса и оживление круга требуют владельца в самих
// методах, а не только в обработчике: участник получает отказ.
func TestMoveAndUnfreezeRequireOwner(t *testing.T) {
	e := newTestEnv(t)
	for _, id := range []string{"a", "b"} {
		e.seedAccount(id)
	}
	circle := e.createCircle("a", "Аня", chronicle.UnlimitedWindow())
	e.join(circle.ID, "b", "Боб", e.at(2))

	if _, err := e.ch.StartMove(e.ctx, circle.ID, "b", "tok", "hash", e.at(3)); !errors.Is(err, chronicle.ErrForbidden) {
		t.Fatalf("начало переноса участником: %v", err)
	}
	if frozen, err := e.ch.CircleFrozenAt(e.ctx, circle.ID); err != nil || frozen != nil {
		t.Fatalf("круг замер после отказа: %v %v", frozen, err)
	}

	move, err := e.ch.StartMove(e.ctx, circle.ID, "a", "tok", "hash", e.at(4))
	if err != nil {
		t.Fatalf("владелец начал перенос: %v", err)
	}
	if _, err := e.ch.CancelMove(e.ctx, circle.ID, "b", e.at(5)); !errors.Is(err, chronicle.ErrForbidden) {
		t.Fatalf("отмена переноса участником: %v", err)
	}
	if err := e.ch.UnfreezeCircle(e.ctx, circle.ID, "b", e.at(5)); !errors.Is(err, chronicle.ErrForbidden) {
		t.Fatalf("оживление участником: %v", err)
	}
	if live, err := e.ch.LiveMove(e.ctx, circle.ID); err != nil || live == nil || live.ID != move.ID {
		t.Fatalf("перенос после отказов: %v %v", live, err)
	}
	if frozen, err := e.ch.CircleFrozenAt(e.ctx, circle.ID); err != nil || frozen == nil {
		t.Fatalf("круг ожил после отказа: %v %v", frozen, err)
	}

	if _, err := e.ch.CancelMove(e.ctx, circle.ID, "a", e.at(6)); err != nil {
		t.Fatalf("владелец отменил перенос: %v", err)
	}
	if frozen, err := e.ch.CircleFrozenAt(e.ctx, circle.ID); err != nil || frozen != nil {
		t.Fatalf("круг остался замершим: %v %v", frozen, err)
	}
}
