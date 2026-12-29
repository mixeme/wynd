package blob_test

import (
	"bytes"
	"fmt"
	"os"
	"testing"

	"gitea.mixdep.ru/mix/wynd/internal/chronicle"
)

// C254: ReleaseBlobs пачками (свыше размера одной пачки) удаляет неиспользуемые
// строки и файлы и НЕ трогает блоб, на который ссылается другой круг.
func TestReleaseBlobsBatchReleasesUnreferencedAndKeepsShared(t *testing.T) {
	e := newReleaseEnv(t)

	const total = 300
	blobIDs := make([]string, 0, total)
	paths := make(map[string]string, total)
	for i := 0; i < total; i++ {
		b := uploadComplete(t, e.blobs, "owner", "image/jpeg", append(bytes.Repeat([]byte{byte(i%251 + 1)}, 16), []byte(fmt.Sprintf("-%d", i))...))
		info, err := e.blobs.OpenBlob(e.t.Context(), b.ID)
		if err != nil {
			t.Fatal(err)
		}
		blobIDs = append(blobIDs, b.ID)
		paths[b.ID] = info.Path
	}
	// Пять блобов упоминаются как обложки дней второго круга (days.cover_blob_id).
	c2, _, _, err := e.ch.CreateCircle(e.t.Context(), chronicle.CreateCircleInput{
		Name: "Другой круг", OwnerAccountID: "owner", OwnerName: "Аня", Now: e.t0,
	})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 5; i++ {
		id := blobIDs[i]
		day := fmt.Sprintf("2026-08-%02d", 10+i)
		if _, err := e.ch.DB().ExecContext(e.t.Context(), `INSERT INTO days (circle_id, entry_date, cover_blob_id) VALUES (?, ?, ?)`, c2.ID, day, id); err != nil {
			t.Fatalf("insert day cover %s: %v", id, err)
		}
	}

	if err := e.blobs.ReleaseBlobs(e.t.Context(), blobIDs); err != nil {
		t.Fatalf("ReleaseBlobs: %v", err)
	}

	for i, id := range blobIDs {
		var n int
		if err := e.ch.DB().QueryRow(`SELECT count(*) FROM blobs WHERE id=?`, id).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if i < 5 {
			if n != 1 {
				t.Fatalf("используемый другим кругом блоб %s удалён", id)
			}
			if _, err := os.Stat(paths[id]); err != nil {
				t.Fatalf("файл используемого блоба пропал: %v", err)
			}
		} else {
			if n != 0 {
				t.Fatalf("неиспользуемый блоб %s не удалён (n=%d)", id, n)
			}
			if _, err := os.Stat(paths[id]); !os.IsNotExist(err) {
				t.Fatalf("файл неиспользуемого блоба остался: %s", paths[id])
			}
		}
	}
}
