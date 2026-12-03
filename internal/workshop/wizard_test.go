package workshop

import (
	"context"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type memVault map[string]string

func (v memVault) Get(host, user string) (string, bool) {
	p, ok := v[user+"@"+host]
	return p, ok
}

func (v memVault) Set(host, user, password string) error {
	v[user+"@"+host] = password
	return nil
}

func (v memVault) Delete(host, user string) error {
	delete(v, user+"@"+host)
	return nil
}

func newWizard(t *testing.T) (*Wizard, memVault) {
	t.Helper()
	vault := memVault{}
	w := &Wizard{
		Dialer:   Dialer{SSHDir: filepath.Join(t.TempDir(), "ssh")},
		Resolver: fakeResolver{"family.example.ru": {"127.0.0.1"}},
		Vault:    vault,
	}
	t.Cleanup(w.Close)
	return w, vault
}

// Путь первого запуска: отпечаток → подтверждение → осмотр → домен.
func TestWizardFirstConnection(t *testing.T) {
	srv := startServer(t, "pw", nil, cleanUbuntu)
	w, vault := newWizard(t)
	ctx := context.Background()
	in := ConnectInput{Host: srv.host, Port: srv.port, User: "root", Password: "pw"}

	if res := w.Inspect(ctx); res.OK {
		t.Fatal("осмотр без подключения")
	}
	res := w.Connect(ctx, in)
	if res.Status != StatusUnknownHost || !strings.HasPrefix(res.Fingerprint, "SHA256:") {
		t.Fatalf("первое подключение: %+v", res)
	}
	if res := w.Inspect(ctx); res.OK {
		t.Fatal("осмотр до подтверждения отпечатка")
	}
	if res := w.ConfirmHost(ctx); res.Status != StatusConnected {
		t.Fatalf("подтверждение: %+v", res)
	}
	if len(vault) != 0 {
		t.Fatal("пароль сохранён без просьбы")
	}
	insp := w.Inspect(ctx)
	if !insp.OK || insp.Report.Blocked() {
		t.Fatalf("осмотр: %+v", insp)
	}
	// Домен сверяется и с адресом, по которому подключились (127.0.0.1).
	if c := w.CheckDomain(ctx, "family.example.ru"); c.Level != LevelOK {
		t.Fatalf("домен: %+v", c)
	}
	// Второй раз сервер уже знаком.
	if res := w.Connect(ctx, in); res.Status != StatusConnected {
		t.Fatalf("повторное подключение: %+v", res)
	}
}

// «Запомнить пароль»: кладётся после удачного входа, подставляется при пустом
// поле, стирается, когда галочку сняли. Неудачный вход ничего не сохраняет.
func TestWizardRemembersPasswordOnlyOnRequest(t *testing.T) {
	srv := startServer(t, "pw", nil, "")
	w, vault := newWizard(t)
	ctx := context.Background()
	in := ConnectInput{Host: srv.host, Port: srv.port, User: "root", Password: "wrong", Remember: true}
	w.Connect(ctx, in)
	if res := w.ConfirmHost(ctx); res.Status != StatusError || res.Message != "Сервер не принял пароль" {
		t.Fatalf("неверный пароль: %+v", res)
	}
	if len(vault) != 0 || w.HasSavedPassword(srv.host, "root") {
		t.Fatal("сохранён пароль, который не подошёл")
	}

	in.Password = "pw"
	if res := w.Connect(ctx, in); res.Status != StatusConnected {
		t.Fatalf("вход: %+v", res)
	}
	if !w.HasSavedPassword(srv.host, "root") {
		t.Fatal("пароль не сохранён")
	}
	in.Password = ""
	if res := w.Connect(ctx, in); res.Status != StatusConnected {
		t.Fatalf("вход сохранённым паролем: %+v", res)
	}
	in.Password, in.Remember = "pw", false
	if res := w.Connect(ctx, in); res.Status != StatusConnected {
		t.Fatalf("вход без галочки: %+v", res)
	}
	if w.HasSavedPassword(srv.host, "root") {
		t.Fatal("галочку сняли, а пароль остался")
	}
}

func TestWizardExplainsFailures(t *testing.T) {
	w, _ := newWizard(t)
	ctx := context.Background()
	for _, c := range []struct {
		in   ConnectInput
		want string
	}{
		{ConnectInput{Host: "", User: "root", Password: "p"}, "Заполните адрес сервера, пользователя и пароль"},
		{ConnectInput{Host: "127.0.0.1", Port: 1, User: "root", Password: "p"}, "Сервер не отвечает по этому адресу"},
		{ConnectInput{Host: "127.0.0.1", Port: 1, User: "root", UseKeys: true}, "На этом компьютере нет ключа, которым можно войти"},
	} {
		res := w.Connect(ctx, c.in)
		if res.Status != StatusError || res.Message != c.want || res.Advice == "" {
			t.Errorf("%+v: %+v", c.in, res)
		}
	}
}

// Ревью 02.12, № 5: Close не ждёт SSH-рукопожатие под общим mutex и не
// публикует поздний успех старой попытки.
func TestWizardCloseStopsHandshake(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	accepted := make(chan net.Conn, 1)
	go func() {
		if conn, err := ln.Accept(); err == nil {
			accepted <- conn
		}
	}()

	w, _ := newWizard(t)
	done := make(chan ConnectResult, 1)
	go func() {
		done <- w.Connect(context.Background(), ConnectInput{
			Host: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port, User: "root", Password: "pw",
		})
	}()
	select {
	case conn := <-accepted:
		defer conn.Close()
	case <-time.After(5 * time.Second):
		t.Fatal("TCP не подключился")
	}

	start := time.Now()
	w.Close()
	select {
	case res := <-done:
		if res.Status == StatusConnected {
			t.Fatalf("сессия без рукопожатия: %+v", res)
		}
		if elapsed := time.Since(start); elapsed > 3*time.Second {
			t.Fatalf("Close ждал рукопожатие %s", elapsed)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Connect не прервался после Close")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.session != nil {
		t.Fatal("поздняя сессия опубликована после Close")
	}
}

// Close забывает и пароль цели переезда, а новое поколение подключений
// отменяет планы, составленные по старому (C191).
func TestWizardCloseForgetsMoveTargetPassword(t *testing.T) {
	w := &Wizard{gen: 7}
	w.mu.Lock()
	w.tInput = ConnectInput{Host: "target.example.org", Password: "secret"}
	w.tAccess = Access{Host: "target.example.org", Password: "secret"}
	w.mu.Unlock()
	w.Close()
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.tInput.Password != "" || w.tAccess.Password != "" {
		t.Fatal("пароль цели переезда остался в памяти")
	}
	if w.gen <= 7 {
		t.Fatalf("поколение подключений не сменилось: %d", w.gen)
	}
}

// Пульт, прочитанный до переподключения, не запускает обновление (C191).
func TestWizardStartUpdateRefusesStaleState(t *testing.T) {
	w := &Wizard{gen: 2, stateGen: 1, state: &ServerPage{OK: true, Latest: "0.59.4"}}
	res := w.StartUpdate(context.Background(), UpdateOptions{})
	if res.Failure == nil || !strings.Contains(res.Failure.Message, "изменилось") {
		t.Fatalf("устаревший пульт принят: %+v", res)
	}
}
