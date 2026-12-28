package workshop

import (
	"reflect"
	"strings"
	"testing"
)

func TestLegacyBridges(t *testing.T) {
	for _, tc := range []struct {
		name string
		row  string
		want []string
	}{
		{"schema 11", "11|0|0|11", []string{"0.53.4", "0.53.8"}},
		{"schema 17", "17|0|0|17", []string{"0.53.8"}},
		{"former numbering", "36|0|1|7", []string{"0.53.4", "0.53.8"}},
		{"current numbering", "7|1|0|8", nil},
		{"empty", "0|0|0|0", nil},
		{"unknown numbering", "99|0|0|1", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, err := parseLegacySchema(tc.row)
			if err != nil || !reflect.DeepEqual(s.bridges(), tc.want) {
				t.Fatalf("bridges = %v, error %v, want %v", s.bridges(), err, tc.want)
			}
		})
	}
	if _, err := parseLegacySchema("17|0|0|garbage"); err == nil {
		t.Fatal("malformed schema accepted")
	}
}

func TestLegacyInstallPlan(t *testing.T) {
	rep := Report{Legacy: []string{legacyBridgeFirst, legacyBridgeSecond}}
	p := BuildPlan(rep, "family.example.org", "0.77.3", false)
	if !p.OK || !strings.Contains(strings.Join(p.Change, "\n"), "0.53.4 → 0.53.8 → 0.77.3") {
		t.Fatalf("legacy plan: %+v", p)
	}
	if len(p.Legacy) != 2 || !strings.Contains(strings.Join(p.Change, "\n"), "резервную копию") {
		t.Fatalf("legacy plan missed copy or bridges: %+v", p)
	}
	spec := Spec{Version: p.Version, Domain: p.Domain, Legacy: p.Legacy}
	var ids []string
	for _, s := range StepTitles(spec) {
		ids = append(ids, s.ID)
	}
	if !strings.Contains(strings.Join(ids, ","), "image,legacy-copy,legacy-0534,legacy-0538,files,start") {
		t.Fatalf("unsafe migration step order: %v", ids)
	}
	if p := BuildPlan(Report{LegacyUnknown: true}, "family.example.org", "0.77.3", false); p.OK {
		t.Fatal("plan accepted unknown schema")
	}
}
