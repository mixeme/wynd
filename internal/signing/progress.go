package signing

// StepLink — действие в строке шага (например, «проверить» удостоверение
// сборки): окно открывает url, сама проверка ссылку не трогает.
type StepLink struct {
	Label string `json:"label"`
	URL   string `json:"url"`
}

// Step — состояние этапа, совместимый с общим компонентом StepList окна.
type Step struct {
	ID     string `json:"id"`
	Title  string `json:"title"`
	Status string `json:"status"` // pending, running, done, failed
	Note   string `json:"note,omitempty"`
	// Latest — что идёт прямо сейчас внутри этапа: у Linux-пакетов — имя
	// файла, который скачивается или проверяется. На итоге стирается.
	Latest string `json:"latest,omitempty"`
	// Link — действие в строке шага; приходит вместе с итогом шага, а не
	// отдельным ответом после всей проверки.
	Link *StepLink `json:"link,omitempty"`
}

// Progress — ход проверки или подписи одного выпуска, без ключа и пароля.
type Progress struct {
	CheckID   string `json:"check_id,omitempty"`
	RequestID string `json:"request_id,omitempty"`
	Tag       string `json:"tag"`
	Phase     string `json:"phase"` // check, sign
	Steps     []Step `json:"steps"`
}

type progress struct {
	value  Progress
	report func(Progress)
}

func newProgress(tag, phase string, report func(Progress), steps ...Step) *progress {
	for i := range steps {
		steps[i].Status = "pending"
	}
	return &progress{value: Progress{Tag: tag, Phase: phase, Steps: steps}, report: report}
}

func (p *progress) update(id, status, note string) {
	p.change(id, func(s *Step) {
		s.Status, s.Note = status, note
		// Имя файла — признак текущей работы: на итоге или отказе этапа оно
		// уже неверно и осталось бы висеть под строкой (как в Мастерской).
		if status != "running" {
			s.Latest = ""
		}
	})
}

func (p *progress) start(id string) { p.update(id, "running", "") }

func (p *progress) done(id, note string) { p.update(id, "done", note) }

// latest показывает, что идёт внутри этапа (имя проверяемого файла). Снимок
// уходит только при смене строки: на двух файлах это два события, а не поток.
func (p *progress) latest(id, text string) {
	p.change(id, func(s *Step) { s.Latest = text })
}

// addBefore вставляет этап перед указанным. Нужен Linux-пакетам: есть ли они
// в выпуске, известно только по списку файлов, а стоять они должны между
// удостоверением сборки и ключом, а не в конце списка.
func (p *progress) addBefore(beforeID string, step Step) {
	step.Status = "running"
	at := len(p.value.Steps)
	for i := range p.value.Steps {
		if p.value.Steps[i].ID == beforeID {
			at = i
			break
		}
	}
	p.value.Steps = append(p.value.Steps, Step{})
	copy(p.value.Steps[at+1:], p.value.Steps[at:])
	p.value.Steps[at] = step
	p.emit()
}

func (p *progress) change(id string, f func(*Step)) {
	changed := false
	for i := range p.value.Steps {
		if p.value.Steps[i].ID != id {
			continue
		}
		before := p.value.Steps[i]
		f(&p.value.Steps[i])
		if p.value.Steps[i] != before {
			changed = true
		}
	}
	if changed {
		p.emit()
	}
}

// emit отдаёт окну снимок этапов. Копия — чтобы окно не увидело правку
// следующего шага в том же срезе.
func (p *progress) emit() {
	if p.report == nil {
		return
	}
	snapshot := p.value
	snapshot.Steps = p.steps()
	p.report(snapshot)
}

// doneLink отмечает шаг выполненным и даёт ему действие в строке шага:
// кнопка приходит тем же снимком, что и итог шага.
func (p *progress) doneLink(id, note, label, url string) {
	p.change(id, func(s *Step) {
		s.Status, s.Note = "done", note
		s.Link = &StepLink{Label: label, URL: url}
	})
}

func (p *progress) fail() {
	for _, step := range p.value.Steps {
		if step.Status == "running" {
			p.update(step.ID, "failed", "")
			return
		}
	}
}

func (p *progress) steps() []Step { return append([]Step(nil), p.value.Steps...) }
