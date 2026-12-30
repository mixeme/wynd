package api_test

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path"
	"strings"
	"testing"
	"time"

	"gitea.mixdep.ru/mix/wynd/internal/api"
	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

type reviveTaskWire struct {
	ID            string `json:"id"`
	Status        string `json:"status"`
	CircleName    string `json:"circle_name"`
	TotalBytes    int64  `json:"total_bytes"`
	UploadedBytes int64  `json:"uploaded_bytes"`
	Error         string `json:"error"`
	Result        *struct {
		CircleID    string `json:"circle_id"`
		Posts       int    `json:"posts"`
		Names       int    `json:"names"`
		Bytes       int64  `json:"bytes"`
		Verified    bool   `json:"verified"`
		Invited     int    `json:"invited"`
		NotJoined   int    `json:"not_joined"`
		AlreadyHere int    `json:"already_here"`
	} `json:"result"`
}

func mustMap(t *testing.T, raw []byte) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("json: %v (%s)", err, raw)
	}
	return m
}

func mString(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return s
}

func httpJSON(t *testing.T, ctx context.Context, base, method, path, token string, body any) (int, []byte) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		reader = bytes.NewReader(raw)
	}
	if ctx == nil {
		ctx = context.Background()
	}
	req, err := http.NewRequestWithContext(ctx, method, base+"/api/v1"+path, reader)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, raw
}

func httpUploadForTask(t *testing.T, base, token, taskID string, payload []byte) string {
	t.Helper()
	code, raw := httpJSON(t, nil, base, http.MethodPost, "/uploads", token, map[string]any{
		"expected_size": len(payload), "mime_type": "image/jpeg", "filename": "p.jpg", "revive_task_id": taskID,
	})
	if code != http.StatusCreated {
		t.Fatalf("сессия заливки: %d %s", code, raw)
	}
	session := mString(mustMap(t, raw), "id")
	req, _ := http.NewRequest(http.MethodPut, base+"/api/v1/uploads/"+session, bytes.NewReader(payload))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Upload-Offset", "0")
	res, err := (&http.Client{Timeout: 15 * time.Second}).Do(req)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = io.Copy(io.Discard, res.Body)
	_ = res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("чанк: %d", res.StatusCode)
	}
	sum := sha256.Sum256(payload)
	code, raw = httpJSON(t, nil, base, http.MethodPost, "/uploads/"+session+"/complete", token, map[string]any{"sha256": hex.EncodeToString(sum[:])})
	if code != http.StatusOK {
		t.Fatalf("complete: %d %s", code, raw)
	}
	return mString(mustMap(t, raw), "id")
}

func listTasksHTTP(t *testing.T, base, token string) []reviveTaskWire {
	t.Helper()
	code, raw := httpJSON(t, nil, base, http.MethodGet, "/revive/tasks", token, nil)
	if code != http.StatusOK {
		t.Fatalf("GET tasks: %d %s", code, raw)
	}
	var body struct {
		Tasks []reviveTaskWire `json:"tasks"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("tasks json: %v (%s)", err, raw)
	}
	return body.Tasks
}

func findTaskWire(tasks []reviveTaskWire, id string) *reviveTaskWire {
	for i := range tasks {
		if tasks[i].ID == id {
			return &tasks[i]
		}
	}
	return nil
}

func waitTaskStatus(t *testing.T, base, token, id, want string) reviveTaskWire {
	t.Helper()
	deadline := time.Now().Add(25 * time.Second)
	var last reviveTaskWire
	for time.Now().Before(deadline) {
		tasks := listTasksHTTP(t, base, token)
		if found := findTaskWire(tasks, id); found != nil {
			last = *found
			if last.Status == want {
				return last
			}
			if last.Status == "failed" && want != "failed" {
				t.Fatalf("задача %s упала с error=%q при ожидании %s", id, last.Error, want)
			}
		}
		time.Sleep(60 * time.Millisecond)
	}
	t.Fatalf("задача %s не дошла до %s: последний статус %s (%s)", id, want, last.Status, last.Error)
	return last
}

func circlesCountHTTP(t *testing.T, base, token string) int {
	t.Helper()
	code, raw := httpJSON(t, nil, base, http.MethodGet, "/circles", token, nil)
	if code != http.StatusOK {
		t.Fatalf("GET circles: %d %s", code, raw)
	}
	var body struct {
		Circles []map[string]any `json:"circles"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("circles json: %v (%s)", err, raw)
	}
	return len(body.Circles)
}

func tableColumnIDs(t *testing.T, tables map[string]any, name, col string) []string {
	t.Helper()
	tab := tables[name].(map[string]any)
	cols := tab["columns"].([]any)
	colIdx := -1
	for i, c := range cols {
		if c == col {
			colIdx = i
		}
	}
	if colIdx < 0 {
		t.Fatalf("колонка %s не найдена в таблице %s", col, name)
	}
	var ids []string
	for _, r := range tab["rows"].([]any) {
		row := r.([]any)
		if s, ok := row[colIdx].(string); ok {
			ids = append(ids, s)
		}
	}
	return ids
}

func sourceArchiveForTask(t *testing.T, srv *api.Server, anya string) (manifest map[string]any, tables map[string]any, mediaByID map[string][]byte, circleID string) {
	t.Helper()
	rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles", anya, map[string]any{"name": "Семья", "owner_name": "Аня"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("создание круга: %d %s", rec.Code, rec.Body.String())
	}
	circleID = jsonStr(t, rec, "id")
	photo := []byte(strings.Repeat("photo-bytes-for-task-", 4000))
	blobID := uploadBytes(t, srv, anya, photo, "image/jpeg")
	if rec := doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/posts", anya, map[string]any{
		"body": "запись с фото", "entry_date": "2026-12-01",
		"media": []map[string]any{{"blob_id": blobID, "kind": "photo", "is_cover": true}},
	}); rec.Code != http.StatusCreated {
		t.Fatalf("пост: %d %s", rec.Code, rec.Body.String())
	}
	doJSON(t, srv, http.MethodPost, "/api/v1/circles/"+circleID+"/full_archive", anya, map[string]any{})
	waitFullStatus(t, srv, anya, circleID, "ready")
	file := fetch(srv, fullLink(t, srv, anya, circleID), "").Body.Bytes()
	zr, err := zip.NewReader(bytes.NewReader(file), int64(len(file)))
	if err != nil {
		t.Fatal(err)
	}
	read := func(name string) []byte {
		f, err := zr.Open(name)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		defer f.Close()
		b, _ := io.ReadAll(f)
		return b
	}
	_ = json.Unmarshal(read("manifest.json"), &manifest)
	tables = map[string]any{}
	for _, name := range manifest["tables"].([]any) {
		var tab any
		_ = json.Unmarshal(read("data/"+name.(string)+".json"), &tab)
		tables[name.(string)] = tab
	}
	mediaByID = map[string][]byte{}
	for _, f := range zr.File {
		if strings.HasPrefix(f.Name, "media/") && !strings.HasSuffix(f.Name, "/") {
			base := path.Base(f.Name)
			id := strings.TrimSuffix(base, path.Ext(base))
			mediaByID[id] = read(f.Name)
		}
	}
	return manifest, tables, mediaByID, circleID
}

func uploadArchiveBlobsForTask(t *testing.T, base, token, taskID string, tables map[string]any, mediaByID map[string][]byte) map[string]string {
	t.Helper()
	out := map[string]string{}
	for _, oldID := range tableColumnIDs(t, tables, "blobs", "id") {
		b, ok := mediaByID[oldID]
		if !ok {
			t.Fatalf("в ZIP нет файла media для блоба %s (media keys: %v)", oldID, keysOfMedia(mediaByID))
		}
		out[oldID] = httpUploadForTask(t, base, token, taskID, b)
	}
	return out
}

func keysOfMedia(m map[string][]byte) []string {
	var out []string
	for k := range m {
		out = append(out, k)
	}
	return out
}

func TestReviveTaskBackgroundSurvivesClientCancel(t *testing.T) {
	srv, caps, _, _ := setupAPI(t)
	hs := httptest.NewServer(srv)
	defer hs.Close()

	anya, _ := registerSession(t, srv, caps, "anya@example.com")
	slava, _ := registerSession(t, srv, caps, "slava@example.com")
	manifest, tables, mediaByID, srcCircleID := sourceArchiveForTask(t, srv, anya)
	mediaBytes := 0
	for _, b := range mediaByID {
		mediaBytes += len(b)
	}

	code, raw := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks", slava, map[string]any{
		"circle_name": "Семья", "circle_color": "terracotta", "total_bytes": mediaBytes, "operation_key": "archive:task-1",
	})
	if code != http.StatusCreated {
		t.Fatalf("POST tasks: %d %s", code, raw)
	}
	taskID := mString(mustMap(t, raw), "id")
	if got := listTasksHTTP(t, hs.URL, anya); len(got) != 0 {
		t.Fatalf("чужие задачи видны Ане: %+v", got)
	}
	if got := findTaskWire(listTasksHTTP(t, hs.URL, slava), taskID); got == nil || got.Status != "uploading" || got.UploadedBytes != 0 {
		t.Fatalf("новая задача не uploading/0: %+v", got)
	}
	// Повторный POST с тем же operation_key возвращает ту же задачу, а не дубль.
	_, raw2 := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks", slava, map[string]any{
		"circle_name": "Семья", "circle_color": "terracotta", "total_bytes": mediaBytes, "operation_key": "archive:task-1",
	})
	if mString(mustMap(t, raw2), "id") != taskID {
		t.Fatalf("повторный POST создал дубль задачи")
	}

	// Привязка чужой сессии заливки к задаче отклоняется.
	code, _ = httpJSON(t, nil, hs.URL, http.MethodPost, "/uploads", anya, map[string]any{
		"expected_size": 10, "mime_type": "image/jpeg", "revive_task_id": taskID,
	})
	if code != http.StatusBadRequest {
		t.Fatalf("чужая сессия к задаче прошла: %d", code)
	}

	blobMap := uploadArchiveBlobsForTask(t, hs.URL, slava, taskID, tables, mediaByID)
	upTask := findTaskWire(listTasksHTTP(t, hs.URL, slava), taskID)
	if upTask == nil || upTask.UploadedBytes != int64(mediaBytes) {
		t.Fatalf("uploaded_bytes не равен залитому сервером объёму: %+v, ждали %d", upTask, mediaBytes)
	}

	// /start отдаёт collecting сразу; клиент сразу отменяет свой HTTP-контекст.
	ctx, cancel := context.WithCancel(context.Background())
	code, raw = httpJSON(t, ctx, hs.URL, http.MethodPost, "/revive/tasks/"+taskID+"/start", slava, map[string]any{
		"manifest": manifest, "tables": tables, "blob_map": blobMap, "send_invites": false,
	})
	cancel()
	if code != http.StatusOK {
		t.Fatalf("start: %d %s", code, raw)
	}
	if startedTask := mustMap(t, raw); startedTask["status"] != "collecting" {
		t.Fatalf("start вернул не collecting: %s", raw)
	}

	done := waitTaskStatus(t, hs.URL, slava, taskID, "done")
	if done.Result == nil || done.Result.CircleID == "" || done.Result.CircleID == srcCircleID || !done.Result.Verified {
		t.Fatalf("итог задачи неполный: %+v", done.Result)
	}
	if done.Result.Posts != 1 || done.UploadedBytes != done.TotalBytes {
		t.Fatalf("не совпали посты/байты итога: %+v", done)
	}
	if n := circlesCountHTTP(t, hs.URL, slava); n != 1 {
		t.Fatalf("у Славы должен быть ровно один оживлённый круг, получено %d", n)
	}

	// Повторный /start по done — идемпотентен: второй круг не создаётся.
	code, _ = httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks/"+taskID+"/start", slava, map[string]any{
		"manifest": manifest, "tables": tables, "blob_map": blobMap, "send_invites": false,
	})
	if code != http.StatusOK {
		t.Fatalf("повторный start: %d", code)
	}
	time.Sleep(200 * time.Millisecond)
	if n := circlesCountHTTP(t, hs.URL, slava); n != 1 {
		t.Fatalf("повторный /start создал второй круг: %d", n)
	}
	// Уже отданные блобы нельзя привязать к завершённой задаче (сессии только uploading).
	code, _ = httpJSON(t, nil, hs.URL, http.MethodPost, "/uploads", slava, map[string]any{
		"expected_size": 5, "mime_type": "image/jpeg", "revive_task_id": taskID,
	})
	if code != http.StatusBadRequest {
		t.Fatalf("сессия на done задачу прошла: %d", code)
	}
}

func TestReviveTaskFailureRetryAndResumeAfterRestart(t *testing.T) {
	srv, caps, ch, _ := setupAPI(t)
	hs := httptest.NewServer(srv)
	defer hs.Close()
	anya, _ := registerSession(t, srv, caps, "anya@example.com")
	slava, slavaAccount := registerSession(t, srv, caps, "slava@example.com")
	manifest, tables, mediaByID, _ := sourceArchiveForTask(t, srv, anya)

	// 1. Отказ с пустым blob_map → failed + blob_missing, без result. Затем повтор успешен.
	_, raw := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks", slava, map[string]any{
		"circle_name": "Семья", "total_bytes": 50000,
	})
	taskA := mString(mustMap(t, raw), "id")
	if code, _ := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks/"+taskA+"/start", slava, map[string]any{
		"manifest": manifest, "tables": tables, "blob_map": map[string]string{}, "send_invites": false,
	}); code != http.StatusOK {
		t.Fatalf("start A: %d", code)
	}
	failed := waitTaskStatus(t, hs.URL, slava, taskA, "failed")
	if failed.Error != "blob_missing" || failed.Result != nil {
		t.Fatalf("ожидали failed/blob_missing без result, получили %+v", failed)
	}
	blobMapA := uploadArchiveBlobsForTask(t, hs.URL, slava, taskA, tables, mediaByID)
	if code, _ := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks/"+taskA+"/start", slava, map[string]any{
		"manifest": manifest, "tables": tables, "blob_map": blobMapA, "send_invites": false,
	}); code != http.StatusOK {
		t.Fatalf("retry A: %d", code)
	}
	doneA := waitTaskStatus(t, hs.URL, slava, taskA, "done")
	if doneA.Result == nil || !doneA.Result.Verified {
		t.Fatalf("повтор после failed не дал verified итог: %+v", doneA)
	}

	// 2. Перезапуск сервера: задача лежит в collecting с payload в БД, но воркер в этом процессе ещё не запускался.
	_, rawB := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks", slava, map[string]any{
		"circle_name": "Семья", "total_bytes": 70000,
	})
	taskB := mString(mustMap(t, rawB), "id")
	blobMapB := uploadArchiveBlobsForTask(t, hs.URL, slava, taskB, tables, mediaByID)
	payloadB, err := json.Marshal(map[string]any{
		"manifest": manifest, "tables": tables, "blob_map": blobMapB, "send_invites": false,
	})
	if err != nil {
		t.Fatal(err)
	}
	st, started, err := ch.StartReviveTask(context.Background(), taskB, slavaAccount, string(payloadB))
	if err != nil || !started || st.Status != chronicle.ReviveTaskCollecting {
		t.Fatalf("подготовка collecting B: %v %v", started, err)
	}
	beforeCircles := circlesCountHTTP(t, hs.URL, slava)
	srv.ResumeReviveTasks(context.Background())
	doneB := waitTaskStatus(t, hs.URL, slava, taskB, "done")
	if doneB.Result == nil || !doneB.Result.Verified {
		t.Fatalf("подхваченная после перезапуска задача не собрала круг: %+v", doneB)
	}
	if n := circlesCountHTTP(t, hs.URL, slava); n != beforeCircles+1 {
		t.Fatalf("ожидали ровно один новый круг после resume, было %d стало %d", beforeCircles, n)
	}

	// 3. Сервер упал уже после коммита круга (circle_id в задаче есть), но до перевода в done:
	// Resume закрывает карточку как done, НЕ создавая второй круг.
	_, rawC := httpJSON(t, nil, hs.URL, http.MethodPost, "/revive/tasks", slava, map[string]any{
		"circle_name": "Семья", "total_bytes": 70000,
	})
	taskC := mString(mustMap(t, rawC), "id")
	existingCircle := doneB.Result.CircleID
	if _, err := ch.DB().ExecContext(context.Background(), `UPDATE revive_tasks SET status = 'collecting', circle_id = ?, result_posts = 1, result_bytes = ? WHERE id = ?`, existingCircle, 100, taskC); err != nil {
		t.Fatal(err)
	}
	beforeC := circlesCountHTTP(t, hs.URL, slava)
	srv.ResumeReviveTasks(context.Background())
	doneC := waitTaskStatus(t, hs.URL, slava, taskC, "done")
	if doneC.Result == nil || doneC.Result.CircleID != existingCircle {
		t.Fatalf("после падения посткоммит задача должна ссылаться на прежний круг: %+v", doneC)
	}
	if n := circlesCountHTTP(t, hs.URL, slava); n != beforeC {
		t.Fatalf("resume создал дубль круга при уже вставленном circle_id: %d вместо %d", n, beforeC)
	}
}
