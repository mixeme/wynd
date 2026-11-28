package chronicle

import "testing"

// C134: в служебной строке реакции — знак, а не ключ из API. Неизвестный
// ключ остаётся как есть: старые записи журнала не переписываются.
func TestReactionSummaryShowsSignForKey(t *testing.T) {
	signs := map[string]string{
		"heart":    "❤️",
		"laugh":    "😄",
		"surprise": "😮",
		"anger":    "😠",
		"like":     "👍",
		"sad":      "😢",
		"party":    "🎉",
	}
	for key, sign := range signs {
		if got, want := summaryReactionSet(GenderFemale, "Аня", key), "Аня поставила реакцию "+sign; got != want {
			t.Errorf("female %s: got %q, want %q", key, got, want)
		}
		if got, want := summaryReactionSet(GenderMale, "Боря", key), "Боря поставил реакцию "+sign; got != want {
			t.Errorf("male %s: got %q, want %q", key, got, want)
		}
		if got, want := summaryReactionSet(GenderNone, "Аня", key), "Реакция "+sign+": Аня"; got != want {
			t.Errorf("no gender %s: got %q, want %q", key, got, want)
		}
	}
	if got, want := summaryReactionSet(GenderFemale, "Аня", "❤"), "Аня поставила реакцию ❤"; got != want {
		t.Errorf("unknown key: got %q, want %q", got, want)
	}
}
