package desktop

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

var (
	// ErrUnknownServer — сервера нет в списке.
	ErrUnknownServer = errors.New("unknown server")
)

// Server — добавленный сервер. Токенов и паролей здесь нет: вход живёт в
// сессии клиента, а список серверов — только адреса и имена.
type Server struct {
	Origin           string `json:"origin"`
	Name             string `json:"name"`
	Version          string `json:"version,omitempty"`
	RegistrationMode string `json:"registration_mode,omitempty"`
	// Роли независимы: имя после входа не отключает разрешение для /__srv,
	// а разрешение не создаёт учётную запись.
	Account bool      `json:"account,omitempty"`
	Allowed bool      `json:"allowed,omitempty"`
	AddedAt time.Time `json:"added_at"`
}

// storeVersion — версия формата servers.json (Н-1 и Н-2, план 71). Файл без
// поля — первая версия: роли выводятся по прежнему правилу. Версия 2 несла
// роль источника интерфейса (`interface`) и поле `source` — в версии 3 они
// сняты: окно всегда показывает вшитый интерфейс. Неизвестная будущая версия
// не читается, чтобы не разобрать новый формат по старым правилам.
const storeVersion = 3

type storeFile struct {
	Version  int      `json:"version,omitempty"`
	Selected string   `json:"selected"`
	Servers  []Server `json:"servers"`
}

// Store — servers.json в папке настроек. Все изменения пишутся сразу, атомарно
// через временный файл: оборванная запись не оставляет половину списка.
type Store struct {
	mu   sync.Mutex
	path string
	data storeFile
}

// OpenStore читает список; отсутствие файла — пустой список, а не ошибка.
func OpenStore(path string) (*Store, error) {
	s := &Store{path: path, data: storeFile{Version: storeVersion}}
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return s, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read servers: %w", err)
	}
	if len(b) == 0 {
		return s, nil
	}
	var file storeFile
	if err := json.Unmarshal(b, &file); err != nil {
		return nil, fmt.Errorf("parse servers: %w", err)
	}
	s.data = file
	// Версия формата (Н-1, план 71): файл без поля — первая версия.
	migrated := false
	if s.data.Version > storeVersion {
		return nil, fmt.Errorf("servers: неизвестная версия %d", s.data.Version)
	}
	if s.data.Version == 0 {
		// До разделения ролей каждый сохранённый сервер был и источником
		// интерфейса, и разрешённым для входа. В версии 3 роли — учётная
		// запись и разрешение прокси, поэтому обе и восстанавливаем.
		for i := range s.data.Servers {
			server := &s.data.Servers[i]
			if !server.Account && !server.Allowed {
				server.Account = true
				server.Allowed = true
			}
		}
		s.data.Version = storeVersion
		migrated = true
	} else if s.data.Version < storeVersion {
		// Версия 2: роль Interface и поле source сняты вместе с серверным
		// интерфейсом. Запись без ролей и без выбора была чистым источником
		// интерфейса — ей больше нечего делать в списке.
		servers := make([]Server, 0, len(s.data.Servers))
		for _, server := range s.data.Servers {
			if !server.Account && !server.Allowed && server.Origin != s.data.Selected {
				continue
			}
			servers = append(servers, server)
		}
		s.data.Servers = servers
		s.data.Version = storeVersion
		migrated = true
	}
	// Выбранным может быть только сервер из списка: адрес одних учётных
	// записей или разрешения прокси страниц не отдаёт.
	if s.data.Selected != "" && s.find(s.data.Selected) < 0 {
		s.data.Selected = ""
	}
	if s.data.Selected == "" && len(s.data.Servers) > 0 {
		s.data.Selected = s.data.Servers[0].Origin
	}
	if migrated {
		if err := s.writeLocked(); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) find(origin string) int {
	for i, server := range s.data.Servers {
		if server.Origin == origin {
			return i
		}
	}
	return -1
}

// Snapshot — выбранный адрес и копия списка.
func (s *Store) Snapshot() (string, []Server) {
	s.mu.Lock()
	defer s.mu.Unlock()
	servers := make([]Server, len(s.data.Servers))
	copy(servers, s.data.Servers)
	return s.data.Selected, servers
}

// Put добавляет сервер или обновляет имя; selectIt делает его выбранным.
func (s *Store) Put(server Server, selectIt bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if server.Origin == "" {
		return ErrInvalidAddress
	}
	if server.AddedAt.IsZero() {
		server.AddedAt = time.Now().UTC()
	}
	if i := s.find(server.Origin); i >= 0 {
		previous := s.data.Servers[i]
		server.Account = server.Account || previous.Account
		server.Allowed = server.Allowed || previous.Allowed
		s.data.Servers[i] = server
	} else {
		s.data.Servers = append(s.data.Servers, server)
	}
	if selectIt {
		s.data.Selected = server.Origin
	}
	return s.writeLocked()
}

// Select делает сервер выбранным: его данные отдаёт окно.
func (s *Store) Select(origin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.find(origin) < 0 {
		return ErrUnknownServer
	}
	s.data.Selected = origin
	return s.writeLocked()
}

// ClearSelection снимает выбор, оставляя серверы в списке: окно показывает
// экран ввода адреса, пока человек не выберет сервер снова.
func (s *Store) ClearSelection() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Selected = ""
	return s.writeLocked()
}

// Remove убирает сервер; выбранным становится следующий, если он был выбран.
func (s *Store) Remove(origin string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.find(origin)
	if i < 0 {
		return ErrUnknownServer
	}
	s.data.Servers = append(s.data.Servers[:i], s.data.Servers[i+1:]...)
	if s.data.Selected == origin {
		s.data.Selected = ""
		if len(s.data.Servers) > 0 {
			s.data.Selected = s.data.Servers[0].Origin
		}
	}
	return s.writeLocked()
}

func (s *Store) writeLocked() error {
	if err := os.MkdirAll(filepath.Dir(s.path), 0o700); err != nil {
		return fmt.Errorf("create config dir: %w", err)
	}
	b, err := json.MarshalIndent(s.data, "", "\t")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return fmt.Errorf("write servers: %w", err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return fmt.Errorf("replace servers: %w", err)
	}
	return nil
}
