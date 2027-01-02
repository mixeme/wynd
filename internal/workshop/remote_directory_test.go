package workshop

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func TestBrowseInstallDirectoriesUsesSelectedSSHAndQuotesThePath(t *testing.T) {
	const requested = "/srv/Мой 'каталог'; $(не-команда)"
	sess := dialTestHost(t, func(command string, input []byte) (string, int) {
		if !strings.HasPrefix(command, "dir="+ShellPath(requested)+"\n") ||
			!strings.Contains(command, "cd -P") ||
			!strings.Contains(command, `find -P "$folder" -mindepth 1 -maxdepth 1 -type d -printf 1 -quit`) ||
			len(input) != 0 {
			t.Errorf("unexpected directory command: %q", command)
		}
		return "/srv\x001семья\x000apps\x00\x00", 0
	})
	w := &Wizard{session: sess}
	list := w.BrowseInstallDirectories(t.Context(), requested)
	if !list.OK || list.Path != "/srv" || list.Parent != "/" || list.CanSelect || list.Truncated ||
		!slices.Equal(list.Folders, []RemoteDirectoryFolder{
			{Name: "apps", CanSelect: true}, {Name: "семья", HasFolders: true, CanSelect: true},
		}) {
		t.Fatalf("unexpected directory list: %+v", list)
	}
	if invalid := w.BrowseInstallDirectories(t.Context(), "../srv"); invalid.OK {
		t.Fatalf("accepted relative path: %+v", invalid)
	}
}

func TestRemoteDirectoryListKeepsCanonicalSelectablePaths(t *testing.T) {
	root := parseRemoteDirectories("/\x001opt\x000srv\x00\x00")
	if !root.OK || root.Parent != "" || root.CanSelect || !slices.Equal(root.Folders, []RemoteDirectoryFolder{
		{Name: "opt", HasFolders: true}, {Name: "srv"},
	}) {
		t.Fatalf("root: %+v", root)
	}
	data := parseRemoteDirectories("/srv/Моя папка\x001nested\x000unused/slash\x000bad\nname\x00partial")
	if !data.OK || !data.CanSelect || data.Parent != "/srv" || !data.Truncated ||
		!slices.Equal(data.Folders, []RemoteDirectoryFolder{{Name: "nested", HasFolders: true, CanSelect: true}}) {
		t.Fatalf("partial directory list: %+v", data)
	}
	if list := parseRemoteDirectories("/srv/folder \x00\x00"); list.CanSelect {
		t.Fatalf("the selected path would change on save: %+v", list)
	}
	out := strings.Builder{}
	out.WriteString("/srv/wynd\x00")
	for i := 0; i <= remoteDirectoryLimit; i++ {
		out.WriteString("0folder-" + strconv.Itoa(i) + "\x00")
	}
	out.WriteByte(0)
	if list := parseRemoteDirectories(out.String()); len(list.Folders) != remoteDirectoryLimit || !list.Truncated {
		t.Fatalf("listing limit: %d, truncated = %v", len(list.Folders), list.Truncated)
	}
}

func TestCreateInstallDirectoryChecksParentAndCreatesOneLevel(t *testing.T) {
	const parent = "/srv/Мои папки"
	const name = "Wynd 'семья'; $(не-команда)"
	for _, test := range []struct {
		code    int
		message string
	}{
		{code: 0},
		{code: 2, message: "Не удалось открыть выбранный каталог"},
		{code: 3, message: "с таким именем уже есть"},
		{code: 4, message: "Не удалось создать папку"},
	} {
		t.Run(strconv.Itoa(test.code), func(t *testing.T) {
			sess := dialTestHost(t, func(command string, input []byte) (string, int) {
				if len(input) != 0 ||
					!strings.HasPrefix(command, "parent="+ShellPath(parent)+"\nname="+shQuote(name)+"\n") ||
					!strings.Contains(command, `[ "$current" = "$parent" ] || exit 2`) ||
					strings.Count(command, "mkdir") != 1 || !strings.Contains(command, `mkdir -- "$name"`) {
					t.Errorf("unexpected creation command: %q", command)
				}
				return "", test.code
			})
			w := &Wizard{session: sess}
			result := w.CreateInstallDirectory(t.Context(), parent, name)
			if test.code == 0 {
				if !result.OK || result.Path != parent+"/"+name {
					t.Fatalf("created folder: %+v", result)
				}
			} else if result.OK || !strings.Contains(result.Message, test.message) {
				t.Fatalf("wanted %q, got %+v", test.message, result)
			}
		})
	}
}

func TestCreateInstallDirectoryRejectsInvalidPathsBeforeSSH(t *testing.T) {
	sess := dialTestHost(t, func(command string, _ []byte) (string, int) {
		t.Errorf("unexpected remote command: %q", command)
		return "", 1
	})
	w := &Wizard{session: sess}
	for _, test := range []struct{ parent, name string }{
		{"srv", "wynd"},
		{"/srv//apps", "wynd"},
		{"/srv", ""},
		{"/srv", "../wynd"},
		{"/srv", "apps/wynd"},
		{"/srv", "wynd\n"},
		{"/srv", " wynd"},
		{"/", "etc"},
	} {
		if result := w.CreateInstallDirectory(t.Context(), test.parent, test.name); result.OK {
			t.Errorf("accepted %q in %q: %+v", test.name, test.parent, result)
		}
	}
}

// C268: убитый сокет одного профиля помечает отказ Disconnected и закрывает
// его мёртвую сессию, не трогая живую сессию другого профиля.
func TestBrowseInstallDirectoriesDropsOnlyBrokenSession(t *testing.T) {
	alive := dialTestHost(t, func(string, []byte) (string, int) {
		return "/srv\x000wynd\x00\x00", 0
	})
	dead := dialTestHost(t, func(string, []byte) (string, int) {
		return "", 0
	})
	wAlive := &Wizard{session: alive}
	wDead := &Wizard{session: dead}

	// Физический обрыв: закрываем транспорт до чтения каталога.
	_ = dead.client.Close()
	list := wDead.BrowseInstallDirectories(t.Context(), "/opt/wynd")
	if list.OK || !list.Disconnected {
		t.Fatalf("wanted Disconnected on broken transport, got %+v", list)
	}
	if wDead.session != nil {
		t.Fatal("dead session kept in Wizard after transport drop")
	}
	// Повтор до переподключения — честное «сначала подключитесь», без ложного успеха.
	if again := wDead.BrowseInstallDirectories(t.Context(), "/opt/wynd"); again.OK || again.Disconnected || again.Message != "Сначала подключитесь к серверу" {
		t.Fatalf("after drop: %+v", again)
	}
	// Другой профиль продолжает читать свою сессию.
	other := wAlive.BrowseInstallDirectories(t.Context(), "/srv")
	if !other.OK || other.Disconnected || len(other.Folders) != 1 || other.Folders[0].Name != "wynd" {
		t.Fatalf("other profile disturbed: %+v", other)
	}
}

// Создание папки на убитом сокете тоже сбрасывает сессию и сообщает об обрыве.
func TestCreateInstallDirectoryDropsBrokenSession(t *testing.T) {
	dead := dialTestHost(t, func(string, []byte) (string, int) { return "", 0 })
	w := &Wizard{session: dead}
	_ = dead.client.Close()
	res := w.CreateInstallDirectory(t.Context(), "/opt", "wynd")
	if res.OK || !res.Disconnected || w.session != nil {
		t.Fatalf("create on dead session: %+v, session=%v", res, w.session)
	}
}

// Отмена контекста самого окна — не обрыв SSH: сессия остаётся живой.
func TestBrowseInstallDirectoriesContextCancelKeepsSession(t *testing.T) {
	sess := dialTestHost(t, func(string, []byte) (string, int) {
		return "/opt\x000wynd\x00\x00", 0
	})
	w := &Wizard{session: sess}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	list := w.BrowseInstallDirectories(ctx, "/opt/wynd")
	if list.Disconnected || w.session != sess {
		t.Fatalf("caller cancel dropped healthy session: %+v", list)
	}
}
