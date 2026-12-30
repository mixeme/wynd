//go:build desktop

package main

import (
	"context"
	"errors"
	"path/filepath"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/workshop"
)

func profileTestApp(t *testing.T) (*App, workshop.ServerProfile, workshop.ServerProfile) {
	t.Helper()
	w, err := workshop.OpenWorkshop(filepath.Join(t.TempDir(), "servers.json"), func() *workshop.Wizard { return &workshop.Wizard{} })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(w.Close)
	a := &App{ctx: context.Background(), workshop: w}
	p, err := a.SaveProfile(workshop.ServerProfile{Name: "Один", Host: "one.example.org", User: "root"})
	if err != nil {
		t.Fatal(err)
	}
	q, err := a.SaveProfile(workshop.ServerProfile{Name: "Другой", Host: "two.example.org", User: "root"})
	if err != nil {
		t.Fatal(err)
	}
	return a, p, q
}

func TestProfileBridgeDoesNotGuessAServerOrUseUnrequestedCredentials(t *testing.T) {
	a, p, q := profileTestApp(t)
	if _, err := a.Connect("missing", "", false); err != workshop.ErrProfileMissing {
		t.Fatal(err)
	}
	res, err := a.Connect(p.ID, "", false)
	if err != nil || res.Status != "password_required" {
		t.Fatal(res, err)
	}
	if res.Host != p.Host {
		t.Fatal("wrong profile", res)
	}
	if p, err := a.ServerPage(q.ID); err != nil || p.OK {
		t.Fatal("other profile unexpectedly connected", p, err)
	}
	if _, err := a.InstallProgress(""); err != workshop.ErrProfileMissing {
		t.Fatal("implicit selected profile", err)
	}
}

func TestServerPageRefreshesReservedMoveSource(t *testing.T) {
	a, source, target := profileTestApp(t)
	if _, err := a.workshop.ReserveMove(source.ID, target.ID); err != nil {
		t.Fatal(err)
	}
	// Without SSH the Wizard returns a page describing the missing connection.
	// The bridge must reach that read rather than reject its own move reservation.
	if page, err := a.ServerPage(source.ID); err != nil || page.OK || page.Message == "" {
		t.Fatal("could not refresh the reserved source", page, err)
	}
	if _, err := a.ServerPage(target.ID); !errors.Is(err, workshop.ErrProfileBusy) {
		t.Fatal("reserved destination is accessible", err)
	}
	if _, err := a.Service(source.ID, "start"); !errors.Is(err, workshop.ErrProfileBusy) {
		t.Fatal("move reservation no longer protects service operations", err)
	}
	if err := a.Disconnect(source.ID); !errors.Is(err, workshop.ErrProfileBusy) {
		t.Fatal("move reservation no longer protects the source connection", err)
	}
}

func TestSelfUpdateBridgeRejectsWorkOnAnyProfile(t *testing.T) {
	a, p, q := profileTestApp(t)
	entered, release, done := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	go func() {
		done <- a.workshop.WithProfile(p.ID, false, func(_ *workshop.Wizard, _ workshop.ServerProfile) { close(entered); <-release })
	}()
	<-entered
	if _, err := a.ServerPage(q.ID); err != nil {
		t.Fatal("independent profile blocked", err)
	}
	if got := a.ApplySelfUpdate(); got != workshop.ErrWorkshopBusy.Error() {
		t.Fatal("self-update failed to guard all profiles", got)
	}
	if err := a.Disconnect(p.ID); err != workshop.ErrProfileBusy {
		t.Fatal("disconnected occupied profile", err)
	}
	if err := a.SetAutoConnect(p.ID, false); err != nil {
		t.Fatal("local preference blocked", err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestProfileLoadErrorBlocksWritesWithoutCrashingTheWindow(t *testing.T) {
	err := errors.New("Не удалось прочитать список серверов")
	a := &App{profileError: err}
	if _, got := a.Profiles(); got != err {
		t.Fatal(got)
	}
	if _, got := a.SaveProfile(workshop.ServerProfile{Name: "Новый"}); got != err {
		t.Fatal(got)
	}
	if _, got := a.Connect("a", "", false); got != err {
		t.Fatal(got)
	}
	if got := a.ApplySelfUpdate(); got != err.Error() {
		t.Fatal(got)
	}
	if err := a.ServiceShutdown(); err != nil {
		t.Fatal(err)
	}
}
