package chronicle

import (
	"fmt"
	"strings"
	"time"
)

func summaryCircleCreated(name string) string {
	return fmt.Sprintf("Создан круг «%s»", name)
}

func summaryCircleRenamed(from, to string) string {
	return fmt.Sprintf("Круг «%s» теперь «%s»", from, to)
}

func summaryIdentityRenamed(from, to string) string {
	return fmt.Sprintf("%s теперь %s", from, to)
}

func summaryEditWindowChanged(label string) string {
	return fmt.Sprintf("Окно правок изменено: %s", label)
}

// Цвет и настройки приглашений — изменения структуры круга (C82). В строках
// нет имён: цвет виден в шапке, а настройка читается сама по себе.
func summaryCircleColorChanged() string {
	return "Цвет круга изменён"
}

// Фото круга (C239) — тоже строка о самом круге, без имён.
func summaryCircleAvatarSet() string {
	return "Фотография круга обновлена"
}

func summaryCircleAvatarCleared() string {
	return "Фотография круга убрана"
}

func summaryInviteWhoChanged(who string) string {
	if who == "owner" {
		return "Создавать приглашения: только владелец"
	}
	return "Создавать приглашения: могут все"
}

func summaryInviteKindChanged(kind string) string {
	if kind == "multi" {
		return "Приглашения: многоразовые"
	}
	return "Приглашения: одноразовые"
}

func summaryAvatarSet(name string) string {
	return fmt.Sprintf("Новая фотография: %s", name)
}

func summaryAvatarCleared(name string) string {
	return fmt.Sprintf("Фотография убрана: %s", name)
}

// Строки с глаголом — по роду участника (план 46, A5): «Аня вступила в
// круг». Род не выбран — строка без глагола: «В круге: Аня».

func summaryMemberJoined(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("В круге: %s", name)
	}
	return fmt.Sprintf("%s %s в круг", name, past(g, "вступил", "вступила"))
}

func summaryMemberLeft(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Больше не в круге: %s", name)
	}
	return fmt.Sprintf("%s %s круг", name, past(g, "покинул", "покинула"))
}

func summaryOwnerTransferred(from, to string) string {
	return fmt.Sprintf("Владелец передан: %s → %s", from, to)
}

// g — род того, кто дал или забрал право (владельца).
func summarySettingsGranted(g Gender, actor, target string) string {
	if g == GenderNone {
		return fmt.Sprintf("%s: право менять настройки — %s", actor, target)
	}
	return fmt.Sprintf("%s %s право менять настройки: %s", actor, past(g, "дал", "дала"), target)
}

func summarySettingsRevoked(g Gender, actor, target string) string {
	if g == GenderNone {
		return fmt.Sprintf("%s: без права менять настройки — %s", actor, target)
	}
	return fmt.Sprintf("%s %s право менять настройки: %s", actor, past(g, "забрал", "забрала"), target)
}

func summaryPostCreated(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Новая запись: %s", name)
	}
	return fmt.Sprintf("%s %s запись", name, past(g, "опубликовал", "опубликовала"))
}

func summaryPostEdited(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Запись изменена: %s", name)
	}
	return fmt.Sprintf("%s %s запись", name, past(g, "отредактировал", "отредактировала"))
}

func summaryCommentCreated(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Комментарий: %s", name)
	}
	return fmt.Sprintf("%s %s комментарий", name, past(g, "оставил", "оставила"))
}

func summaryCommentEdited(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Комментарий изменён: %s", name)
	}
	return fmt.Sprintf("%s %s комментарий", name, past(g, "отредактировал", "отредактировала"))
}

// reactionSigns — знак реакции по ключу. В событиях и API ключ (heart, laugh…),
// а служебная строка журнала — текст для глаз: «Аня поставила реакцию ❤️»,
// а не «реакцию heart» (C134). Неизвестный ключ остаётся как есть: старые
// записи и чужие значения не переписываем.
var reactionSigns = map[string]string{
	"heart":    "❤️",
	"laugh":    "😄",
	"surprise": "😮",
	"anger":    "😠",
	"like":     "👍",
	"sad":      "😢",
	"party":    "🎉",
}

func reactionSign(key string) string {
	if sign, ok := reactionSigns[key]; ok {
		return sign
	}
	return key
}

func summaryReactionSet(g Gender, name, emoji string) string {
	emoji = reactionSign(emoji)
	if g == GenderNone {
		return fmt.Sprintf("Реакция %s: %s", emoji, name)
	}
	return fmt.Sprintf("%s %s реакцию %s", name, past(g, "поставил", "поставила"), emoji)
}

// Название и обложка дня идут в ленту строкой, как служебные события
// (3.1), поэтому в строке — какой это день: «выбрал обложку дня» без даты
// в ленте не понять.
func summaryDayTitled(g Gender, name, title, entryDate string) string {
	if g == GenderNone {
		return fmt.Sprintf("Название для %s — «%s»: %s", dayLabel(entryDate), title, name)
	}
	return fmt.Sprintf("%s %s %s «%s»", name, past(g, "назвал", "назвала"), dayLabel(entryDate), title)
}

func summaryDayCoverSet(g Gender, name, entryDate string) string {
	if g == GenderNone {
		return fmt.Sprintf("Обложка для %s: %s", dayLabel(entryDate), name)
	}
	return fmt.Sprintf("%s %s обложку для %s", name, past(g, "выбрал", "выбрала"), dayLabel(entryDate))
}

func summaryDayTitleCleared(g Gender, name, entryDate string) string {
	if g == GenderNone {
		return fmt.Sprintf("Название для %s убрано: %s", dayLabel(entryDate), name)
	}
	return fmt.Sprintf("%s %s название для %s", name, past(g, "убрал", "убрала"), dayLabel(entryDate))
}

func summaryDayCoverCleared(g Gender, name, entryDate string) string {
	if g == GenderNone {
		return fmt.Sprintf("Обложка для %s убрана: %s", dayLabel(entryDate), name)
	}
	return fmt.Sprintf("%s %s обложку для %s", name, past(g, "убрал", "убрала"), dayLabel(entryDate))
}

// captionDayCard — подпись открытки дня (3.20): что сделали. Даты и названия
// в ней нет — они в самой открытке.
func captionDayCard(g Gender, name string, titled, cover bool) string {
	if g == GenderNone {
		switch {
		case titled && cover:
			return fmt.Sprintf("Название и обложка дня: %s", name)
		case titled:
			return fmt.Sprintf("Название дня: %s", name)
		default:
			return fmt.Sprintf("Обложка дня: %s", name)
		}
	}
	named := past(g, "назвал", "назвала") + " день"
	chose := past(g, "выбрал", "выбрала") + " обложку"
	switch {
	case titled && cover:
		return fmt.Sprintf("%s %s и %s", name, named, chose)
	case titled:
		return fmt.Sprintf("%s %s", name, named)
	default:
		return fmt.Sprintf("%s %s", name, chose)
	}
}

var monthsGenitive =[...]string{"января", "февраля", "марта", "апреля", "мая", "июня",
	"июля", "августа", "сентября", "октября", "ноября", "декабря"}

// dayLabel: "2026-08-06" → "6 августа"; нераспознанное — как есть.
func dayLabel(entryDate string) string {
	t, err := time.Parse("2006-01-02", entryDate)
	if err != nil {
		return entryDate
	}
	return fmt.Sprintf("%d %s", t.Day(), monthsGenitive[t.Month()-1])
}

// Круг замер под полный архив с удалением (3.16) и ожил.
func summaryCircleFrozen(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Круг остановлен: %s", name)
	}
	return fmt.Sprintf("%s %s круг", name, past(g, "остановил", "остановила"))
}

func summaryCircleUnfrozen(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Круг снова открыт: %s", name)
	}
	return fmt.Sprintf("%s %s круг", name, past(g, "оживил", "оживила"))
}

// Даты в строках архивации — человеческие, как везде в ленте: «13 октября»,
// а не «2026-10-13» (план 46, C44).
func summaryCutoffSet(cutoff string) string {
	return fmt.Sprintf("Отсечка архивации: %s", dayLabel(cutoff))
}

func summaryCutoffMoved(from, to string) string {
	return fmt.Sprintf("Отсечка перенесена: %s → %s", dayLabel(from), dayLabel(to))
}

func summaryDeadlineSet(label string) string {
	return fmt.Sprintf("Срок скачивания архива: %s", label)
}

func summaryDeadlineMoved(from, to string) string {
	return fmt.Sprintf("Срок скачивания перенесён: %s → %s", from, to)
}

// pluralRu выбирает форму по русскому счёту: 1 запись, 2 записи, 5 записей.
func pluralRu(n int, one, few, many string) string {
	switch {
	case n%10 == 1 && n%100 != 11:
		return one
	case n%10 >= 2 && n%10 <= 4 && (n%100 < 10 || n%100 >= 20):
		return few
	default:
		return many
	}
}

// summaryArchivePurged — строка о конце цикла архивации (C82): по «Отсечке» и
// «Сроку» конец не отличить от идущего цикла, поэтому пишется итог.
func summaryArchivePurged(posts, files int) string {
	if posts <= 0 && files <= 0 {
		return "Архивация завершена: удалять было нечего"
	}
	parts := make([]string, 0, 2)
	if posts > 0 {
		parts = append(parts, fmt.Sprintf("%d %s", posts, pluralRu(posts, "запись", "записи", "записей")))
	}
	if files > 0 {
		parts = append(parts, fmt.Sprintf("%d %s", files, pluralRu(files, "файл", "файла", "файлов")))
	}
	return "Архивация завершена: удалено " + strings.Join(parts, ", ")
}

func formatDeadlineLabel(t time.Time) string {
	return dayLabel(t.UTC().Format("2006-01-02"))
}

// Круг оживлён из полного архива (план 52): журнал продолжается.
// summaryCircleSplit — граница в ленте отделённого круга (A9, 6.45): ниже —
// прошлое из старого круга, выше — жизнь нового. Слова владельца; имя
// круга не склоняем — «от круга «Семья»», а не «от «Семьи»».
func summaryCircleSplit(from string) string {
	return fmt.Sprintf("Круг отделён от круга «%s»", from)
}

// SplitInviteLine — чем зовут в отделённый круг (6.44, строка в списке
// кругов, письмо): «Мышь отделила круг от «Семьи» и зовёт вас».
func SplitInviteLine(g Gender, name, from string) string {
	if g == GenderNone {
		return fmt.Sprintf("Круг отделён от круга «%s», %s зовёт вас", from, name)
	}
	return fmt.Sprintf("%s %s круг от круга «%s» и зовёт вас", name, past(g, "отделил", "отделила"), from)
}

func summaryCircleRevived(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Круг оживлён из архива: %s", name)
	}
	return fmt.Sprintf("%s %s круг из архива", name, past(g, "оживил", "оживила"))
}

// Перенос круга по ссылке (план 53): начат (3.14), принят новым сервером
// (3.15), и на новом сервере — откуда приехал (7.25).
func summaryCircleMoveStarted(g Gender, name string) string {
	if g == GenderNone {
		return fmt.Sprintf("Перенос круга начат: %s", name)
	}
	return fmt.Sprintf("%s %s перенос круга", name, past(g, "начал", "начала"))
}

func summaryCircleMoved(g Gender, name, host string) string {
	if g == GenderNone {
		return fmt.Sprintf("Круг перенесён на %s: %s", host, name)
	}
	return fmt.Sprintf("%s %s круг на %s", name, past(g, "перенёс", "перенесла"), host)
}

func summaryCircleMovedIn(host string) string {
	return fmt.Sprintf("Круг перенесён с %s", host)
}
