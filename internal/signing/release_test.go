package signing

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/releasepages"
	"gitea.mixdep.ru/mix/wynd/internal/workshop"
)

const releaseTestTag = "workshop-v0.3.0"

var releaseTestEXE = []byte("MZ test Workshop release")

type releaseFixture struct {
	Draft           bool
	Notes           bool
	PubKey          string
	KeyPresent      bool
	KeyFailure      bool
	ListFailure     bool
	BadSum          bool
	BadAttest       bool
	Tag             string
	Releases        string
	// PushReleases — ответ для mixeme/wynd-push; пусто — пустой список.
	PushReleases string
	ReleasePages    []string
	DownloadFailure bool
	AttestFailure   bool
	UploadFailure   bool
	PublishFailure  bool
	// LegacyNotesOnly — «Что нового» лежит только по старому пути Мастерской
	// (cmd/wynd-installer/whatsnew.md), как в тегах до 0.4.4.
	LegacyNotesOnly bool
	// Android-проверки (план 65): badging из fake aapt, выравнивание,
	// keystore-пароль fake apksigner и эталонный сертификат тега.
	Badging      string
	BadAlign     bool
	BadDebug     bool
	KSPass       string
	WrongPass    bool
	CertDigest   string
	CertPEM      string
	VersionProps string
	// SignedAlready — в выпуске уже лежит подписанный файл; Android сверяет
	// его подпись и публикует, exe-подпись меняет как прежде.
	SignedAlready bool
	// BadSignedSum — контрольная сумма уже подписанного APK расходится.
	BadSignedSum bool
	// Extras — в выпуске лежат Linux .deb и AppImage с SHA256SUMS.
	Extras bool
	// BadExtraSum — сумма Linux-файла в SHA256SUMS не сходится.
	BadExtraSum bool
}

// Сам тестовый бинарник играет gh и инструменты Android: одинаково на Windows
// и Unix, без сети, настоящего ключа владельца и изменений на GitHub.
func TestMain(m *testing.M) {
	// Роль инструмента — по имени копии: копии лежат в среде fake-инструментов.
	switch strings.TrimSuffix(filepath.Base(os.Args[0]), ".exe") {
	case "aapt", "zipalign", "apksigner", "apksigner-tool":
		if dir := os.Getenv("WYND_SIGNING_TEST_APK"); dir != "" {
			if err := apkTestTool(dir); err != nil {
				fmt.Fprintln(os.Stderr, err)
				os.Exit(1)
			}
			os.Exit(0)
		}
	}
	if dir := os.Getenv("WYND_SIGNING_TEST_GH"); dir != "" {
		if err := releaseTestGH(dir, os.Args[1:]); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// apkTestTool — поведение тестового бинарника как инструмента Android.
func apkTestTool(dir string) error {
	raw, err := os.ReadFile(filepath.Join(dir, "fixture.json"))
	if err != nil {
		return err
	}
	var f releaseFixture
	if err := json.Unmarshal(raw, &f); err != nil {
		return err
	}
	log, err := os.OpenFile(filepath.Join(dir, "tool-calls"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(log, strings.Join(os.Args[1:], " "))
	_ = log.Close()
	if err != nil {
		return err
	}
	role := strings.TrimSuffix(filepath.Base(os.Args[0]), ".exe")
	switch role {
	case "aapt":
		if len(os.Args) < 3 || os.Args[1] != "dump" || os.Args[2] != "badging" {
			return fmt.Errorf("unexpected aapt arguments: %v", os.Args[1:])
		}
		fmt.Print(f.Badging)
	case "zipalign":
		if f.BadAlign {
			return fmt.Errorf("zipalign failed")
		}
	case "apksigner", "apksigner-tool":
		if len(os.Args) < 2 {
			return fmt.Errorf("unexpected apksigner arguments")
		}
		if os.Args[1] == "sign" {
			if os.Getenv("WYND_KS_PASS") != f.KSPass {
				// Сообщение Java-keystore о неверном пароле — не локализуется.
				return fmt.Errorf("keystore password was incorrect")
			}
			out := ""
			for i, arg := range os.Args {
				if arg == "--out" {
					out = os.Args[i+1]
				}
			}
			src := os.Args[len(os.Args)-1]
			if out == "" || src == "" {
				return fmt.Errorf("sign without --out or source")
			}
			data, err := os.ReadFile(src)
			if err != nil {
				return err
			}
			if err := os.WriteFile(out, data, 0o600); err != nil {
				return err
			}
			return nil
		}
		// verify --print-certs: отпечаток +, при попытке отладки, заметный CN.
		fmt.Printf("Signer #1 certificate SHA-256 digest: %s\n", f.CertDigest)
		if f.BadDebug {
			fmt.Println("Signer #1 certificate DN: CN=Android Debug")
		}
	default:
		return fmt.Errorf("unknown apk tool role: %q", role)
	}
	return nil
}

func releaseTestGH(dir string, args []string) error {
	var f releaseFixture
	raw, err := os.ReadFile(filepath.Join(dir, "fixture.json"))
	if err != nil {
		return err
	}
	if err := json.Unmarshal(raw, &f); err != nil {
		return err
	}
	log, err := os.OpenFile(filepath.Join(dir, "calls"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintln(log, strings.Join(args, " "))
	_ = log.Close()
	if err != nil {
		return err
	}
	switch {
	case args[0] == "api" && strings.Contains(args[1], "/releases?"):
		response := f.Releases
		if strings.Contains(args[1], "mixeme/wynd-push") {
			response = f.PushReleases
			if response == "" {
				response = "[]"
			}
		}
		if len(f.ReleasePages) > 0 && !strings.Contains(args[1], "mixeme/wynd-push") {
			u, err := url.Parse(args[1])
			if err != nil {
				return err
			}
			page, _ := strconv.Atoi(u.Query().Get("page"))
			if page < 1 {
				page = 1
			}
			response = "[]"
			if page <= len(f.ReleasePages) {
				response = f.ReleasePages[page-1]
			}
		}
		if response == "error" {
			return fmt.Errorf("GitHub unavailable")
		}
		fmt.Print(response)
	case args[0] == "release" && args[1] == "view":
		extraNames := fixtureExtraNames(f)
		assets := "[]"
		if f.SignedAlready {
			assets = `[{"name":"wynd-android.apk"}]`
			if !strings.HasPrefix(f.Tag, "android-") {
				assets = `[{"name":"wynd-workshop.exe.sig"}]`
			}
		}
		if len(extraNames) > 0 {
			parts := make([]string, 0, len(extraNames)+1)
			for _, name := range extraNames {
				parts = append(parts, fmt.Sprintf(`{"name":%q}`, name))
			}
			parts = append(parts, `{"name":"SHA256SUMS"}`)
			assets = "[" + strings.Join(parts, ",") + "]"
		}
		for i, arg := range args {
			if arg == "--jq" && i+1 < len(args) && args[i+1] == ".assets[].name" {
				for _, name := range extraNames {
					fmt.Println(name)
				}
				if len(extraNames) > 0 {
					fmt.Println("SHA256SUMS")
				}
				return nil
			}
		}
		fmt.Printf(`{"isDraft":%t,"assets":%s}`, f.Draft, assets)
	case args[0] == "release" && args[1] == "download":
		if f.DownloadFailure {
			return fmt.Errorf("download failed")
		}
		var dest string
		for i, arg := range args {
			if arg == "-D" {
				dest = args[i+1]
			}
		}
		prod := productOf(args[2])
		if prod == nil {
			return fmt.Errorf("download of unknown release %q", args[2])
		}
		dl := prod.downloadName()
		// «Подпись» скачивает уже подписанный APK, чтобы сверить его и
		// опубликовать черновик (прежний прогон оборвался после загрузки).
		signedDownload := false
		for i, arg := range args {
			if arg == "-p" && i+1 < len(args) && args[i+1] == prod.Exe && prod.APK {
				signedDownload = true
			}
		}
		name := dl
		if signedDownload {
			name = prod.Exe
		}
		if err := os.WriteFile(filepath.Join(dest, name), releaseTestEXE, 0o600); err != nil {
			return err
		}
		sum := sha256.Sum256(releaseTestEXE)
		want := hex.EncodeToString(sum[:])
		if f.BadSum || signedDownload && f.BadSignedSum {
			want = "wrong sum"
		}
		if err := os.WriteFile(filepath.Join(dest, name+".sha256"), []byte(want), 0o600); err != nil {
			return err
		}
		if signedDownload {
			return nil
		}
		extraNames := fixtureExtraNames(f)
		if len(extraNames) == 0 {
			return nil
		}
		var sums strings.Builder
		for i, name := range extraNames {
			data := []byte("test extra " + name)
			if err := os.WriteFile(filepath.Join(dest, name), data, 0o600); err != nil {
				return err
			}
			hexSum := sha256.Sum256(data)
			line := hex.EncodeToString(hexSum[:])
			if f.BadExtraSum && i == 0 {
				line = "wrong extra sum"
			}
			fmt.Fprintf(&sums, "%s  %s\n", line, name)
		}
		return os.WriteFile(filepath.Join(dest, "SHA256SUMS"), []byte(sums.String()), 0o600)
	case args[0] == "attestation":
		if f.AttestFailure {
			return fmt.Errorf("attestation request failed")
		}
		tag := f.Tag
		if tag == "" {
			tag = releaseTestTag
		}
		ref := "refs/tags/" + tag
		if f.BadAttest {
			ref = "refs/tags/workshop-v0.2.0"
		}
		fmt.Printf(`[{"verificationResult":{"signature":{"certificate":{"sourceRepositoryRef":%q,"sourceRepositoryDigest":"test-commit"}}}}]`, ref)
	case args[0] == "api" && strings.Contains(args[1], "/version.properties?"):
		if f.VersionProps == "" {
			return fmt.Errorf("version.properties request failed")
		}
		fmt.Print(base64.StdEncoding.EncodeToString([]byte(f.VersionProps)))
	case args[0] == "api" && strings.Contains(args[1], ".cert.pem?"):
		if f.CertPEM == "" {
			return fmt.Errorf("reference certificate request failed")
		}
		fmt.Print(base64.StdEncoding.EncodeToString([]byte(f.CertPEM)))
	case args[0] == "api" && strings.Contains(args[1], "/signing-key.pub?"):
		if f.KeyFailure {
			return fmt.Errorf("key request failed")
		}
		fmt.Print(base64.StdEncoding.EncodeToString([]byte(f.PubKey)))
	case args[0] == "api" && strings.Contains(args[1], "/whatsnew.md?"):
		if f.LegacyNotesOnly && strings.Contains(args[1], "/cmd/wynd-workshop/whatsnew.md?") {
			return nil
		}
		if f.Notes {
			tag := f.Tag
			if tag == "" {
				tag = releaseTestTag
			}
			version := strings.TrimPrefix(tag, productOf(tag).Prefix)
			fmt.Print(base64.StdEncoding.EncodeToString([]byte("## " + version + "\n\n- Test release notes\n")))
		}
	case args[0] == "api":
		if f.ListFailure {
			return fmt.Errorf("directory request failed")
		}
		if f.KeyPresent {
			fmt.Print(`[{"name":"signing-key.pub"}]`)
		} else {
			fmt.Print(`[{"name":"main.go"}]`)
		}
	case args[0] == "release" && args[1] == "upload":
		if f.UploadFailure {
			return fmt.Errorf("upload failed")
		}
		sig, err := os.ReadFile(args[3])
		if err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(dir, "uploaded.sig"), sig, 0o600)
	case args[0] == "release" && args[1] == "edit":
		if f.PublishFailure {
			return fmt.Errorf("publish failed")
		}
	default:
		return fmt.Errorf("unexpected gh arguments: %v", args)
	}
	return nil
}

// Статус публикации и подпись приходят одним снимком: нет отдельных
// запросов файлов, чья ошибка могла бы скрыть существующую подпись.
func TestReleasesSnapshot(t *testing.T) {
	g, dir := fixtureGitHub(t, releaseFixture{Releases: `[
		{"tag_name":"v0.45.0","draft":false,"assets":[]},
		{"tag_name":"workshop-v0.3.1","draft":false,"published_at":"2026-11-03T01:00:00Z","html_url":"https://example.com/0.3.1","assets":[{"name":"wynd-workshop.exe.sig"}]},
		{"tag_name":"workshop-v0.3.0","draft":true,"assets":[{"name":"wynd-workshop.exe.sig"}]},
		{"tag_name":"workshop-v0.2.0","draft":false,"published_at":"2026-10-26T20:18:08Z","assets":[{"name":"other.exe.sig"}]},
		{"tag_name":"desktop-v0.1.1","draft":true,"assets":[{"name":"wynd-desktop.exe.sig"}]},
		{"tag_name":"desktop-v0.1.0","draft":true,"assets":[{"name":"wynd-workshop.exe.sig"}]}
	]`})
	releases, err := g.Releases(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(releases) != 5 || !releases[0].Signed || releases[0].Draft || releases[0].PublishedAt != "2026-11-03T01:00:00Z" || releases[0].URL != "https://example.com/0.3.1" {
		t.Fatalf("published release: %+v", releases)
	}
	if !releases[1].Signed || !releases[1].Draft || releases[1].PublishedAt != "" || releases[2].Signed {
		t.Fatalf("draft and unsigned release: %+v", releases)
	}
	// Окно: чужая подпись (от Мастерской) не делает выпуск окна подписанным,
	// а префикс тега не путается с версией.
	if releases[3].Product != ProductDesktop || releases[3].Version != "0.1.1" || !releases[3].Signed || !releases[3].Draft {
		t.Fatalf("desktop draft: %+v", releases[3])
	}
	if releases[4].Product != ProductDesktop || releases[4].Signed {
		t.Fatalf("desktop release with a workshop signature: %+v", releases[4])
	}
	calls, err := os.ReadFile(filepath.Join(dir, "calls"))
	if err != nil || strings.Count(string(calls), "\n") != 2 {
		t.Fatalf("expected two GitHub requests (main and push), got %q: %v", calls, err)
	}
}

// Продукт Wynd Push: свой репозиторий, пакет, сертификат и workflow.
func TestProductPush(t *testing.T) {
	p := productOf("push-v0.1.0")
	if p == nil || p.ID != ProductPush || p.Prefix != "push-v" {
		t.Fatalf("push product: %+v", p)
	}
	if p.repo("mixeme/wynd") != "mixeme/wynd-push" || p.Package != "mixeme.wynd.push" ||
		p.Exe != "wynd-push.apk" || p.Unsigned != "wynd-push-unsigned.apk" ||
		p.KeyAlias != "wynd-push" || p.CertPath != "android/wynd-push.cert.pem" ||
		p.Workflow != ".github/workflows/android.yml" {
		t.Fatalf("push product fields: %+v", p)
	}
	g := GitHub{Repo: "mixeme/wynd"}
	if got := g.ReleaseURL("push-v0.1.0"); got != "https://github.com/mixeme/wynd-push/releases/tag/push-v0.1.0" {
		t.Fatalf("push release URL: %q", got)
	}
}

// Выпуски Wynd Push живут в своём репозитории и подписываются своим APK.
func TestReleasesIncludePush(t *testing.T) {
	g, _ := fixtureGitHub(t, releaseFixture{
		Releases: "[]",
		PushReleases: `[{"tag_name":"push-v0.1.0","draft":true,"assets":[{"name":"wynd-push-unsigned.apk"}]}]`,
	})
	releases, err := g.Releases(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(releases) != 1 {
		t.Fatalf("releases: %+v", releases)
	}
	rel := releases[0]
	if rel.Product != ProductPush || rel.Name != "Wynd Push" || rel.Signed || !rel.Draft || rel.Version != "0.1.0" {
		t.Fatalf("push release: %+v", rel)
	}
}

// Ошибка запроса или повреждённый ответ не возвращают ложные статусы.
func TestReleasesFailure(t *testing.T) {
	for _, response := range []string{"error", "invalid JSON"} {
		t.Run(response, func(t *testing.T) {
			g, _ := fixtureGitHub(t, releaseFixture{Releases: response})
			if releases, err := g.Releases(context.Background()); err == nil || releases != nil {
				t.Fatalf("releases=%+v, err=%v", releases, err)
			}
		})
	}
}

func TestReleasesFollowBoundedPages(t *testing.T) {
	full := "[" + strings.Repeat(`{"tag_name":"v0.48.1"},`, releasepages.Size-1) + `{"tag_name":"v0.48.0"}]`
	workshop := `[{"tag_name":"workshop-v0.3.1","draft":false,"assets":[{"name":"wynd-workshop.exe.sig"}]}]`
	for _, mode := range []string{"second page", "failure", "limit"} {
		t.Run(mode, func(t *testing.T) {
			pages := []string{full, workshop}
			if mode == "failure" {
				pages[1] = "error"
			}
			if mode == "limit" {
				pages = make([]string, releasepages.Max)
				for i := range pages {
					pages[i] = full
				}
			}
			g, dir := fixtureGitHub(t, releaseFixture{ReleasePages: pages})
			releases, err := g.Releases(t.Context())
			if mode == "second page" {
				if err != nil || len(releases) != 1 || !releases[0].Signed {
					t.Fatalf("releases=%+v err=%v", releases, err)
				}
			} else if err == nil || releases != nil {
				t.Fatalf("partial snapshot: %+v %v", releases, err)
			}
			calls, err := os.ReadFile(filepath.Join(dir, "calls"))
			if err != nil {
				t.Fatal(err)
			}
			want := 2 // main repo page 1 and page 2 failed; push repo not reached
			if mode == "second page" {
				want = 3 // main pages plus one push request
			}
			if mode == "limit" {
				want = releasepages.Max // push repo not reached: main limit stops the pass
			}
			if strings.Count(string(calls), "\n") != want {
				t.Fatalf("calls=%q", calls)
			}
		})
	}
}

// Каталог Мастерской переименован 2026-11-15, а «Что нового» в теге 0.4.4
// осталось по старому пути cmd/wynd-installer/whatsnew.md — пересобранная
// «Подпись» читает его, когда по новому пути пусто.
func TestWorkshopNotesFromLegacyPath(t *testing.T) {
	pub := base64.StdEncoding.EncodeToString(make([]byte, 32))
	g, _ := fixtureGitHub(t, releaseFixture{
		Draft: true, Notes: true, LegacyNotesOnly: true, PubKey: pub, KeyPresent: true,
	})
	c, err := g.FetchWithProgress(context.Background(), releaseTestTag, func(Progress) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if !strings.Contains(c.Notes, "Test release notes") {
		t.Fatalf("«Что нового» по старому пути не прочиталось: %q", c.Notes)
	}
	if c.Steps[len(c.Steps)-1].Note != "" {
		t.Fatalf("этап notes с пометкой: %+v", c.Steps[len(c.Steps)-1])
	}
}

func fixtureExtraNames(f releaseFixture) []string {
	if !f.Extras {
		return nil
	}
	if strings.HasPrefix(f.Tag, "workshop-v") {
		version := strings.TrimPrefix(f.Tag, "workshop-v")
		if version == "" {
			version = "0.4.13"
		}
		return []string{
			fmt.Sprintf("wynd-workshop_%s_amd64.deb", version),
			fmt.Sprintf("Wynd-Workshop-%s-x86_64.AppImage", version),
		}
	}
	version := strings.TrimPrefix(f.Tag, "desktop-v")
	if version == "" {
		version = "0.5.0"
	}
	return []string{
		fmt.Sprintf("wynd-desktop_%s_amd64.deb", version),
		fmt.Sprintf("Wynd-%s-x86_64.AppImage", version),
	}
}

func fixtureGitHub(t *testing.T, f releaseFixture) (GitHub, string) {
	t.Helper()
	dir := t.TempDir()
	raw, err := json.Marshal(f)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "fixture.json"), raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("WYND_SIGNING_TEST_GH", dir)
	bin, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	return GitHub{Repo: "test/wynd", Bin: bin}, dir
}

// Подпись опубликованного выпуска добавляет только .sig: даже при наличии
// новых заметок не редактирует описание и не публикует выпуск заново.
func TestSignReleasePublication(t *testing.T) {
	key := filepath.Join(t.TempDir(), "signing.key")
	const pass = "test-release-password"
	pub, err := Keygen(key, key+".pub", pass)
	if err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		name                   string
		draft, notes, keyInTag bool
		wrongKey               bool
		failure                string
	}{
		{"published with notes", false, true, true, false, ""},
		{"published without notes", false, false, true, false, ""},
		{"published before signing was enabled", false, true, false, false, ""},
		{"draft with notes", true, true, true, false, ""},
		{"draft without notes", true, false, true, false, ""},
		{"key does not match release", false, true, true, true, "signature"},
		{"upload fails", true, true, true, false, "upload"},
		{"publication fails after upload", true, true, true, false, "publish"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			remotePub := pub
			if tt.wrongKey {
				remotePub = base64.StdEncoding.EncodeToString(make([]byte, 32))
			}
			g, dir := fixtureGitHub(t, releaseFixture{Draft: tt.draft, Notes: tt.notes, PubKey: remotePub, KeyPresent: tt.keyInTag, UploadFailure: tt.failure == "upload", PublishFailure: tt.failure == "publish"})
			var checks []Progress
			c, err := g.FetchWithProgress(context.Background(), releaseTestTag, func(p Progress) { checks = append(checks, p) })
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			if c.Problem != "" || c.Draft != tt.draft || c.KeyInRelease != tt.keyInTag {
				t.Fatalf("unexpected check: %+v", c)
			}
			// Ссылка «проверить» — в строке шага и только вместе с коммитом:
			// окно не ждёт ответа всей проверки, чтобы показать кнопку.
			linked := false
			for _, p := range checks {
				for _, s := range p.Steps {
					if s.ID != "attestation" || s.Link == nil {
						continue
					}
					if !strings.HasPrefix(s.Note, "коммит ") {
						t.Fatalf("ссылка «проверить» раньше итога шага: %+v", s)
					}
					linked = true
				}
			}
			if !linked {
				t.Fatal("ссылка «проверить» не пришла вместе с коммитом")
			}
			if link := c.Steps[3].Link; link == nil || link.URL != "https://github.com/test/wynd/attestations" || link.Label != "проверить" {
				t.Fatalf("ссылка «проверить» в итоге проверки: %+v", link)
			}
			assertProgress(t, checks, "check", "release,download,checksum,attestation,files,key,notes", "")
			if len(c.Steps) != 7 || c.Steps[6].Status != "done" {
				t.Fatalf("final check snapshot: %+v", c.Steps)
			}
			var signs []Progress
			published, _, err := g.SignAndPublishWithProgress(context.Background(), c, key, pass, func(p Progress) { signs = append(signs, p) })
			started := "release,signature"
			if tt.failure != "signature" {
				started += ",upload"
				if tt.draft && tt.notes && tt.failure != "upload" {
					started += ",publish"
				}
			}
			assertProgress(t, signs, "sign", started, tt.failure)
			encoded, _ := json.Marshal(signs)
			if strings.Contains(string(encoded), pass) {
				t.Fatal("password leaked into progress")
			}
			if tt.failure != "" {
				if err == nil {
					t.Fatal("operation must fail")
				}
				_, uploadErr := os.Stat(filepath.Join(dir, "uploaded.sig"))
				if tt.failure == "publish" && uploadErr != nil || tt.failure != "publish" && !os.IsNotExist(uploadErr) {
					t.Fatalf("unexpected upload after %s failure: %v", tt.failure, uploadErr)
				}
				return
			}
			if err != nil || published != (!tt.draft || tt.notes) {
				t.Fatalf("published=%v, err=%v", published, err)
			}
			sig, err := os.ReadFile(filepath.Join(dir, "uploaded.sig"))
			if err != nil || workshop.VerifySignature(pub, releaseTestEXE, sig) != nil {
				t.Fatalf("uploaded signature does not verify: %v", err)
			}
			calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
			if edited := strings.Contains(string(calls), "release edit "); edited != (tt.draft && tt.notes) {
				t.Fatalf("unexpected release edit: %s", calls)
			}
		})
	}
}

// Wynd Настольный подписывается и публикуется так же, как Мастерская:
// сумма, удостоверение, вшитый ключ самообновления и «Что нового» из
// whatsnew.md в теге. Набор этапов программа объявляет сама.
func TestDesktopReleaseCheckAndSign(t *testing.T) {
	const tag = "desktop-v0.1.1"
	key := filepath.Join(t.TempDir(), "signing.key")
	const pass = "test-release-password"
	pub, err := Keygen(key, key+".pub", pass)
	if err != nil {
		t.Fatal(err)
	}
	g, dir := fixtureGitHub(t, releaseFixture{Tag: tag, Draft: true, Notes: true, PubKey: pub, KeyPresent: true})
	var checks []Progress
	c, err := g.FetchWithProgress(context.Background(), tag, func(p Progress) { checks = append(checks, p) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Problem != "" || c.Product != ProductDesktop || !c.SelfUpdate || !c.KeyInRelease || c.Notes == "" {
		t.Fatalf("unexpected check: %+v", c)
	}
	if c.Name != "Wynd Настольный" || c.Exe != "wynd-desktop.exe" {
		t.Fatalf("product description missing: %+v", c)
	}
	var ids []string
	for _, step := range c.Steps {
		ids = append(ids, step.ID)
		if step.Status != "done" {
			t.Fatalf("unfinished step: %+v", step)
		}
	}
	// Старый выпуск без Linux-пакетов: этап файлов есть, в нём один exe.
	if got := strings.Join(ids, ","); got != "release,download,checksum,attestation,files,key,notes" {
		t.Fatalf("desktop check steps: %v", ids)
	}
	if files := c.Steps[4]; files.ID != "files" || files.Status != "done" || files.Note != "1 файл" {
		t.Fatalf("этап файлов без Linux-пакетов: %+v", files)
	}
	calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
	if !strings.Contains(string(calls), "cmd/wynd-desktop/whatsnew.md") {
		t.Fatalf("desktop release did not read its whatsnew.md: %s", calls)
	}
	var signs []Progress
	published, _, err := g.SignAndPublishWithProgress(context.Background(), c, key, pass, func(p Progress) { signs = append(signs, p) })
	if err != nil || !published {
		t.Fatalf("published=%v, err=%v", published, err)
	}
	for _, events := range [][]Progress{checks, signs} {
		for _, event := range events {
			if event.Tag != tag {
				t.Fatalf("wrong tag in progress: %+v", event)
			}
		}
	}
	calls, _ = os.ReadFile(filepath.Join(dir, "calls"))
	if !strings.Contains(string(calls), "release edit ") {
		t.Fatalf("desktop draft was not published: %s", calls)
	}
	sig, err := os.ReadFile(filepath.Join(dir, "uploaded.sig"))
	if err != nil || workshop.VerifySignature(pub, releaseTestEXE, sig) != nil {
		t.Fatalf("uploaded signature does not verify: %v", err)
	}
}

// Linux-пакеты в выпуске Настольного проверяются по SHA256SUMS и
// удостоверению и подписываются тем же ключом; старый выпуск без них
// остаётся совместимым.
func TestDesktopLinuxExtras(t *testing.T) {
	const tag = "desktop-v0.5.0"
	key := filepath.Join(t.TempDir(), "signing.key")
	const pass = "test-release-password"
	pub, err := Keygen(key, key+".pub", pass)
	if err != nil {
		t.Fatal(err)
	}
	g, dir := fixtureGitHub(t, releaseFixture{Tag: tag, Draft: true, Notes: true, PubKey: pub, KeyPresent: true, Extras: true})
	var checks []Progress
	c, err := g.FetchWithProgress(context.Background(), tag, func(p Progress) { checks = append(checks, p) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Problem != "" || len(c.Extra) != 2 {
		t.Fatalf("Linux extras: %+v", c)
	}
	for _, a := range c.Extra {
		if !a.SumOK || !a.AttestOK || a.Size == 0 {
			t.Fatalf("extra check: %+v", a)
		}
	}
	// Этап Linux-пакетов стоит между удостоверением сборки и ключом: окно
	// показывает проверку в том же порядке, в каком она идёт.
	var ids []string
	for _, step := range c.Steps {
		ids = append(ids, step.ID)
	}
	if got := strings.Join(ids, ","); got != "release,download,checksum,attestation,files,key,notes" {
		t.Fatalf("desktop check steps: %s", got)
	}
	files := c.Steps[4]
	if files.Status != "done" || files.Note != "3 файла" || files.Latest != "" {
		t.Fatalf("этап файлов выпуска: %+v", files)
	}
	// Пока файл качается и проверяется, окно видит его имя; на итоге оно
	// стирается, иначе под галочкой висело бы имя последнего файла.
	sawLatest := false
	for _, p := range checks {
		for _, step := range p.Steps {
			if step.ID != "files" {
				continue
			}
			if step.Status == "running" && step.Latest == "wynd-desktop_0.5.0_amd64.deb" {
				sawLatest = true
			}
			if step.Status == "done" && step.Latest != "" {
				t.Fatalf("имя файла осталось на итоге этапа: %+v", step)
			}
		}
	}
	if !sawLatest {
		t.Fatalf("окно не видело, какой Linux-файл проверяется: %+v", checks)
	}
	if _, _, err := g.SignAndPublishWithProgress(context.Background(), c, key, pass, func(Progress) {}); err != nil {
		t.Fatal(err)
	}
	calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
	for _, sig := range []string{"wynd-desktop.exe.sig", "wynd-desktop_0.5.0_amd64.deb.sig", "Wynd-0.5.0-x86_64.AppImage.sig"} {
		if !strings.Contains(string(calls), sig) {
			t.Fatalf("нет подписи %s в загрузке: %s", sig, calls)
		}
	}
}

// Linux-пакеты Мастерской — та же поставка, что у Настольного: .deb и
// AppImage проверяются по SHA256SUMS и удостоверению и подписываются тем же
// ключом (план 45, Linux-сборка).
func TestWorkshopLinuxExtras(t *testing.T) {
	const tag = "workshop-v0.4.13"
	key := filepath.Join(t.TempDir(), "signing.key")
	const pass = "test-release-password"
	pub, err := Keygen(key, key+".pub", pass)
	if err != nil {
		t.Fatal(err)
	}
	g, dir := fixtureGitHub(t, releaseFixture{Tag: tag, Draft: true, Notes: true, PubKey: pub, KeyPresent: true, Extras: true})
	c, err := g.FetchWithProgress(context.Background(), tag, func(Progress) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Problem != "" || len(c.Extra) != 2 {
		t.Fatalf("Linux extras: %+v", c)
	}
	for _, a := range c.Extra {
		if !a.SumOK || !a.AttestOK || a.Size == 0 {
			t.Fatalf("extra check: %+v", a)
		}
	}
	if _, _, err := g.SignAndPublishWithProgress(context.Background(), c, key, pass, func(Progress) {}); err != nil {
		t.Fatal(err)
	}
	calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
	for _, sig := range []string{
		"wynd-workshop.exe.sig",
		"wynd-workshop_0.4.13_amd64.deb.sig",
		"Wynd-Workshop-0.4.13-x86_64.AppImage.sig",
	} {
		if !strings.Contains(string(calls), sig) {
			t.Fatalf("нет подписи %s в загрузке: %s", sig, calls)
		}
	}
}

func TestDesktopLinuxExtrasBadSum(t *testing.T) {
	const tag = "desktop-v0.5.0"
	g, _ := fixtureGitHub(t, releaseFixture{Tag: tag, Draft: true, Notes: true, Extras: true, BadExtraSum: true})
	c, err := g.FetchWithProgress(context.Background(), tag, func(Progress) {})
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Problem == "" || !strings.Contains(c.Problem, "сумма не сходится") {
		t.Fatalf("плохая сумма Linux-файла не остановила проверку: %+v", c)
	}
	// Отказ виден на своём этапе: не «где-то в проверке», а в строке файлов
	// выпуска, и проверка на ней останавливается.
	var files *Step
	for i := range c.Steps {
		if c.Steps[i].ID == "files" {
			files = &c.Steps[i]
		}
	}
	if files == nil || files.Status != "failed" || files.Latest != "" {
		t.Fatalf("этап файлов выпуска после отказа: %+v", files)
	}
}

// Итог этапа файлов склоняется по числу: «1 файл», «2 файла», «5 файлов»,
// включая 11–14.
func TestReleaseFilesNote(t *testing.T) {
	for n, want := range map[int]string{
		1: "1 файл", 2: "2 файла", 4: "4 файла", 5: "5 файлов",
		11: "11 файлов", 12: "12 файлов", 21: "21 файл", 22: "22 файла", 25: "25 файлов",
	} {
		if got := releaseFilesNote(n); got != want {
			t.Fatalf("releaseFilesNote(%d) = %q, want %q", n, got, want)
		}
	}
}

// Без раздела версии в whatsnew.md окно, как и Мастерская, подписывается,
// но черновик остаётся черновиком.
func TestDesktopDraftWithoutNotesStaysDraft(t *testing.T) {
	const tag = "desktop-v0.1.1"
	key := filepath.Join(t.TempDir(), "signing.key")
	const pass = "test-release-password"
	if _, err := Keygen(key, key+".pub", pass); err != nil {
		t.Fatal(err)
	}
	g, dir := fixtureGitHub(t, releaseFixture{Tag: tag, Draft: true})
	var checks []Progress
	c, err := g.FetchWithProgress(context.Background(), tag, func(p Progress) { checks = append(checks, p) })
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if c.Problem != "" || c.Notes != "" {
		t.Fatalf("unexpected check: %+v", c)
	}
	published, err := g.SignAndPublish(context.Background(), c, key, pass)
	if err != nil || published {
		t.Fatalf("published=%v, err=%v", published, err)
	}
	calls, _ := os.ReadFile(filepath.Join(dir, "calls"))
	if strings.Contains(string(calls), "release edit ") {
		t.Fatalf("desktop draft without notes was published: %s", calls)
	}
	if _, err := os.Stat(filepath.Join(dir, "uploaded.sig")); err != nil {
		t.Fatalf("signature was not uploaded: %v", err)
	}
}

// Ошибка чтения ключа не считается старой сборкой без ключа; сумма и
// удостоверение по-прежнему обязательны, и отказ не выкладывает подпись.
func TestReleaseChecksBlockSigning(t *testing.T) {
	for _, tt := range []struct {
		name   string
		f      releaseFixture
		failed string
	}{
		{"directory request failed", releaseFixture{ListFailure: true}, "key"},
		{"key request failed", releaseFixture{KeyPresent: true, KeyFailure: true}, "key"},
		{"empty key", releaseFixture{KeyPresent: true}, "key"},
		{"checksum mismatch", releaseFixture{BadSum: true}, "checksum"},
		{"attestation for another tag", releaseFixture{BadAttest: true}, "attestation"},
		{"attestation network failure", releaseFixture{AttestFailure: true}, "attestation"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			g, dir := fixtureGitHub(t, tt.f)
			var events []Progress
			c, err := g.FetchWithProgress(context.Background(), releaseTestTag, func(p Progress) { events = append(events, p) })
			if err != nil {
				t.Fatal(err)
			}
			defer c.Close()
			if c.Problem == "" {
				t.Fatal("unsafe release passed checks")
			}
			// Этап файлов идёт после удостоверения сборки и до ключа: у
			// отказа по ключу он уже пройден.
			started := "release,download,checksum"
			if tt.failed != "checksum" {
				started += ",attestation"
				if tt.failed != "attestation" {
					started += ",files,key"
				}
			}
			assertProgress(t, events, "check", started, tt.failed)
			if _, err := g.SignAndPublish(context.Background(), c, "unused", "unused"); err == nil {
				t.Fatal("unsafe release was signed")
			}
			if _, err := os.Stat(filepath.Join(dir, "uploaded.sig")); !os.IsNotExist(err) {
				t.Fatalf("signature must not be uploaded: %v", err)
			}
		})
	}
}

// Сбой скачивания оставляет поздние этапы ожидающими и не теряет failed,
// даже когда Check не возвращён; ранние снимки событий не меняются задним числом.
func TestDownloadProgressFailure(t *testing.T) {
	g, _ := fixtureGitHub(t, releaseFixture{DownloadFailure: true})
	var events []Progress
	c, err := g.FetchWithProgress(context.Background(), releaseTestTag, func(p Progress) { events = append(events, p) })
	if err == nil || c != nil {
		t.Fatalf("check=%+v, err=%v", c, err)
	}
	assertProgress(t, events, "check", "release,download", "download")
}

func assertProgress(t *testing.T, events []Progress, phase, started, failed string) {
	t.Helper()
	var running []string
	for _, event := range events {
		if event.Tag != releaseTestTag || event.Phase != phase {
			t.Fatalf("wrong operation: %+v", event)
		}
		for _, step := range event.Steps {
			if step.Status == "running" {
				running = append(running, step.ID)
			}
		}
	}
	if strings.Join(running, ",") != started {
		t.Fatalf("stages=%v, want %s", running, started)
	}
	if len(events) == 0 {
		t.Fatal("no progress events")
	}
	failedSeen := false
	for _, step := range events[len(events)-1].Steps {
		if step.Status == "failed" {
			if step.ID != failed {
				t.Fatalf("wrong failed stage: %+v", step)
			}
			failedSeen = true
		}
		if step.Status == "running" || failed == "" && step.Status != "done" {
			t.Fatalf("unfinished stage: %+v", step)
		}
	}
	if failedSeen != (failed != "") {
		t.Fatalf("failed stage missing: %+v", events[len(events)-1])
	}
}
